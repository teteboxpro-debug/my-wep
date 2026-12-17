import crypto from 'crypto';
import { Router, type Request } from 'express';
import { listAllTopupPackagesWithStats } from '../balanceDb.ts';
import { getDb } from '../db.ts';
import {
  addPackageCodeBatch,
  assignVerifiedVipAccessCode,
  createUsdtPackage,
  deleteUsdtPackage,
  deliverVerifiedPackageCode,
  generatePackageCodesBatch,
  getAppConnectionPublicConfig,
  getDecryptedAppConnectionSecret,
  getPackageCodeSettings,
  getPerPackageInventoryStats,
  getSectionStats,
  issueFreeAppRegistrationCode,
  listFreeAppVerificationLogs,
  listPackageBatches,
  listPackageCodeGenerationLogs,
  listPackageCodes,
  listPackageDeliveryHistory,
  listUsdtPackages,
  PackageCodesError,
  recordAppConnectionNonce,
  recordAppConnectionTestOutcome,
  replenishPackageCodesIfNeeded,
  setFreeStoreAppVerificationEnabled,
  togglePackageCodeDisabledStatus,
  updateAppConnectionConfig,
  updatePackageAutoGenerationSetting,
  updatePackageCodeSettings,
  updateUsdtPackage,
  validateNumericTelegramUserId,
  VIP_ACCESS_OPTION_DEFINITIONS,
  type PackageAutoGenSection,
  type PackageCodeSection,
} from '../packageCodesDb.ts';
import { requireAdmin } from '../middleware.ts';
import {
  createRateLimiter,
  getClientIp,
  safeServerFetch,
  SsrfBlockedError,
  timingSafeEqualStr,
  validateExternalUrlForServerFetch,
} from '../security.ts';
import { logAdminAudit, logSecurityEvent, verifyAdminReauthOrRespond } from '../securityDb.ts';
import {
  adminResolveCryptoOrder,
  CryptoPaymentError,
  getCryptoPaymentSettingsPublic,
  listCryptoOrdersForAdmin,
  testTonCenterAndVerifyGramContract,
  testTronGridConnection,
  updateGramCryptoSettings,
  updateUsdtCryptoSettings,
  verifyCryptoOrderPayment,
} from '../cryptoPaymentsDb.ts';

const VALID_SECTIONS = new Set<PackageCodeSection>([
  'STARS',
  'USDT',
  'VIP_ACCESS',
  'FREE_ACCESS',
]);

function parseSection(raw: unknown): PackageCodeSection | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase() as PackageCodeSection;
  return VALID_SECTIONS.has(upper) ? upper : null;
}

function parsePositiveId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function handlePkgError(res: import('express').Response, err: unknown, fallback: string) {
  if (err instanceof PackageCodesError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof CryptoPaymentError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.meta || {}) });
    return;
  }
  if (err instanceof SsrfBlockedError) {
    res.status(400).json({ error: err.message, code: 'SSRF_BLOCKED' });
    return;
  }
  res.status(500).json({ error: fallback });
}

// ============================================================
// ADMIN PACKAGE CODES MANAGEMENT ROUTER (/api/admin/package-codes)
// ============================================================
export const packageCodesAdminRouter = Router();
packageCodesAdminRouter.use(requireAdmin);

