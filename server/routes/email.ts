import express from 'express';
import { getDb } from '../db.ts';
import {
  collectEligibleRecipients,
  createAnnouncementCampaign,
  EmailCampaignError,
  ensureEmailTables,
  escapeHtml,
  generateAccountCodeBatch,
  getAccountCodeStats,
  getEmailCampaignByRef,
  getPublicSmtpSettings,
  listEmailAuditLogs,
  listEmailCampaigns,
  saveSmtpSettings,
  sendSmtpTestEmail,
  setPromotionalEmailPreference,
  verifyUnsubscribeToken,
  type AnnouncementType,
} from '../emailDb.ts';
import { emailQueueManager } from '../emailQueue.ts';
import { requireAdmin } from '../middleware.ts';
import { createRateLimiter } from '../security.ts';

export const emailAdminRouter = express.Router();
export const emailPublicRouter = express.Router();

// Every admin email management route requires authenticated admin session.
emailAdminRouter.use(requireAdmin);

const smtpSaveLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'email_smtp_save',
});

const smtpTestLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 6,
  keyPrefix: 'email_smtp_test',
});

const codeGenerateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  keyPrefix: 'email_code_gen',
});

const campaignCreateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 5,
  keyPrefix: 'email_campaign_create',
});

const unsubscribeLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: 'email_unsubscribe',
});

// ================= 1. EMAIL SETTINGS =================

emailAdminRouter.get('/settings', (_req, res) => {
  const db = getDb();
  ensureEmailTables(db);
  res.json({
    ok: true,
    settings: getPublicSmtpSettings(db),
  });
});

emailAdminRouter.put('/settings', smtpSaveLimiter, (req, res) => {
  try {
    const db = getDb();
    const settings = saveSmtpSettings(db, {
      senderEmail: req.body?.senderEmail,
      smtpPassword: req.body?.smtpPassword,
      smtpHost: req.body?.smtpHost,
      smtpPort: req.body?.smtpPort,
      senderName: req.body?.senderName,
      testEmail: req.body?.testEmail,
      adminId: req.admin?.id ?? null,
      adminUsername: req.admin?.username || 'admin',
    });
    res.json({ ok: true, settings });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to save SMTP settings.',
    });
  }
});

emailAdminRouter.post('/settings/test', smtpTestLimiter, async (req, res) => {
  const db = getDb();
  const result = await sendSmtpTestEmail(db, {
    targetEmail: req.body?.testEmail,
    adminId: req.admin?.id ?? null,
    adminUsername: req.admin?.username || 'admin',
  });
  if (!result.ok) {
    res.status(400).json({
      ok: false,
      error: result.error,
      settings: getPublicSmtpSettings(db),
    });
    return;
  }
  res.json({
    ok: true,
    messageId: result.messageId,
    sentTo: result.sentTo,
    settings: getPublicSmtpSettings(db),
  });
});

// ================= 2. INDEPENDENT ACCOUNT CODES =================
// Statistics ONLY — actual codes are NEVER returned by any endpoint.

emailAdminRouter.get('/codes/stats', (_req, res) => {
  const db = getDb();
  res.json({
    ok: true,
    stats: getAccountCodeStats(db),
  });
});

emailAdminRouter.post('/codes/generate', codeGenerateLimiter, (req, res) => {
  try {
    const db = getDb();
    const result = generateAccountCodeBatch(db, {
      adminId: req.admin?.id ?? null,
      adminUsername: req.admin?.username || 'admin',
      count: req.body?.count,
    });
    res.status(201).json({
      ok: true,
      generatedCount: result.generatedCount,
      stats: result.stats,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to generate account codes.',
    });
  }
});

// ================= 3. BULK EMAIL ANNOUNCEMENT =================

emailAdminRouter.get('/announcements/preview-count', (req, res) => {
  const rawType = String(req.query.type || 'SERVICE').toUpperCase();
  const announcementType: AnnouncementType =
    rawType === 'PROMOTIONAL' ? 'PROMOTIONAL' : 'SERVICE';
  const db = getDb();
  const { summary } = collectEligibleRecipients(db, announcementType);
  res.json({ ok: true, summary });
});

emailAdminRouter.post('/announcements', campaignCreateLimiter, (req, res) => {
  if (req.body?.confirm !== true) {
    res.status(400).json({
      ok: false,
      code: 'CONFIRMATION_REQUIRED',
      error: 'Administrator confirmation is required before sending an announcement.',
    });
    return;
  }

  try {
    const db = getDb();
    const campaign = createAnnouncementCampaign(db, {
      announcementType: req.body?.announcementType,
      subject: req.body?.subject,
      messageText: req.body?.message,
      idempotencyKey: req.body?.idempotencyKey,
      adminId: req.admin?.id ?? null,
      adminUsername: req.admin?.username || 'admin',
    });
    emailQueueManager.wake();
    res.status(202).json({ ok: true, campaign });
  } catch (err) {
    if (err instanceof EmailCampaignError) {
      res.status(err.status).json({
        ok: false,
        code: err.code,
        error: err.message,
        ...(err.campaign ? { campaign: err.campaign } : {}),
      });
      return;
    }
    res.status(500).json({
      ok: false,
      error: 'Unable to create announcement campaign.',
    });
  }
});

emailAdminRouter.get('/announcements', (req, res) => {
  const db = getDb();
  const limit = Number(req.query.limit) || 15;
  res.json({
    ok: true,
    campaigns: listEmailCampaigns(db, limit),
  });
});

emailAdminRouter.get('/announcements/:campaignRef', (req, res) => {
  const db = getDb();
  const campaign = getEmailCampaignByRef(db, req.params.campaignRef);
  if (!campaign) {
    res.status(404).json({ ok: false, error: 'Campaign not found.' });
    return;
  }
  res.json({ ok: true, campaign });
});

emailAdminRouter.get('/audit-logs', (req, res) => {
  const db = getDb();
  const limit = Number(req.query.limit) || 25;
  res.json({
    ok: true,
    logs: listEmailAuditLogs(db, limit),
  });
});

// ================= PUBLIC PROMOTIONAL UNSUBSCRIBE =================

emailPublicRouter.get('/unsubscribe', unsubscribeLimiter, (req, res) => {
  const verifiedEmail = verifyUnsubscribeToken(req.query.token);
  if (!verifiedEmail) {
    res
      .status(400)
      .type('html')
      .send(
        `<!doctype html><html><body style="font-family:Arial,sans-serif;padding:40px;text-align:center;color:#3d2e0a;"><h2>Invalid or expired unsubscribe link.</h2></body></html>`
      );
    return;
  }
  const db = getDb();
  setPromotionalEmailPreference(db, verifiedEmail, true, 'link_unsubscribe');
  res
    .status(200)
    .type('html')
    .send(
      `<!doctype html><html><body style="font-family:Arial,sans-serif;padding:40px;text-align:center;background:#faf7f0;color:#3d2e0a;"><div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #dfd2b2;border-radius:12px;padding:28px;"><h2>Unsubscribed</h2><p>${escapeHtml(verifiedEmail)} has been opted out of promotional announcements.</p></div></body></html>`
    );
});

emailPublicRouter.post('/unsubscribe', unsubscribeLimiter, (req, res) => {
  const token = req.query.token ?? req.body?.token;
  const verifiedEmail = verifyUnsubscribeToken(token);
  if (!verifiedEmail) {
    res.status(400).json({ ok: false, error: 'Invalid unsubscribe token.' });
    return;
  }
  const db = getDb();
  setPromotionalEmailPreference(db, verifiedEmail, true, 'one_click_unsubscribe');
  res.json({ ok: true });
});
