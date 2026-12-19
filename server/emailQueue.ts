import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import {
  buildUnsubscribeUrl,
  classifySmtpError,
  createSmtpTransport,
  ensureEmailTables,
  formatAnnouncementEmailBody,
  getInternalSmtpSettings,
  isPromotionalOptedOut,
  logEmailAudit,
  refreshCampaignCountsFromDb,
  sanitizeSmtpErrorMessage,
  type AnnouncementType,
} from './emailDb.ts';

interface ClaimedRecipientRow {
  recipient_id: number;
  campaign_id: number;
  email_normalized: string;
  attempt_count: number;
  max_attempts: number;
  announcement_type: AnnouncementType;
  subject: string;
  message_text: string;
}

const DEFAULT_TICK_MS = Math.max(
  100,
  Number(process.env.EMAIL_QUEUE_INTERVAL_MS) || 1200
);
const RETRY_DELAY_MINUTES = [1, 5, 15];

export function recoverAbandonedEmailJobs(db: Database.Database): number {
  ensureEmailTables(db);
  const tx = db.transaction(() => {
    const failedExhausted = db
      .prepare(
        `UPDATE email_campaign_recipients
         SET status = 'FAILED',
             last_error = COALESCE(last_error, 'Interrupted by server restart (max attempts reached).'),
             locked_by = NULL,
             locked_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE status = 'SENDING' AND attempt_count >= max_attempts`
      )
      .run();

    const requeued = db
      .prepare(
        `UPDATE email_campaign_recipients
         SET status = 'PENDING',
             locked_by = NULL,
             locked_at = NULL,
             next_attempt_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE status = 'SENDING' AND attempt_count < max_attempts`
      )
      .run();

    const activeCampaigns = db
      .prepare(
        `SELECT id FROM email_campaigns
         WHERE status IN ('QUEUED', 'SENDING')`
      )
      .all() as { id: number }[];
    for (const c of activeCampaigns) {
      refreshCampaignCountsFromDb(db, c.id);
    }
    return failedExhausted.changes + requeued.changes;
  });

  return tx.immediate();
}