packageCodesAdminRouter.get('/overview', (req, res) => {
  try {
    const db = getDb();
    const settings = getPackageCodeSettings(db);
    const starsPackages = listAllTopupPackagesWithStats();
    const usdtPackages = listUsdtPackages(db);
    const appConnection = getAppConnectionPublicConfig(db);

    const vipOptions = VIP_ACCESS_OPTION_DEFINITIONS.map((def) => ({
      ...def,
      label:
        def.key === 'VIP_200_STARS'
          ? `VIP ACCESS — ${settings.vip_stars_price} Telegram Stars`
          : `VIP ACCESS — $${settings.vip_usdt_price.toFixed(2)} USD (USDT)`,
    }));

    const statsBySection: Record<PackageCodeSection, ReturnType<typeof getSectionStats>> = {
      STARS: getSectionStats('STARS', db),
      USDT: getSectionStats('USDT', db),
      VIP_ACCESS: getSectionStats('VIP_ACCESS', db),
      FREE_ACCESS: getSectionStats('FREE_ACCESS', db),
    };

    const sectionFilter = parseSection(req.query.section);
    const batches = listPackageBatches(sectionFilter || undefined, db);
    const history = listPackageDeliveryHistory(
      { section: sectionFilter || undefined, limit: 150 },
      db
    );
    const freeVerificationLogs = listFreeAppVerificationLogs(150, db);
    const autoGenSectionFilter: PackageAutoGenSection | undefined =
      sectionFilter === 'STARS' || sectionFilter === 'USDT' || sectionFilter === 'VIP_ACCESS'
        ? sectionFilter
        : undefined;
    const packageInventoryStats = getPerPackageInventoryStats(autoGenSectionFilter, db);
    const generationLogs = listPackageCodeGenerationLogs(
      { section: autoGenSectionFilter, limit: 100 },
      db
    );

    res.json({
      ok: true,
      settings,
      starsPackages,
      usdtPackages,
      vipOptions,
      statsBySection,
      batches,
      history,
      freeVerificationLogs,
      appConnection,
      packageInventoryStats,
      generationLogs,
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to load Package Codes Management overview.');
  }
});

packageCodesAdminRouter.put('/settings', (req, res) => {
  try {
    const db = getDb();
    const updated = updatePackageCodeSettings(
      {
        stars_unit_amount: req.body?.stars_unit_amount,
        usd_per_stars_unit: req.body?.usd_per_stars_unit,
        usdt_rounding_mode: req.body?.usdt_rounding_mode,
        vip_stars_price: req.body?.vip_stars_price,
        vip_usdt_price: req.body?.vip_usdt_price,
        free_app_code_ttl_minutes: req.body?.free_app_code_ttl_minutes,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'PACKAGE_CODE_SETTINGS_UPDATED',
      targetType: 'package_code_settings',
      targetId: 1,
      details: `Updated USDT rate (${updated.stars_unit_amount} Stars = $${updated.usd_per_stars_unit}, mode=${updated.usdt_rounding_mode}), VIP prices (${updated.vip_stars_price} Stars / $${updated.vip_usdt_price}), TTL=${updated.free_app_code_ttl_minutes}m.`,
      req,
    });

    res.json({
      ok: true,
      settings: updated,
      usdtPackages: listUsdtPackages(db),
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to update package code settings.');
  }
});

packageCodesAdminRouter.put('/free-verification', (req, res) => {
  try {
    const db = getDb();
    const raw = req.body?.enabled;
    if (typeof raw !== 'boolean') {
      res.status(400).json({ error: 'Boolean field "enabled" is required.' });
      return;
    }

    const updated = setFreeStoreAppVerificationEnabled(raw, db);

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'FREE_APP_VERIFICATION_TOGGLED',
      targetType: 'package_code_settings',
      targetId: 1,
      details: `Set FREE STORE APP REGISTRATION VERIFICATION to ${raw ? 'ON' : 'OFF'}.`,
      req,
    });
    logSecurityEvent(db, {
      severity: 'info',
      eventType: 'FREE_APP_VERIFICATION_TOGGLED',
      actorType: 'admin',
      actorIdentifier: req.admin?.username || 'admin',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: `Admin ${req.admin?.username || 'admin'} switched FREE STORE APP REGISTRATION VERIFICATION ${raw ? 'ON' : 'OFF'}.`,
    });

    res.json({
      ok: true,
      enabled: updated.free_store_app_verification_enabled === 1,
      settings: updated,
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to toggle FREE STORE verification setting.');
  }
});

// ================= USDT PACKAGES =================

packageCodesAdminRouter.post('/usdt-packages', (req, res) => {
  try {
    const db = getDb();
    const pkg = createUsdtPackage(
      {
        name: req.body?.name,
        usdt_amount: Number(req.body?.usdt_amount),
        sort_order: req.body?.sort_order !== undefined ? Number(req.body?.sort_order) : undefined,
      },
      db
    );
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'USDT_PACKAGE_CREATED',
      targetType: 'usdt_package',
      targetId: pkg.id,
      details: `Created USDT package ${pkg.name} ($${pkg.usdt_amount}).`,
      req,
    });
    res.status(201).json({ ok: true, package: pkg });
  } catch (err) {
    handlePkgError(res, err, 'Failed to create USDT package.');
  }
});

packageCodesAdminRouter.put('/usdt-packages/:id', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid USDT package ID.' });
      return;
    }
    const db = getDb();
    const pkg = updateUsdtPackage(
      id,
      {
        name: req.body?.name,
        usdt_amount: req.body?.usdt_amount !== undefined ? Number(req.body?.usdt_amount) : undefined,
        sort_order: req.body?.sort_order !== undefined ? Number(req.body?.sort_order) : undefined,
        is_active: req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : undefined,
      },
      db
    );
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'USDT_PACKAGE_UPDATED',
      targetType: 'usdt_package',
      targetId: id,
      details: `Updated USDT package #${id} (${pkg.name} — $${pkg.usdt_amount}).`,
      req,
    });
    res.json({ ok: true, package: pkg });
  } catch (err) {
    handlePkgError(res, err, 'Failed to update USDT package.');
  }
});

packageCodesAdminRouter.patch('/usdt-packages/:id/toggle', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid USDT package ID.' });
      return;
    }
    const db = getDb();
    const existing = listUsdtPackages(db).find((p) => p.id === id);
    if (!existing) {
      res.status(404).json({ error: 'USDT package not found.' });
      return;
    }
    const pkg = updateUsdtPackage(id, { is_active: existing.is_active === 1 ? 0 : 1 }, db);
    if (pkg.is_active === 1) {
      replenishPackageCodesIfNeeded('USDT', String(id), 'USDT_PACKAGE_ENABLED', db);
    }
    res.json({ ok: true, package: pkg });
  } catch (err) {
    handlePkgError(res, err, 'Failed to toggle USDT package.');
  }
});

packageCodesAdminRouter.put('/auto-generation', (req, res) => {
  try {
    const rawSection =
      typeof req.body?.section === 'string' ? req.body.section.trim().toUpperCase() : '';
    if (rawSection !== 'STARS' && rawSection !== 'USDT' && rawSection !== 'VIP_ACCESS') {
      res.status(400).json({ error: 'Valid section is required (STARS, USDT, VIP_ACCESS).' });
      return;
    }
    const section = rawSection as PackageAutoGenSection;
    const packageRefKey =
      typeof req.body?.packageRefKey === 'string' || typeof req.body?.packageRefKey === 'number'
        ? String(req.body.packageRefKey).trim()
        : '';
    if (!packageRefKey) {
      res.status(400).json({ error: 'packageRefKey is required.' });
      return;
    }
    if (typeof req.body?.autoGenerateEnabled !== 'boolean') {
      res.status(400).json({ error: 'Boolean field autoGenerateEnabled is required.' });
      return;
    }
    const targetAvailableCount = Number(req.body?.targetAvailableCount ?? 0);
    const db = getDb();

    const result = updatePackageAutoGenerationSetting(
      {
        section,
        packageRefKey,
        autoGenerateEnabled: req.body.autoGenerateEnabled,
        targetAvailableCount,
        adminUsername: req.admin?.username || 'admin',
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'PACKAGE_AUTO_GEN_UPDATED',
      targetType: 'package_auto_generation_settings',
      targetId: result.setting.id,
      details: `Updated auto-gen for ${section}:${packageRefKey} (enabled=${req.body.autoGenerateEnabled}, target=${result.setting.target_available_count}, status=${result.replenishResult.status}, generated=${result.replenishResult.generatedCount}).`,
      req,
    });

    res.json({
      ok: true,
      setting: result.setting,
      replenishResult: result.replenishResult,
      packageInventoryStats: getPerPackageInventoryStats(section, db),
      generationLogs: listPackageCodeGenerationLogs({ section, limit: 100 }, db),
      stats: getSectionStats(section, db),
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to update automatic package code generation setting.');
  }
});

packageCodesAdminRouter.delete('/usdt-packages/:id', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid USDT package ID.' });
      return;
    }
    const db = getDb();
    deleteUsdtPackage(id, db);
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'USDT_PACKAGE_DELETED',
      targetType: 'usdt_package',
      targetId: id,
      details: `Deleted USDT package #${id}.`,
      req,
    });
    res.json({ ok: true });
  } catch (err) {
    handlePkgError(res, err, 'Failed to delete USDT package.');
  }
});

// ================= INVENTORY, BATCHES & DELIVERY =================

packageCodesAdminRouter.get('/codes', (req, res) => {
  try {
    const db = getDb();
    const section = req.query.section ? parseSection(req.query.section) : null;
    if (req.query.section && !section) {
      res.status(400).json({ error: 'Invalid package code section.' });
      return;
    }
    const codes = listPackageCodes(
      {
        section: section || undefined,
        packageRefKey:
          typeof req.query.packageRefKey === 'string' ? req.query.packageRefKey : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 200,
      },
      db
    );
    const stats = getSectionStats(section || undefined, db);
    res.json({ ok: true, codes, stats });
  } catch (err) {
    handlePkgError(res, err, 'Failed to load package codes.');
  }
});