export function claimNextPendingRecipient(
  db: Database.Database,
  workerId: string
): ClaimedRecipientRow | null {
  ensureEmailTables(db);

  const tx = db.transaction(() => {
    const candidate = db
      .prepare(
        `SELECT r.id AS recipient_id,
                r.campaign_id,
                r.email_normalized,
                r.attempt_count,
                r.max_attempts,
                c.announcement_type,
                c.subject,
                c.message_text
         FROM email_campaign_recipients r
         JOIN email_campaigns c ON c.id = r.campaign_id
         WHERE r.status = 'PENDING'
           AND (r.next_attempt_at IS NULL OR r.next_attempt_at <= datetime('now'))
         ORDER BY r.campaign_id ASC, r.id ASC
         LIMIT 1`
      )
      .get() as ClaimedRecipientRow | undefined;

    if (!candidate) return null;

    const claim = db
      .prepare(
        `UPDATE email_campaign_recipients
         SET status = 'SENDING',
             attempt_count = attempt_count + 1,
             locked_by = ?,
             locked_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(workerId, candidate.recipient_id);

    if (claim.changes !== 1) return null;

    db.prepare(
      `UPDATE email_campaigns
       SET status = 'SENDING',
           started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
           locked_by = ?,
           locked_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(workerId, candidate.campaign_id);

    return {
      ...candidate,
      attempt_count: candidate.attempt_count + 1,
    };
  });

  return tx.immediate();
}

export async function processSingleEmailRecipient(
  db: Database.Database,
  workerId: string
): Promise<boolean> {
  const claimed = claimNextPendingRecipient(db, workerId);
  if (!claimed) return false;

  // Re-check promotional opt-out immediately prior to sending.
  if (
    claimed.announcement_type === 'PROMOTIONAL' &&
    isPromotionalOptedOut(db, claimed.email_normalized)
  ) {
    db.prepare(
      `UPDATE email_campaign_recipients
       SET status = 'FAILED',
           last_error = 'Skipped: recipient opted out of promotional emails.',
           locked_by = NULL,
           locked_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(claimed.recipient_id);

    db.prepare(
      `INSERT INTO email_delivery_attempts (
         campaign_id, recipient_id, attempt_number, status, smtp_code, error_message
       ) VALUES (?, ?, ?, 'FAILED_PERM', 'OPT_OUT', 'Recipient opted out of promotional emails.')`
    ).run(claimed.campaign_id, claimed.recipient_id, claimed.attempt_count);

    refreshCampaignCountsFromDb(db, claimed.campaign_id);
    return true;
  }

  const cfg = getInternalSmtpSettings(db);
  if (!cfg) {
    db.prepare(
      `UPDATE email_campaign_recipients
       SET status = 'PENDING',
           attempt_count = MAX(0, attempt_count - 1),
           next_attempt_at = datetime('now', '+2 minutes'),
           last_error = 'SMTP settings are not configured.',
           locked_by = NULL,
           locked_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(claimed.recipient_id);
    refreshCampaignCountsFromDb(db, claimed.campaign_id);
    return false;
  }

  const unsubUrl =
    claimed.announcement_type === 'PROMOTIONAL'
      ? buildUnsubscribeUrl(claimed.email_normalized)
      : null;
  const formatted = formatAnnouncementEmailBody({
    messageText: claimed.message_text,
    senderName: cfg.senderName,
    announcementType: claimed.announcement_type,
    unsubscribeUrl: unsubUrl,
  });

  const headers: Record<string, string> = {};
  if (unsubUrl) {
    headers['List-Unsubscribe'] = `<${unsubUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  const transport = createSmtpTransport(cfg);
  try {
    const info = await transport.sendMail({
      from: { name: cfg.senderName, address: cfg.senderEmail },
      to: claimed.email_normalized,
      subject: claimed.subject,
      text: formatted.text,
      html: formatted.html,
      headers,
    });

    const accepted = Array.isArray(info.accepted) ? info.accepted : [];
    if (accepted.length === 0) {
      throw Object.assign(new Error('SMTP server did not accept the recipient.'), {
        responseCode: 550,
      });
    }

    db.prepare(
      `UPDATE email_campaign_recipients
       SET status = 'SENT',
           smtp_message_id = ?,
           last_error = NULL,
           locked_by = NULL,
           locked_at = NULL,
           sent_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(String(info.messageId || 'accepted').slice(0, 180), claimed.recipient_id);

    db.prepare(
      `INSERT INTO email_delivery_attempts (
         campaign_id, recipient_id, attempt_number, status, smtp_code, error_message
       ) VALUES (?, ?, ?, 'SENT', '250', 'Accepted by SMTP server')`
    ).run(claimed.campaign_id, claimed.recipient_id, claimed.attempt_count);
  } catch (err) {
    const safeErr = sanitizeSmtpErrorMessage(err, cfg.smtpPassword);
    const classified = classifySmtpError(err);
    const shouldRetry =
      classified.status === 'FAILED_TEMP' && claimed.attempt_count < claimed.max_attempts;

    if (shouldRetry) {
      const delayMin =
        RETRY_DELAY_MINUTES[Math.min(claimed.attempt_count - 1, RETRY_DELAY_MINUTES.length - 1)] ||
        15;
      db.prepare(
        `UPDATE email_campaign_recipients
         SET status = 'PENDING',
             next_attempt_at = datetime('now', ?),
             last_error = ?,
             locked_by = NULL,
             locked_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(`+${delayMin} minutes`, safeErr, claimed.recipient_id);
    } else {
      db.prepare(
        `UPDATE email_campaign_recipients
         SET status = 'FAILED',
             last_error = ?,
             locked_by = NULL,
             locked_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(safeErr, claimed.recipient_id);
    }

    db.prepare(
      `INSERT INTO email_delivery_attempts (
         campaign_id, recipient_id, attempt_number, status, smtp_code, error_message
       ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      claimed.campaign_id,
      claimed.recipient_id,
      claimed.attempt_count,
      classified.status,
      classified.smtpCode,
      safeErr
    );
  } finally {
    try {
      transport.close?.();
    } catch {
      // ignore
    }
  }

  const updated = refreshCampaignCountsFromDb(db, claimed.campaign_id);
  if (
    updated &&
    (updated.status === 'COMPLETED' || updated.status === 'COMPLETED_WITH_ERRORS')
  ) {
    logEmailAudit(db, {
      adminUsername: updated.createdByUsername,
      action: 'EMAIL_CAMPAIGN_FINISHED',
      details: `Campaign ${updated.campaignUid} finished (${updated.status}): total=${updated.totalRecipients}, sent=${updated.sentCount}, failed=${updated.failedCount}.`,
    });
  }

  return true;
}

class EmailQueueManager {
  private readonly workerId = `worker_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  private timer: NodeJS.Timeout | null = null;
  private processing = false;
  private started = false;

  start(db?: Database.Database): void {
    if (this.started) return;
    this.started = true;
    const targetDb = db || getDb();
    ensureEmailTables(targetDb);
    recoverAbandonedEmailJobs(targetDb);

    this.timer = setInterval(() => {
      void this.tick();
    }, DEFAULT_TICK_MS);
    this.timer.unref?.();
    this.wake();
  }

  wake(): void {
    if (!this.started) {
      this.start();
      return;
    }
    setImmediate(() => {
      void this.tick();
    });
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.started = false;
  }

  private async tick(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      const db = getDb();
      await processSingleEmailRecipient(db, this.workerId);
    } catch {
      // keep worker alive across transient errors
    } finally {
      this.processing = false;
    }
  }
}

export const emailQueueManager = new EmailQueueManager();