packageCodesAdminRouter.post('/batches', (req, res) => {
  try {
    const section = parseSection(req.body?.section);
    if (!section) {
      res.status(400).json({ error: 'Valid section is required (STARS, USDT, VIP_ACCESS, FREE_ACCESS).' });
      return;
    }
    const packageRefKey =
      typeof req.body?.packageRefKey === 'string' ? req.body.packageRefKey.trim() : '';
    const rawCodes = Array.isArray(req.body?.codes) ? req.body.codes : [];
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const telegramUserId =
      typeof req.body?.telegramUserId === 'string' || typeof req.body?.telegramUserId === 'number'
        ? String(req.body.telegramUserId)
        : '';
    const ttlMinutes =
      req.body?.ttlMinutes !== undefined ? Number(req.body.ttlMinutes) : undefined;

    const db = getDb();
    const result = addPackageCodeBatch(
      {
        section,
        packageRefKey,
        rawCodes,
        note,
        adminUsername: req.admin?.username || 'admin',
        telegramUserId,
        ttlMinutes,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'PACKAGE_CODE_BATCH_ADDED',
      targetType: 'package_code_batch',
      targetId: result.batch.id,
      details: `Added ${result.batch.code_count} code(s) to ${section} (${result.batch.package_label_snapshot}) [${result.batch.batch_uid}].`,
      req,
    });

    const stats = getSectionStats(section, db);
    res.status(201).json({
      ok: true,
      batch: result.batch,
      addedCount: result.codes.length,
      codes: result.codes,
      stats,
      packageInventoryStats:
        section === 'STARS' || section === 'USDT' || section === 'VIP_ACCESS'
          ? getPerPackageInventoryStats(section, db)
          : undefined,
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to save package code batch.');
  }
});

packageCodesAdminRouter.post('/generate', (req, res) => {
  try {
    const rawSection =
      typeof req.body?.section === 'string' ? req.body.section.trim().toUpperCase() : '';
    if (rawSection !== 'STARS' && rawSection !== 'USDT' && rawSection !== 'VIP_ACCESS') {
      res.status(400).json({ error: 'Valid section is required (STARS, USDT, VIP_ACCESS).' });
      return;
    }
    const section = rawSection as PackageAutoGenSection;
    const packageRefKey =
      typeof req.body?.packageRefKey === 'string' || typeof req.body?.packageRefKey === 'number'
        ? String(req.body.packageRefKey).trim()
        : '';
    if (!packageRefKey) {
      res.status(400).json({ error: 'Please select a package before generating codes.' });
      return;
    }
    const count = Number(req.body?.count);
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const adminUsername = req.admin?.username || 'admin';

    const db = getDb();
    const result = generatePackageCodesBatch(
      {
        section,
        packageRefKey,
        count,
        note,
        adminUsername,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername,
      action: 'PACKAGE_CODE_BATCH_GENERATED',
      targetType: 'package_code_batch',
      targetId: result.batch.id,
      details: `Generated ${result.generatedCount} unique code(s) for ${section}:${result.packageRefKey} (${result.packageLabel}) [${result.batch.batch_uid}].`,
      req,
    });

    res.status(201).json({
      ok: true,
      generatedCount: result.generatedCount,
      availableBefore: result.availableBefore,
      availableAfter: result.availableAfter,
      packageRefKey: result.packageRefKey,
      packageLabel: result.packageLabel,
      batch: result.batch,
      codes: result.codes,
      stats: getSectionStats(section, db),
      packageInventoryStats: getPerPackageInventoryStats(section, db),
      generationLogs: listPackageCodeGenerationLogs({ section, limit: 100 }, db),
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to generate package codes.');
  }
});

packageCodesAdminRouter.patch('/codes/:id/toggle-status', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid code ID.' });
      return;
    }
    const db = getDb();
    const updated = togglePackageCodeDisabledStatus(id, req.admin?.username || 'admin', db);

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'PACKAGE_CODE_STATUS_TOGGLED',
      targetType: 'package_code',
      targetId: id,
      details: `Updated code #${id} (${updated.section}) status to ${updated.status}.`,
      req,
    });

    res.json({ ok: true, code: updated });
  } catch (err) {
    handlePkgError(res, err, 'Failed to update code status.');
  }
});

packageCodesAdminRouter.get('/history', (req, res) => {
  try {
    const section = req.query.section ? parseSection(req.query.section) : null;
    if (req.query.section && !section) {
      res.status(400).json({ error: 'Invalid section.' });
      return;
    }
    const history = listPackageDeliveryHistory(
      { section: section || undefined, limit: 200 },
      getDb()
    );
    res.json({ ok: true, history });
  } catch (err) {
    handlePkgError(res, err, 'Failed to load delivery history.');
  }
});

packageCodesAdminRouter.post('/vip/assign-verified', (req, res) => {
  try {
    const db = getDb();
    const optionKey = typeof req.body?.optionKey === 'string' ? req.body.optionKey : '';
    const customerIdentifier =
      typeof req.body?.customerIdentifier === 'string' ? req.body.customerIdentifier : '';
    const paymentReference =
      typeof req.body?.paymentReference === 'string' ? req.body.paymentReference : '';
    const note = typeof req.body?.note === 'string' ? req.body.note : '';

    const assigned = assignVerifiedVipAccessCode(
      {
        optionKey,
        customerIdentifier,
        paymentReference,
        adminUsername: req.admin?.username || 'admin',
        note,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'VIP_ACCESS_CODE_ASSIGNED',
      targetType: 'package_code',
      targetId: assigned.record.id,
      details: `Assigned VIP code to ${assigned.customer.user_code} (paymentRef=${paymentReference}).`,
      req,
    });

    res.json({ ok: true, assigned });
  } catch (err) {
    handlePkgError(res, err, 'Failed to assign verified VIP Access code.');
  }
});

packageCodesAdminRouter.post('/deliver-verified', (req, res) => {
  try {
    const section = req.body?.section === 'STARS' || req.body?.section === 'USDT' ? req.body.section : null;
    if (!section) {
      res.status(400).json({ error: 'Section must be STARS or USDT.' });
      return;
    }
    const db = getDb();
    const delivered = deliverVerifiedPackageCode(
      {
        section,
        packageRefKey: String(req.body?.packageRefKey || ''),
        customerIdentifier: String(req.body?.customerIdentifier || ''),
        paymentReference: String(req.body?.paymentReference || ''),
        adminUsername: req.admin?.username || 'admin',
        creditStarsImmediately: Boolean(req.body?.creditStarsImmediately),
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'PACKAGE_CODE_DELIVERED',
      targetType: 'package_code',
      targetId: delivered.record.id,
      details: `Delivered ${section} code #${delivered.record.id} to ${delivered.record.assigned_customer_code}.`,
      req,
    });

    res.json({ ok: true, delivered });
  } catch (err) {
    handlePkgError(res, err, 'Failed to deliver package code.');
  }
});

packageCodesAdminRouter.post('/free-access/issue', (req, res) => {
  try {
    const db = getDb();
    const telegramUserId =
      typeof req.body?.telegramUserId === 'string' || typeof req.body?.telegramUserId === 'number'
        ? String(req.body.telegramUserId)
        : '';
    const customCode = typeof req.body?.customCode === 'string' ? req.body.customCode : undefined;
    const ttlMinutes = req.body?.ttlMinutes !== undefined ? Number(req.body.ttlMinutes) : undefined;
    const note = typeof req.body?.note === 'string' ? req.body.note : '';

    const issued = issueFreeAppRegistrationCode(
      {
        telegramUserId,
        source: 'ADMIN_BATCH',
        ttlMinutes,
        customCode,
        adminUsername: req.admin?.username || 'admin',
        note,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'FREE_APP_REGISTRATION_CODE_ISSUED',
      targetType: 'free_app_registration_code',
      targetId: issued.record.id,
      details: `Issued single-use Telegram-bound FREE STORE verification code #${issued.record.id}.`,
      req,
    });

    res.status(201).json({ ok: true, code: issued.code, record: issued.record });
  } catch (err) {
    handlePkgError(res, err, 'Failed to issue FREE STORE app verification code.');
  }
});

// ================= FUTURE APP CONNECTION (ADMIN) =================

packageCodesAdminRouter.put('/app-connection', async (req, res) => {
  try {
    const db = getDb();
    const apiBaseUrl =
      req.body?.api_base_url !== undefined ? String(req.body.api_base_url) : undefined;
    if (apiBaseUrl !== undefined && apiBaseUrl.trim()) {
      const urlCheck = await validateExternalUrlForServerFetch(apiBaseUrl.trim(), {
        allowLoopbackOverride: process.env.ALLOW_PRIVATE_APP_CONN === 'true',
      });
      if (!urlCheck.ok) {
        res.status(400).json({ error: urlCheck.reason, code: 'SSRF_BLOCKED' });
        return;
      }
    }

    const updated = updateAppConnectionConfig(
      {
        api_base_url: apiBaseUrl,
        api_secret: typeof req.body?.api_secret === 'string' ? req.body.api_secret : undefined,
        clear_api_secret: Boolean(req.body?.clear_api_secret),
        auto_sync_enabled:
          req.body?.auto_sync_enabled !== undefined
            ? Boolean(req.body.auto_sync_enabled)
            : undefined,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'APP_CONNECTION_CONFIG_UPDATED',
      targetType: 'app_connection_settings',
      targetId: 1,
      details: `Updated App Connection settings (status=${updated.connection_status}, autoSync=${updated.auto_sync_enabled}).`,
      req,
    });

    res.json({ ok: true, appConnection: updated });
  } catch (err) {
    if (err instanceof TypeError) {
      res.status(400).json({ error: 'Invalid API Base URL format.' });
      return;
    }
    handlePkgError(res, err, 'Failed to save App Connection settings.');
  }
});

packageCodesAdminRouter.post('/app-connection/test', async (req, res) => {
  const db = getDb();
  const config = getAppConnectionPublicConfig(db);

  if (!config.api_base_url || !config.has_api_secret) {
    const updated = recordAppConnectionTestOutcome(
      {
        status: 'NOT_CONNECTED',
        errorMessage: 'NOT CONNECTED — FUTURE SETUP (API Base URL and API Secret are not configured).',
      },
      db
    );
    res.json({ ok: true, connected: false, appConnection: updated });
    return;
  }

  try {
    const targetUrl = `${config.api_base_url.replace(/\/+$/, '')}/health`;
    const urlCheck = await validateExternalUrlForServerFetch(targetUrl, {
      allowLoopbackOverride: process.env.ALLOW_PRIVATE_APP_CONN === 'true',
    });
    if (!urlCheck.ok) {
      throw new SsrfBlockedError(urlCheck.reason);
    }
    const secret = getDecryptedAppConnectionSecret(db);
    const ts = String(Date.now());
    const sig = crypto.createHmac('sha256', secret).update(`ping:${ts}`).digest('hex');

    const response = await safeServerFetch(targetUrl, {
      method: 'GET',
      headers: {
        'X-Etebox-Timestamp': ts,
        'X-Etebox-Signature': sig,
      },
      timeoutMs: 5000,
      allowLoopbackOverride: process.env.ALLOW_PRIVATE_APP_CONN === 'true',
    });

    if (!response.ok) {
      const updated = recordAppConnectionTestOutcome(
        {
          status: 'ERROR',
          errorMessage: `External app endpoint responded with HTTP ${response.status}.`,
        },
        db
      );
      res.json({ ok: true, connected: false, appConnection: updated });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated = recordAppConnectionTestOutcome(
      {
        status: 'CONNECTED',
        errorMessage: '',
        syncedAt: nowIso,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'APP_CONNECTION_TEST_SUCCEEDED',
      targetType: 'app_connection_settings',
      targetId: 1,
      details: 'Verified live Future App Connection endpoint health.',
      req,
    });

    res.json({ ok: true, connected: true, appConnection: updated });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Unable to reach external Future App API endpoint.';
    const updated = recordAppConnectionTestOutcome(
      {
        status: 'ERROR',
        errorMessage: msg,
      },
      db
    );
    res.json({ ok: true, connected: false, appConnection: updated });
  }
});

// ================= CRYPTOCURRENCY PAYMENT SETTINGS & HISTORY =================

packageCodesAdminRouter.get('/crypto/overview', (req, res) => {
  try {
    const db = getDb();
    const settings = getCryptoPaymentSettingsPublic(db);
    const orders = listCryptoOrdersForAdmin(
      {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        method: typeof req.query.method === 'string' ? req.query.method : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: 150,
      },
      db
    );
    res.json({ ok: true, settings, orders });
  } catch (err) {
    handlePkgError(res, err, 'Failed to load cryptocurrency payment settings.');
  }
});

packageCodesAdminRouter.put('/crypto/usdt', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;
    const db = getDb();
    const updated = updateUsdtCryptoSettings(
      {
        usdt_enabled:
          req.body?.usdt_enabled !== undefined ? Boolean(req.body.usdt_enabled) : undefined,
        trongrid_api_key:
          typeof req.body?.trongrid_api_key === 'string' ? req.body.trongrid_api_key : undefined,
        clear_trongrid_api_key: Boolean(req.body?.clear_trongrid_api_key),
        usdt_wallet_address:
          req.body?.usdt_wallet_address !== undefined
            ? String(req.body.usdt_wallet_address)
            : undefined,
        usdt_required_confirmations:
          req.body?.usdt_required_confirmations !== undefined
            ? Number(req.body.usdt_required_confirmations)
            : undefined,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'CRYPTO_USDT_SETTINGS_UPDATED',
      targetType: 'crypto_payment_settings',
      targetId: 1,
      details: `Updated USDT TRC20 settings (enabled=${updated.usdt_enabled}, wallet=${updated.usdt_wallet_address || 'none'}).`,
      req,
    });

    res.json({ ok: true, settings: updated });
  } catch (err) {
    handlePkgError(res, err, 'Failed to save USDT TRON TRC20 settings.');
  }
});

packageCodesAdminRouter.post('/crypto/usdt/test', async (req, res) => {
  try {
    const db = getDb();
    const result = await testTronGridConnection(db);
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: result.connected ? 'CRYPTO_USDT_API_TEST_OK' : 'CRYPTO_USDT_API_TEST_FAILED',
      targetType: 'crypto_payment_settings',
      targetId: 1,
      details: result.message,
      req,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handlePkgError(res, err, 'Failed to test TronGrid API connection.');
  }
});

packageCodesAdminRouter.put('/crypto/gram', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;
    const db = getDb();
    const updated = updateGramCryptoSettings(
      {
        gram_enabled:
          req.body?.gram_enabled !== undefined ? Boolean(req.body.gram_enabled) : undefined,
        toncenter_api_key:
          typeof req.body?.toncenter_api_key === 'string' ? req.body.toncenter_api_key : undefined,
        clear_toncenter_api_key: Boolean(req.body?.clear_toncenter_api_key),
        gram_wallet_address:
          req.body?.gram_wallet_address !== undefined
            ? String(req.body.gram_wallet_address)
            : undefined,
        gram_contract_address:
          req.body?.gram_contract_address !== undefined
            ? String(req.body.gram_contract_address)
            : undefined,
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'CRYPTO_GRAM_SETTINGS_UPDATED',
      targetType: 'crypto_payment_settings',
      targetId: 1,
      details: `Updated GRAM TON settings (enabled=${updated.gram_enabled}, contractVerified=${updated.gram_contract_verified}).`,
      req,
    });

    res.json({ ok: true, settings: updated });
  } catch (err) {
    handlePkgError(res, err, 'Failed to save GRAM TON settings.');
  }
});

packageCodesAdminRouter.post('/crypto/gram/test', async (req, res) => {
  try {
    const db = getDb();
    const result = await testTonCenterAndVerifyGramContract(db);
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: result.connected ? 'CRYPTO_GRAM_API_TEST_OK' : 'CRYPTO_GRAM_API_TEST_FAILED',
      targetType: 'crypto_payment_settings',
      targetId: 1,
      details: result.message,
      req,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handlePkgError(res, err, 'Failed to verify TON Center and GRAM contract.');
  }
});

packageCodesAdminRouter.get('/crypto/orders', (req, res) => {
  try {
    const db = getDb();
    const orders = listCryptoOrdersForAdmin(
      {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        method: typeof req.query.method === 'string' ? req.query.method : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: 200,
      },
      db
    );
    res.json({ ok: true, orders });
  } catch (err) {
    handlePkgError(res, err, 'Failed to load crypto payment history.');
  }
});

packageCodesAdminRouter.post('/crypto/orders/:id/verify', async (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid crypto order ID.' });
      return;
    }
    const db = getDb();
    const txHash = typeof req.body?.txHash === 'string' ? req.body.txHash.trim() : undefined;
    const result = await verifyCryptoOrderPayment(
      {
        orderId: id,
        txHash,
        isAdmin: true,
        adminUsername: req.admin?.username || 'admin',
      },
      db
    );
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'CRYPTO_ORDER_ADMIN_VERIFIED',
      targetType: 'crypto_payment_order',
      targetId: id,
      details: `Admin ran blockchain verification for ${result.order.order_uid} -> ${result.order.status}.`,
      req,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handlePkgError(res, err, 'Failed to verify crypto order on blockchain.');
  }
});

packageCodesAdminRouter.post('/crypto/orders/:id/resolve', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid crypto order ID.' });
      return;
    }
    const action =
      req.body?.action === 'MARK_FAILED_RELEASE_STOCK'
        ? 'MARK_FAILED_RELEASE_STOCK'
        : req.body?.action === 'DELIVER_VERIFIED_CODE'
        ? 'DELIVER_VERIFIED_CODE'
        : null;
    if (!action) {
      res.status(400).json({ error: 'Valid audited resolution action is required.' });
      return;
    }

    const db = getDb();
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const updated = adminResolveCryptoOrder(
      {
        orderId: id,
        action,
        note,
        adminId: req.admin?.id,
        adminUsername: req.admin?.username || 'admin',
      },
      db
    );

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: `CRYPTO_ORDER_RESOLVED_${action}`,
      targetType: 'crypto_payment_order',
      targetId: id,
      details: `${action} on ${updated.order_uid}: ${note.trim().slice(0, 140)}`,
      req,
    });
    logSecurityEvent(db, {
      severity: 'info',
      eventType: 'CRYPTO_ORDER_MANUAL_RESOLUTION',
      actorType: 'admin',
      actorIdentifier: req.admin?.username || 'admin',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: `Admin ${req.admin?.username || 'admin'} resolved crypto order ${updated.order_uid} via ${action}.`,
    });

    res.json({ ok: true, order: updated });
  } catch (err) {
    handlePkgError(res, err, 'Failed to resolve crypto order.');
  }
});

// ============================================================
// FUTURE APP SERVER-TO-SERVER ROUTER (/api/future-app)
// ============================================================
export const futureAppPublicRouter = Router();

const futureAppLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  keyPrefix: 'future_app_s2s',
});

export interface RequestWithRawBody extends Request {
  rawBody?: string;
}

futureAppPublicRouter.post('/registration-codes', futureAppLimiter, (req: RequestWithRawBody, res) => {
  const db = getDb();
  const secret = getDecryptedAppConnectionSecret(db);
  if (!secret) {
    res.status(503).json({
      ok: false,
      error: 'NOT CONNECTED — FUTURE SETUP',
      code: 'FUTURE_APP_NOT_CONFIGURED',
    });
    return;
  }

  const tsHeader = typeof req.headers['x-etebox-timestamp'] === 'string' ? req.headers['x-etebox-timestamp'].trim() : '';
  const nonceHeader = typeof req.headers['x-etebox-nonce'] === 'string' ? req.headers['x-etebox-nonce'].trim() : '';
  const sigHeader = typeof req.headers['x-etebox-signature'] === 'string' ? req.headers['x-etebox-signature'].trim().toLowerCase() : '';

  const tsNum = Number(tsHeader);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 60_000) {
    res.status(401).json({ error: 'Invalid or expired request timestamp.' });
    return;
  }
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(nonceHeader)) {
    res.status(401).json({ error: 'Invalid request nonce.' });
    return;
  }
  if (!/^[0-9a-f]{64}$/.test(sigHeader)) {
    res.status(401).json({ error: 'Missing or malformed request signature.' });
    return;
  }

  const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${tsHeader}.${nonceHeader}.${rawBody}`, 'utf8')
    .digest('hex');

  if (!timingSafeEqualStr(sigHeader, expectedSig)) {
    logSecurityEvent(db, {
      severity: 'high',
      eventType: 'FUTURE_APP_SIGNATURE_FAILED',
      actorType: 'system',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: 'Rejected future-app S2S registration code request with invalid HMAC signature.',
    });
    res.status(403).json({ error: 'Signature verification failed.' });
    return;
  }

  if (!recordAppConnectionNonce(nonceHeader, 120_000, db)) {
    logSecurityEvent(db, {
      severity: 'high',
      eventType: 'FUTURE_APP_NONCE_REPLAY',
      actorType: 'system',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: 'Blocked replayed nonce on /api/future-app/registration-codes.',
    });
    res.status(409).json({ error: 'Replay detected.' });
    return;
  }

  const tg = validateNumericTelegramUserId(req.body?.telegramUserId);
  if (!tg) {
    res.status(400).json({ error: 'Valid numeric telegramUserId is required.' });
    return;
  }

  try {
    const ttlMinutes = req.body?.ttlMinutes !== undefined ? Number(req.body.ttlMinutes) : undefined;
    const issued = issueFreeAppRegistrationCode(
      {
        telegramUserId: tg,
        source: 'FUTURE_APP',
        ttlMinutes,
        note: typeof req.body?.note === 'string' ? req.body.note : 'Future App API issuance',
      },
      db
    );
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      ok: true,
      code: issued.code,
      telegramUserId: tg,
      expiresAt: issued.record.expires_at,
    });
  } catch (err) {
    handlePkgError(res, err, 'Failed to issue registration code.');
  }
});
