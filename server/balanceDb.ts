import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { getProductAdminAccessCode } from './productEnhancementsDb.ts';
import { validateDownloadLinkOrRef, validateSafeUrl } from './security.ts';

export interface TopupPackageRow {
  id: number;
  package_code: string;
  name: string;
  stars_amount: number;
  credited_balance: number;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  usage_count?: number;
  completed_count?: number;
}

export interface TopupOrderRow {
  id: number;
  order_uid: string;
  user_id: number;
  user_code_snapshot: string;
  username_snapshot: string;
  package_id: number | null;
  package_code_snapshot: string;
  package_name_snapshot: string;
  stars_amount_snapshot: number;
  credited_balance_snapshot: number;
  payment_url: string | null;
  payment_link_sent_at: string | null;
  payment_status: 'UNPAID' | 'PAID' | 'CANCELLED';
  status: 'PENDING' | 'PAYMENT_LINK_SENT' | 'PAID' | 'CODE_SENT' | 'COMPLETED' | 'CANCELLED';
  recharge_code_status: 'NOT_ISSUED' | 'ISSUED' | 'USED';
  paid_confirmed_at: string | null;
  credited_at: string | null;
  created_at: string;
  updated_at: string;
  recharge_code?: string | null;
  recharge_code_state?: string | null;
  recharge_code_sent_at?: string | null;
  recharge_code_used_at?: string | null;
}

export interface ProductPurchaseRow {
  id: number;
  order_uid: string;
  user_id: number;
  file_id: number;
  file_name_snapshot: string;
  amount_deducted: number;
  payment_method: 'BALANCE' | 'TELEGRAM_STARS';
  product_code: string;
  status: 'COMPLETED' | 'REFUNDED';
  client_request_id: string | null;
  created_at: string;
  download_link?: string;
}

export interface BalanceTransactionRow {
  id: number;
  tx_uid: string;
  user_id: number;
  user_code_snapshot: string;
  username_snapshot: string;
  tx_type: 'TOP-UP CREDIT' | 'PRODUCT PURCHASE' | 'ADMIN ADJUSTMENT';
  amount_added: number;
  amount_deducted: number;
  balance_after: number;
  related_order_id: string | null;
  note: string | null;
  status: 'COMPLETED' | 'FAILED' | 'REVERSED';
  created_at: string;
}

export class BalanceDomainError extends Error {
  statusCode: number;
  code: string;
  meta?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    code = 'BALANCE_ERROR',
    meta?: Record<string, unknown>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.meta = meta;
  }
}

const initializedDbs = new WeakSet<Database.Database>();

function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function parseProductPrice(rawPrice: string): number {
  const cleaned = String(rawPrice || '')
    .replace(/[^0-9.]/g, '')
    .trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return roundMoney(num);
}

function randomAlphaNum(len: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function generateUid(prefix: string): string {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  return `${prefix}-${stamp}-${randomAlphaNum(6)}`;
}

export function generateUniqueRechargeCode(db: Database.Database): string {
  // High-entropy unique 12-character code (e.g. K7M4-9Q2W-X8P3) with unambiguous characters
  for (let attempt = 0; attempt < 40; attempt++) {
    const code = `${randomAlphaNum(4)}-${randomAlphaNum(4)}-${randomAlphaNum(4)}`;

    const existsInTopup = db
      .prepare('SELECT id FROM topup_recharge_codes WHERE UPPER(code) = UPPER(?)')
      .get(code);
    const existsInProduct = db
      .prepare('SELECT id FROM product_purchases WHERE UPPER(product_code) = UPPER(?)')
      .get(code);
    const existsInPkg = db
      .prepare('SELECT id FROM topup_packages WHERE UPPER(package_code) = UPPER(?)')
      .get(code);
    if (!existsInTopup && !existsInProduct && !existsInPkg) {
      return code;
    }
  }
  return `${randomAlphaNum(4)}-${randomAlphaNum(4)}-${randomAlphaNum(6)}`;
}

export function generateUniqueProductCode(db: Database.Database): string {
  for (let attempt = 0; attempt < 30; attempt++) {
    const code = `PRD-${randomAlphaNum(4)}-${randomAlphaNum(4)}`;
    const existsInProduct = db
      .prepare('SELECT id FROM product_purchases WHERE UPPER(product_code) = UPPER(?)')
      .get(code);
    const existsInTopup = db
      .prepare('SELECT id FROM topup_recharge_codes WHERE UPPER(code) = UPPER(?)')
      .get(code);
    if (!existsInProduct && !existsInTopup) {
      return code;
    }
  }
  return `PRD-${randomAlphaNum(6)}-${randomAlphaNum(4)}`;
}

/**
 * Safe, additive database setup for Balance Top-Up & Product Purchase system.
 * Creates ONLY new tables without modifying, dropping, or resetting any existing tables.
 */
export function ensureBalanceTables(db: Database.Database): void {
  if (initializedDbs.has(db)) {
    return;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_balances (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      balance REAL NOT NULL DEFAULT 0 CHECK(balance >= 0),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS topup_packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      package_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      stars_amount INTEGER NOT NULL CHECK(stars_amount > 0),
      credited_balance REAL NOT NULL CHECK(credited_balance > 0),
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS topup_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_uid TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_code_snapshot TEXT NOT NULL,
      username_snapshot TEXT NOT NULL,
      package_id INTEGER REFERENCES topup_packages(id) ON DELETE SET NULL,
      package_code_snapshot TEXT NOT NULL,
      package_name_snapshot TEXT NOT NULL,
      stars_amount_snapshot INTEGER NOT NULL CHECK(stars_amount_snapshot > 0),
      credited_balance_snapshot REAL NOT NULL CHECK(credited_balance_snapshot > 0),
      payment_url TEXT,
      payment_link_sent_at TEXT,
      payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(payment_status IN ('UNPAID', 'PAID', 'CANCELLED')),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'PAYMENT_LINK_SENT', 'PAID', 'CODE_SENT', 'COMPLETED', 'CANCELLED')),
      recharge_code_status TEXT NOT NULL DEFAULT 'NOT_ISSUED' CHECK(recharge_code_status IN ('NOT_ISSUED', 'ISSUED', 'USED')),
      paid_confirmed_at TEXT,
      credited_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_topup_orders_user ON topup_orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_topup_orders_status ON topup_orders(status, payment_status);
    CREATE INDEX IF NOT EXISTS idx_topup_orders_package ON topup_orders(package_id);

    CREATE TABLE IF NOT EXISTS topup_recharge_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL UNIQUE REFERENCES topup_orders(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credited_balance REAL NOT NULL CHECK(credited_balance > 0),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'USED', 'REVOKED')),
      sent_to_customer INTEGER NOT NULL DEFAULT 0,
      sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_topup_codes_upper ON topup_recharge_codes(UPPER(code));
    CREATE INDEX IF NOT EXISTS idx_topup_codes_user ON topup_recharge_codes(user_id);

    CREATE TABLE IF NOT EXISTS topup_payment_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL UNIQUE REFERENCES topup_orders(id) ON DELETE CASCADE,
      telegram_payment_charge_id TEXT NOT NULL UNIQUE,
      paid_stars INTEGER NOT NULL CHECK(paid_stars > 0),
      raw_payload TEXT,
      verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS product_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_uid TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      file_name_snapshot TEXT NOT NULL,
      amount_deducted REAL NOT NULL CHECK(amount_deducted >= 0),
      payment_method TEXT NOT NULL DEFAULT 'BALANCE' CHECK(payment_method IN ('BALANCE', 'TELEGRAM_STARS')),
      product_code TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'REFUNDED')),
      client_request_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, client_request_id)
    );
    CREATE INDEX IF NOT EXISTS idx_product_purchases_user ON product_purchases(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_product_purchases_lookup ON product_purchases(user_id, file_id, UPPER(product_code));

    CREATE TABLE IF NOT EXISTS balance_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_uid TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_code_snapshot TEXT NOT NULL,
      username_snapshot TEXT NOT NULL,
      tx_type TEXT NOT NULL CHECK(tx_type IN ('TOP-UP CREDIT', 'PRODUCT PURCHASE', 'ADMIN ADJUSTMENT')),
      amount_added REAL NOT NULL DEFAULT 0 CHECK(amount_added >= 0),
      amount_deducted REAL NOT NULL DEFAULT 0 CHECK(amount_deducted >= 0),
      balance_after REAL NOT NULL CHECK(balance_after >= 0),
      related_order_id TEXT,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'FAILED', 'REVERSED')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_balance_tx_user ON balance_transactions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_balance_tx_created ON balance_transactions(created_at DESC);
  `);

  // Seed initial 4 packages ONLY if topup_packages table is empty
  const pkgCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM topup_packages').get() as { cnt: number }
  ).cnt;

  if (pkgCount === 0) {
    const insertPkg = db.prepare(
      `INSERT INTO topup_packages (package_code, name, stars_amount, credited_balance, is_active, sort_order)
       VALUES (?, ?, ?, ?, 1, ?)`
    );
    const seedTx = db.transaction(() => {
      insertPkg.run('PKG-100', 'PACKAGE 1', 100, 110, 1);
      insertPkg.run('PKG-250', 'PACKAGE 2', 250, 270, 2);
      insertPkg.run('PKG-500', 'PACKAGE 3', 500, 550, 3);
      insertPkg.run('PKG-1000', 'PACKAGE 4', 1000, 1100, 4);
    });
    seedTx();
  }

  // Safe, non-destructive migration: if an older DB has UNIQUE on product_purchases.product_code,
  // relax ONLY that constraint while preserving 100% of existing purchase rows so multiple
  // customers can purchase the same product and each receive the exact original admin product code.
  const purTableSql = (
    db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'product_purchases'"
      )
      .get() as { sql: string } | undefined
  )?.sql;

  if (purTableSql && /product_code\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(purTableSql)) {
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE product_purchases_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_uid TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
          file_name_snapshot TEXT NOT NULL,
          amount_deducted REAL NOT NULL CHECK(amount_deducted >= 0),
          payment_method TEXT NOT NULL DEFAULT 'BALANCE' CHECK(payment_method IN ('BALANCE', 'TELEGRAM_STARS')),
          product_code TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'REFUNDED')),
          client_request_id TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, client_request_id)
        );
        INSERT INTO product_purchases_v2 (
          id, order_uid, user_id, file_id, file_name_snapshot,
          amount_deducted, payment_method, product_code, status, client_request_id, created_at
        )
        SELECT id, order_uid, user_id, file_id, file_name_snapshot,
               amount_deducted, payment_method, product_code, status, client_request_id, created_at
        FROM product_purchases;
        DROP TABLE product_purchases;
        ALTER TABLE product_purchases_v2 RENAME TO product_purchases;
        CREATE INDEX IF NOT EXISTS idx_product_purchases_user ON product_purchases(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_product_purchases_lookup ON product_purchases(user_id, file_id, UPPER(product_code));
      `);
    });
    migrateTx();
  }

  initializedDbs.add(db);
}

export function getBalanceDb(): Database.Database {
  const db = getDb();
  ensureBalanceTables(db);
  return db;
}

export function getUserBalance(userId: number): number {
  const db = getBalanceDb();
  const row = db
    .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
    .get(userId) as { balance: number } | undefined;
  return row ? roundMoney(row.balance) : 0;
}

// ============================================================
// PACKAGES
// ============================================================

export function listActiveTopupPackages(): TopupPackageRow[] {
  const db = getBalanceDb();
  return db
    .prepare(
      `SELECT id, package_code, name, stars_amount, credited_balance, is_active, sort_order, created_at, updated_at
       FROM topup_packages
       WHERE is_active = 1
       ORDER BY sort_order ASC, stars_amount ASC, id ASC`
    )
    .all() as TopupPackageRow[];
}

export function listAllTopupPackagesWithStats(): TopupPackageRow[] {
  const db = getBalanceDb();
  return db
    .prepare(
      `SELECT p.id, p.package_code, p.name, p.stars_amount, p.credited_balance,
              p.is_active, p.sort_order, p.created_at, p.updated_at,
              COUNT(o.id) AS usage_count,
              SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_count
       FROM topup_packages p
       LEFT JOIN topup_orders o ON o.package_id = p.id
       GROUP BY p.id
       ORDER BY p.sort_order ASC, p.id ASC`
    )
    .all() as TopupPackageRow[];
}

export function createTopupPackage(input: {
  package_code: string;
  name: string;
  stars_amount: number;
  credited_balance: number;
  is_active: number;
  sort_order?: number;
}): TopupPackageRow {
  const db = getBalanceDb();
  const existing = db
    .prepare('SELECT id FROM topup_packages WHERE UPPER(package_code) = UPPER(?)')
    .get(input.package_code);
  if (existing) {
    throw new BalanceDomainError(
      `Package code "${input.package_code}" already exists.`,
      409,
      'DUPLICATE_PACKAGE_CODE'
    );
  }

  const info = db
    .prepare(
      `INSERT INTO topup_packages (package_code, name, stars_amount, credited_balance, is_active, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.package_code,
      input.name,
      input.stars_amount,
      roundMoney(input.credited_balance),
      input.is_active ? 1 : 0,
      input.sort_order ?? 0
    );

  return db
    .prepare(
      `SELECT id, package_code, name, stars_amount, credited_balance, is_active, sort_order, created_at, updated_at,
              0 AS usage_count, 0 AS completed_count
       FROM topup_packages WHERE id = ?`
    )
    .get(Number(info.lastInsertRowid)) as TopupPackageRow;
}

export function updateTopupPackage(
  id: number,
  input: {
    package_code: string;
    name: string;
    stars_amount: number;
    credited_balance: number;
    is_active: number;
    sort_order?: number;
  }
): TopupPackageRow {
  const db = getBalanceDb();
  const existing = db.prepare('SELECT id FROM topup_packages WHERE id = ?').get(id);
  if (!existing) {
    throw new BalanceDomainError('Package not found.', 404, 'PACKAGE_NOT_FOUND');
  }

  const conflict = db
    .prepare('SELECT id FROM topup_packages WHERE UPPER(package_code) = UPPER(?) AND id != ?')
    .get(input.package_code, id);
  if (conflict) {
    throw new BalanceDomainError(
      `Package code "${input.package_code}" is already assigned to another package.`,
      409,
      'DUPLICATE_PACKAGE_CODE'
    );
  }

  db.prepare(
    `UPDATE topup_packages
     SET package_code = ?,
         name = ?,
         stars_amount = ?,
         credited_balance = ?,
         is_active = ?,
         sort_order = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    input.package_code,
    input.name,
    input.stars_amount,
    roundMoney(input.credited_balance),
    input.is_active ? 1 : 0,
    input.sort_order ?? 0,
    id
  );

  return listAllTopupPackagesWithStats().find((p) => p.id === id)!;
}

export function toggleTopupPackage(id: number): TopupPackageRow {
  const db = getBalanceDb();
  const existing = db
    .prepare('SELECT id, is_active FROM topup_packages WHERE id = ?')
    .get(id) as { id: number; is_active: number } | undefined;
  if (!existing) {
    throw new BalanceDomainError('Package not found.', 404, 'PACKAGE_NOT_FOUND');
  }
  db.prepare(
    `UPDATE topup_packages
     SET is_active = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(existing.is_active === 1 ? 0 : 1, id);

  return listAllTopupPackagesWithStats().find((p) => p.id === id)!;
}

export function deleteUnusedTopupPackage(id: number): void {
  const db = getBalanceDb();
  const existing = db.prepare('SELECT id FROM topup_packages WHERE id = ?').get(id);
  if (!existing) {
    throw new BalanceDomainError('Package not found.', 404, 'PACKAGE_NOT_FOUND');
  }

  const used = db
    .prepare('SELECT COUNT(*) as cnt FROM topup_orders WHERE package_id = ?')
    .get(id) as { cnt: number };
  if (used.cnt > 0) {
    throw new BalanceDomainError(
      'Cannot delete a package that has existing order history. Deactivate it instead so historical orders remain intact.',
      409,
      'PACKAGE_IN_USE'
    );
  }

  db.prepare('DELETE FROM topup_packages WHERE id = ?').run(id);
}

// ============================================================
// TOP-UP ORDERS (CUSTOMER REQUESTS + MANUAL ADMIN WORKFLOW)
// ============================================================

const TOPUP_ORDER_SELECT = `
  SELECT o.id, o.order_uid, o.user_id, o.user_code_snapshot, o.username_snapshot,
         o.package_id, o.package_code_snapshot, o.package_name_snapshot,
         o.stars_amount_snapshot, o.credited_balance_snapshot,
         o.payment_url, o.payment_link_sent_at, o.payment_status, o.status,
         o.recharge_code_status, o.paid_confirmed_at, o.credited_at,
         o.created_at, o.updated_at,
         c.code AS recharge_code,
         c.status AS recharge_code_state,
         c.sent_at AS recharge_code_sent_at,
         c.used_at AS recharge_code_used_at
  FROM topup_orders o
  LEFT JOIN topup_recharge_codes c ON c.order_id = o.id
`;

export function createCustomerTopupOrder(input: {
  userId: number;
  userCode: string;
  username: string;
  packageId: number;
}): TopupOrderRow {
  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const pkg = db
      .prepare(
        `SELECT id, package_code, name, stars_amount, credited_balance, is_active
         FROM topup_packages
         WHERE id = ?`
      )
      .get(input.packageId) as TopupPackageRow | undefined;

    if (!pkg || pkg.is_active !== 1) {
      throw new BalanceDomainError(
        'Selected top-up package is not available.',
        404,
        'PACKAGE_UNAVAILABLE'
      );
    }

    const orderUid = generateUid('TOP');
    const info = db
      .prepare(
        `INSERT INTO topup_orders (
          order_uid, user_id, user_code_snapshot, username_snapshot,
          package_id, package_code_snapshot, package_name_snapshot,
          stars_amount_snapshot, credited_balance_snapshot,
          payment_status, status, recharge_code_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNPAID', 'PENDING', 'ISSUED')`
      )
      .run(
        orderUid,
        input.userId,
        input.userCode,
        input.username,
        pkg.id,
        pkg.package_code,
        pkg.name,
        pkg.stars_amount,
        roundMoney(pkg.credited_balance)
      );

    const newOrderId = Number(info.lastInsertRowid);

    // Automatically generate ONE unique final top-up code bound to this customer, package, and Order ID.
    // Stored for Admin Dashboard only — never revealed to the customer before Telegram payment.
    const uniqueTopupCode = generateUniqueRechargeCode(db);
    db.prepare(
      `INSERT INTO topup_recharge_codes (code, order_id, user_id, credited_balance, status, sent_to_customer)
       VALUES (?, ?, ?, ?, 'ACTIVE', 0)`
    ).run(uniqueTopupCode, newOrderId, input.userId, roundMoney(pkg.credited_balance));

    const createdOrder = db
      .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
      .get(newOrderId) as TopupOrderRow;

    // Strip the generated code from customer-facing return value
    return {
      ...createdOrder,
      recharge_code: null,
    };
  });

  return tx.immediate();
}

export function listCustomerTopupOrders(userId: number): TopupOrderRow[] {
  const db = getBalanceDb();
  const rows = db
    .prepare(`${TOPUP_ORDER_SELECT} WHERE o.user_id = ? ORDER BY o.id DESC`)
    .all(userId) as TopupOrderRow[];

  // Never expose the website-generated top-up code in customer API responses;
  // the Telegram payment bot reveals the code only after successful payment.
  return rows.map((row) => ({
    ...row,
    recharge_code: null,
  }));
}

export function listAllTopupOrdersForAdmin(): TopupOrderRow[] {
  const db = getBalanceDb();
  return db
    .prepare(`${TOPUP_ORDER_SELECT} ORDER BY o.id DESC`)
    .all() as TopupOrderRow[];
}

export function getPackageUsageOrders(packageId: number): TopupOrderRow[] {
  const db = getBalanceDb();
  return db
    .prepare(`${TOPUP_ORDER_SELECT} WHERE o.package_id = ? ORDER BY o.id DESC LIMIT 100`)
    .all(packageId) as TopupOrderRow[];
}

/**
 * Step 4: Admin manually pastes and sends a Telegram payment URL for one specific order.
 * Does NOT mark the order as PAID and rejects reusing another order's payment link.
 */
export function adminSetOrderPaymentLink(orderId: number, rawUrl: string): TopupOrderRow {
  const safeUrl = validateSafeUrl(rawUrl, false);
  if (!safeUrl) {
    throw new BalanceDomainError(
      'Please enter a valid http:// or https:// Telegram payment URL.',
      400,
      'INVALID_URL'
    );
  }

  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT id, status, payment_status, user_id FROM topup_orders WHERE id = ?')
      .get(orderId) as
      | { id: number; status: string; payment_status: string; user_id: number }
      | undefined;

    if (!order) {
      throw new BalanceDomainError('Top-up order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new BalanceDomainError(
        'Cannot update payment link for a completed or cancelled order.',
        409,
        'ORDER_CLOSED'
      );
    }

    // Do not reuse one customer's payment link for another order/customer
    const reused = db
      .prepare('SELECT id, order_uid FROM topup_orders WHERE payment_url = ? AND id != ?')
      .get(safeUrl, orderId) as { id: number; order_uid: string } | undefined;
    if (reused) {
      throw new BalanceDomainError(
        `This payment URL is already assigned to order ${reused.order_uid}. Each order must have its own unique payment link.`,
        409,
        'DUPLICATE_PAYMENT_URL'
      );
    }

    const nextStatus = order.payment_status === 'PAID' ? order.status : 'PAYMENT_LINK_SENT';

    db.prepare(
      `UPDATE topup_orders
       SET payment_url = ?,
           payment_link_sent_at = CURRENT_TIMESTAMP,
           status = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(safeUrl, nextStatus, orderId);

    return db
      .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
      .get(orderId) as TopupOrderRow;
  });

  return tx.immediate();
}

/**
 * Step 5: Admin explicitly verifies and confirms payment, changing status to PAID.
 */
export function adminConfirmOrderPayment(orderId: number): TopupOrderRow {
  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT id, status, payment_status FROM topup_orders WHERE id = ?')
      .get(orderId) as { id: number; status: string; payment_status: string } | undefined;

    if (!order) {
      throw new BalanceDomainError('Top-up order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'CANCELLED') {
      throw new BalanceDomainError(
        'Cannot confirm payment on a cancelled order.',
        409,
        'ORDER_CANCELLED'
      );
    }
    if (order.payment_status === 'PAID') {
      return db
        .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
        .get(orderId) as TopupOrderRow;
    }

    db.prepare(
      `UPDATE topup_orders
       SET payment_status = 'PAID',
           status = 'PAID',
           paid_confirmed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(orderId);

    return db
      .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
      .get(orderId) as TopupOrderRow;
  });

  return tx.immediate();
}

/**
 * Look up an unpaid top-up order by invoice payload (Order ID, "topup:<Order ID>", or unique top-up code)
 * for Telegram Bot API pre_checkout_query validation.
 */
export function findTopupOrderByTelegramReference(reference: string): TopupOrderRow | null {
  const cleaned = (reference || '').trim();
  if (!cleaned) return null;
  const normalized = cleaned.replace(/^topup:/i, '').trim();
  const db = getBalanceDb();
  const row = db
    .prepare(
      `${TOPUP_ORDER_SELECT}
       WHERE UPPER(o.order_uid) = UPPER(?)
          OR UPPER(c.code) = UPPER(?)`
    )
    .get(normalized, normalized) as TopupOrderRow | undefined;
  return row || null;
}

/**
 * Server-verified Telegram payment confirmation (called from secured Telegram webhook / bot callback).
 * Atomically records the Telegram payment receipt (blocking duplicate charge replays), verifies the
 * exact Stars amount, and marks the order PAID so the customer can redeem their code immediately.
 */
export function confirmTopupOrderPaymentFromTelegram(input: {
  reference: string;
  telegramPaymentChargeId: string;
  paidStars: number;
  rawPayload?: string;
}): {
  ok: true;
  duplicate: boolean;
  order: TopupOrderRow;
} {
  const ref = (input.reference || '').trim().replace(/^topup:/i, '').trim();
  const chargeId = (input.telegramPaymentChargeId || '').trim();
  const paidStars = Math.trunc(Number(input.paidStars));

  if (!ref) {
    throw new BalanceDomainError('Order reference or top-up code is required.', 400, 'INVALID_REFERENCE');
  }
  if (!chargeId || chargeId.length > 160) {
    throw new BalanceDomainError('Valid Telegram payment charge ID is required.', 400, 'INVALID_CHARGE_ID');
  }
  if (!Number.isInteger(paidStars) || paidStars <= 0) {
    throw new BalanceDomainError('Valid Telegram Stars payment amount is required.', 400, 'INVALID_AMOUNT');
  }

  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const existingReceipt = db
      .prepare(
        'SELECT order_id FROM topup_payment_receipts WHERE telegram_payment_charge_id = ?'
      )
      .get(chargeId) as { order_id: number } | undefined;

    if (existingReceipt) {
      const existingOrder = db
        .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
        .get(existingReceipt.order_id) as TopupOrderRow;
      return { ok: true as const, duplicate: true, order: existingOrder };
    }

    const order = db
      .prepare(
        `SELECT o.id, o.order_uid, o.stars_amount_snapshot, o.payment_status, o.status
         FROM topup_orders o
         LEFT JOIN topup_recharge_codes c ON c.order_id = o.id
         WHERE UPPER(o.order_uid) = UPPER(?)
            OR UPPER(c.code) = UPPER(?)`
      )
      .get(ref, ref) as
      | {
          id: number;
          order_uid: string;
          stars_amount_snapshot: number;
          payment_status: string;
          status: string;
        }
      | undefined;

    if (!order) {
      throw new BalanceDomainError('Matching top-up order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'CANCELLED') {
      throw new BalanceDomainError('Cannot confirm payment on a cancelled order.', 409, 'ORDER_CANCELLED');
    }
    if (paidStars !== order.stars_amount_snapshot) {
      throw new BalanceDomainError(
        `Paid Telegram Stars (${paidStars}) does not match expected package amount (${order.stars_amount_snapshot}).`,
        400,
        'AMOUNT_MISMATCH'
      );
    }

    if (order.payment_status === 'PAID') {
      const currentOrder = db
        .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
        .get(order.id) as TopupOrderRow;
      return { ok: true as const, duplicate: true, order: currentOrder };
    }

    db.prepare(
      `INSERT INTO topup_payment_receipts (order_id, telegram_payment_charge_id, paid_stars, raw_payload)
       VALUES (?, ?, ?, ?)`
    ).run(order.id, chargeId, paidStars, input.rawPayload || null);

    db.prepare(
      `UPDATE topup_orders
       SET payment_status = 'PAID',
           status = CASE WHEN status = 'COMPLETED' THEN 'COMPLETED' ELSE 'PAID' END,
           paid_confirmed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(order.id);

    const updated = db
      .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
      .get(order.id) as TopupOrderRow;

    return { ok: true as const, duplicate: false, order: updated };
  });

  return tx.immediate();
}

export function adminCancelTopupOrder(orderId: number): TopupOrderRow {
  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT id, status, credited_at FROM topup_orders WHERE id = ?')
      .get(orderId) as { id: number; status: string; credited_at: string | null } | undefined;

    if (!order) {
      throw new BalanceDomainError('Top-up order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'COMPLETED' || order.credited_at) {
      throw new BalanceDomainError(
        'Cannot cancel an order whose balance has already been credited.',
        409,
        'ORDER_ALREADY_COMPLETED'
      );
    }

    db.prepare(
      `UPDATE topup_recharge_codes
       SET status = 'REVOKED'
       WHERE order_id = ? AND status = 'ACTIVE'`
    ).run(orderId);

    db.prepare(
      `UPDATE topup_orders
       SET status = 'CANCELLED',
           payment_status = CASE WHEN payment_status = 'PAID' THEN 'PAID' ELSE 'CANCELLED' END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(orderId);

    return db
      .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
      .get(orderId) as TopupOrderRow;
  });

  return tx.immediate();
}

/**
 * Step 6: After payment is confirmed PAID, admin generates or enters a unique recharge code
 * and sends it to the customer through the website notification.
 */
export function adminIssueRechargeCode(
  orderId: number,
  customCode?: string
): TopupOrderRow {
  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const order = db
      .prepare(
        `SELECT id, order_uid, user_id, credited_balance_snapshot, payment_status, status, credited_at
         FROM topup_orders
         WHERE id = ?`
      )
      .get(orderId) as
      | {
          id: number;
          order_uid: string;
          user_id: number;
          credited_balance_snapshot: number;
          payment_status: string;
          status: string;
          credited_at: string | null;
        }
      | undefined;

    if (!order) {
      throw new BalanceDomainError('Top-up order not found.', 404, 'ORDER_NOT_FOUND');
    }

    // Strict rule: Never issue a usable recharge code before payment confirmation
    if (order.payment_status !== 'PAID') {
      throw new BalanceDomainError(
        'Payment must be confirmed (PAID) before issuing a recharge code.',
        409,
        'PAYMENT_NOT_CONFIRMED'
      );
    }

    if (order.status === 'COMPLETED' || order.credited_at) {
      throw new BalanceDomainError(
        'This order has already been completed and credited.',
        409,
        'ORDER_COMPLETED'
      );
    }

    const existingCode = db
      .prepare('SELECT id, code, status FROM topup_recharge_codes WHERE order_id = ?')
      .get(orderId) as { id: number; code: string; status: string } | undefined;

    if (existingCode) {
      throw new BalanceDomainError(
        `A recharge code (${existingCode.code}) has already been issued for this order.`,
        409,
        'CODE_ALREADY_ISSUED'
      );
    }

    let finalCode = '';
    if (customCode && customCode.trim()) {
      const cleaned = customCode.trim().toUpperCase();
      if (!/^[A-Z0-9-]{4,32}$/.test(cleaned)) {
        throw new BalanceDomainError(
          'Recharge code must be 4-32 uppercase letters, numbers, or hyphens.',
          400,
          'INVALID_CODE_FORMAT'
        );
      }

      // Guarantee uniqueness across top-up codes, product codes, and package codes
      const dupTopup = db
        .prepare('SELECT id FROM topup_recharge_codes WHERE UPPER(code) = UPPER(?)')
        .get(cleaned);
      const dupProduct = db
        .prepare('SELECT id FROM product_purchases WHERE UPPER(product_code) = UPPER(?)')
        .get(cleaned);
      const dupPkg = db
        .prepare('SELECT id FROM topup_packages WHERE UPPER(package_code) = UPPER(?)')
        .get(cleaned);

      if (dupTopup || dupProduct || dupPkg) {
        throw new BalanceDomainError(
          `Code "${cleaned}" is already in use. Every recharge code must be unique.`,
          409,
          'DUPLICATE_CODE'
        );
      }
      finalCode = cleaned;
    } else {
      finalCode = generateUniqueRechargeCode(db);
    }

    db.prepare(
      `INSERT INTO topup_recharge_codes (code, order_id, user_id, credited_balance, status, sent_to_customer)
       VALUES (?, ?, ?, ?, 'ACTIVE', 1)`
    ).run(finalCode, order.id, order.user_id, roundMoney(order.credited_balance_snapshot));

    db.prepare(
      `UPDATE topup_orders
       SET status = 'CODE_SENT',
           recharge_code_status = 'ISSUED',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(order.id);

    return db
      .prepare(`${TOPUP_ORDER_SELECT} WHERE o.id = ?`)
      .get(order.id) as TopupOrderRow;
  });

  return tx.immediate();
}

// ============================================================
// STEP 7 — REDEEM RECHARGE CODE (TYPE 2 ONLY, ATOMIC)
// ============================================================

export function redeemCustomerRechargeCode(
  input: {
    userId: number;
    userCode: string;
    username: string;
    rawCode: string;
  },
  explicitDb?: Database.Database
): {
  creditedAmount: number;
  newBalance: number;
  orderUid: string;
  packageName: string;
  txUid: string;
} {
  const code = (input.rawCode || '').trim().toUpperCase();
  if (!code || code.length > 64) {
    throw new BalanceDomainError('Please enter a valid recharge code.', 400, 'EMPTY_CODE');
  }

  const db = explicitDb ? (ensureBalanceTables(explicitDb), explicitDb) : getBalanceDb();
  const tx = db.transaction(() => {
    // Explicit Type 1 vs Type 2 separation: never allow a PRODUCT CODE or PACKAGE CODE to add balance
    const isProductCode = db
      .prepare('SELECT id FROM product_purchases WHERE UPPER(product_code) = UPPER(?)')
      .get(code);
    if (isProductCode) {
      throw new BalanceDomainError(
        'This is a product access code, not a balance recharge code. Product codes cannot credit balance.',
        400,
        'WRONG_CODE_TYPE'
      );
    }

    const isPackageCode = db
      .prepare('SELECT id FROM topup_packages WHERE UPPER(package_code) = UPPER(?)')
      .get(code);
    if (isPackageCode) {
      throw new BalanceDomainError(
        'Invalid recharge code. Package identification codes cannot credit account balance.',
        400,
        'INVALID_RECHARGE_CODE'
      );
    }

    const codeRow = db
      .prepare(
        `SELECT c.id AS code_id, c.code, c.order_id, c.user_id AS code_user_id,
                c.credited_balance, c.status AS code_status, c.used_at,
                o.order_uid, o.user_id AS order_user_id, o.payment_status,
                o.status AS order_status, o.credited_balance_snapshot, o.credited_at,
                o.package_name_snapshot
         FROM topup_recharge_codes c
         JOIN topup_orders o ON o.id = c.order_id
         WHERE UPPER(c.code) = UPPER(?)`
      )
      .get(code) as
      | {
          code_id: number;
          code: string;
          order_id: number;
          code_user_id: number;
          credited_balance: number;
          code_status: string;
          used_at: string | null;
          order_uid: string;
          order_user_id: number;
          payment_status: string;
          order_status: string;
          credited_balance_snapshot: number;
          credited_at: string | null;
          package_name_snapshot: string;
        }
      | undefined;

    if (!codeRow) {
      // Check delivered STARS / USDT inventory package codes (including Telegram Bot & Website Crypto codes)
      const hasPackageCodesTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='package_codes'")
        .get();
      if (hasPackageCodesTable) {
        const pkgCols = new Set(
          (db.prepare('PRAGMA table_info(package_codes)').all() as { name: string }[]).map((c) => c.name)
        );
        const creditValCol = pkgCols.has('credit_balance_value') ? 'credit_balance_value' : '0 AS credit_balance_value';
        const pkgCodeRow = db
          .prepare(
            `SELECT id, section, package_ref_key, package_label_snapshot, batch_id, code, status,
                    payment_method, payment_reference, assigned_customer_id, assigned_customer_code,
                    telegram_user_id, ${creditValCol}, redeemed_at
             FROM package_codes
             WHERE UPPER(code_norm) = UPPER(?)
               AND section IN ('STARS', 'USDT')`
          )
          .get(code) as
          | {
              id: number;
              section: 'STARS' | 'USDT';
              package_ref_key: string;
              package_label_snapshot: string;
              batch_id: number | null;
              code: string;
              status: string;
              payment_method: string;
              payment_reference: string;
              assigned_customer_id: number | null;
              assigned_customer_code: string;
              telegram_user_id: string;
              credit_balance_value: number;
              redeemed_at: string | null;
            }
          | undefined;

        if (pkgCodeRow) {
          // Website-assigned codes belong strictly to that customer; unassigned Telegram bot codes
          // (assigned_customer_id IS NULL) can be redeemed in ANY logged-in ETEBOX VIP user account.
          if (
            pkgCodeRow.assigned_customer_id !== null &&
            pkgCodeRow.assigned_customer_id !== undefined &&
            pkgCodeRow.assigned_customer_id !== input.userId
          ) {
            throw new BalanceDomainError(
              'This package code is not assigned to your account.',
              403,
              'CODE_WRONG_CUSTOMER'
            );
          }
          if (pkgCodeRow.status === 'REDEEMED' || pkgCodeRow.redeemed_at) {
            throw new BalanceDomainError('This package code has already been redeemed.', 409, 'CODE_ALREADY_USED');
          }
          if (pkgCodeRow.status !== 'DELIVERED' && pkgCodeRow.status !== 'SOLD') {
            throw new BalanceDomainError('This package code is not currently redeemable.', 409, 'CODE_INACTIVE');
          }

          let pkgCreditAmount = 0;
          if (pkgCodeRow.section === 'STARS') {
            const topPkg = db
              .prepare('SELECT credited_balance FROM topup_packages WHERE id = ?')
              .get(Number(pkgCodeRow.package_ref_key)) as { credited_balance: number } | undefined;
            pkgCreditAmount = roundMoney(topPkg?.credited_balance || pkgCodeRow.credit_balance_value || 0);
          } else {
            const hasCryptoOrdersTable = db
              .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='crypto_payment_orders'")
              .get();
            const cryptoOrd = hasCryptoOrdersTable
              ? (db
                  .prepare(
                    `SELECT credited_stars_snapshot FROM crypto_payment_orders
                     WHERE delivered_code_id = ? AND user_id = ? AND status = 'CODE DELIVERED'
                     ORDER BY id DESC LIMIT 1`
                  )
                  .get(pkgCodeRow.id, input.userId) as { credited_stars_snapshot: number } | undefined)
              : undefined;

            if (cryptoOrd && Number.isFinite(cryptoOrd.credited_stars_snapshot) && cryptoOrd.credited_stars_snapshot > 0) {
              pkgCreditAmount = roundMoney(cryptoOrd.credited_stars_snapshot);
            } else {
              const usdtPkg = db
                .prepare('SELECT usdt_amount FROM usdt_packages WHERE id = ?')
                .get(Number(pkgCodeRow.package_ref_key)) as { usdt_amount: number } | undefined;
              const settings = db
                .prepare('SELECT stars_unit_amount, usd_per_stars_unit, usdt_rounding_mode FROM package_code_settings WHERE id = 1')
                .get() as
                | { stars_unit_amount: number; usd_per_stars_unit: number; usdt_rounding_mode: string }
                | undefined;
              const usdtAmt = Number(usdtPkg?.usdt_amount || 0);
              const unitStars = Number(settings?.stars_unit_amount || 100);
              const unitUsd = Number(settings?.usd_per_stars_unit || 1.6);
              if (usdtAmt > 0 && unitStars > 0 && unitUsd > 0) {
                const rawStars = (usdtAmt / unitUsd) * unitStars;
                if (settings?.usdt_rounding_mode === 'FLOOR') {
                  pkgCreditAmount = Math.floor(rawStars);
                } else if (settings?.usdt_rounding_mode === 'ROUND') {
                  pkgCreditAmount = Math.round(rawStars);
                } else {
                  pkgCreditAmount = roundMoney(rawStars);
                }
              }
              if (pkgCreditAmount <= 0 && Number(pkgCodeRow.credit_balance_value) > 0) {
                pkgCreditAmount = roundMoney(Number(pkgCodeRow.credit_balance_value));
              }
            }
          }

          if (pkgCreditAmount <= 0) {
            throw new BalanceDomainError('Unable to determine star balance credit for this package.', 409, 'INVALID_PACKAGE_CREDIT');
          }

          const nowIso = new Date().toISOString();
          const pkgUpd = db
            .prepare(
              `UPDATE package_codes
               SET status = 'REDEEMED',
                   assigned_customer_id = COALESCE(assigned_customer_id, ?),
                   assigned_customer_code = CASE WHEN assigned_customer_code = '' THEN ? ELSE assigned_customer_code END,
                   redeemed_at = ?,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND status IN ('DELIVERED', 'SOLD') AND redeemed_at IS NULL`
            )
            .run(input.userId, input.userCode, nowIso, pkgCodeRow.id);

          if (pkgUpd.changes !== 1) {
            throw new BalanceDomainError('This package code has already been redeemed.', 409, 'CODE_ALREADY_USED');
          }

          db.prepare(
            `INSERT INTO user_balances (user_id, balance, updated_at)
             VALUES (?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(user_id) DO UPDATE SET
               balance = ROUND(balance + excluded.balance, 2),
               updated_at = CURRENT_TIMESTAMP`
          ).run(input.userId, pkgCreditAmount);

          const balRow = db
            .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
            .get(input.userId) as { balance: number };
          const newBalance = roundMoney(balRow.balance);

          const txUid = generateUid('TXN');
          const orderRef = pkgCodeRow.payment_reference || `PKGCODE-${pkgCodeRow.id}`;
          db.prepare(
            `INSERT INTO balance_transactions (
              tx_uid, user_id, user_code_snapshot, username_snapshot,
              tx_type, amount_added, amount_deducted, balance_after,
              related_order_id, note, status
            ) VALUES (?, ?, ?, ?, 'TOP-UP CREDIT', ?, 0, ?, ?, ?, 'COMPLETED')`
          ).run(
            txUid,
            input.userId,
            input.userCode,
            input.username,
            pkgCreditAmount,
            newBalance,
            orderRef,
            `Redeemed ${pkgCodeRow.section} package code (${pkgCodeRow.package_label_snapshot})`
          );

          db.prepare(
            `INSERT INTO package_code_delivery_history
             (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
              telegram_user_id, payment_method, payment_reference, details)
             VALUES (?, ?, ?, ?, 'REDEEMED', ?, ?, ?, ?, ?, ?)`
          ).run(
            pkgCodeRow.id,
            pkgCodeRow.section,
            pkgCodeRow.package_ref_key,
            pkgCodeRow.batch_id,
            input.userId,
            input.userCode,
            pkgCodeRow.telegram_user_id || '',
            pkgCodeRow.payment_method,
            orderRef,
            `Customer ${input.userCode} redeemed delivered code (+${pkgCreditAmount} Stars).`
          );

          return {
            creditedAmount: pkgCreditAmount,
            newBalance,
            orderUid: orderRef,
            packageName: pkgCodeRow.package_label_snapshot,
            txUid,
          };
        }
      }

      throw new BalanceDomainError(
        'Invalid recharge code. Please check the code and try again.',
        404,
        'CODE_NOT_FOUND'
      );
    }

    // Check 3: Code must belong to the authenticated customer
    if (codeRow.code_user_id !== input.userId || codeRow.order_user_id !== input.userId) {
      throw new BalanceDomainError(
        'This recharge code belongs to another account and cannot be redeemed here.',
        403,
        'CODE_WRONG_CUSTOMER'
      );
    }

    // Check 4: Reject cancelled orders or already-used / inactive codes
    // NOTE: Because the website is NOT directly integrated with the external Telegram payment bot,
    // redeeming a valid, unused website-generated code completes the top-up even when payment_status is UNPAID.
    if (codeRow.order_status === 'CANCELLED' || codeRow.payment_status === 'CANCELLED') {
      throw new BalanceDomainError(
        'This top-up order was cancelled and its recharge code can no longer be redeemed.',
        409,
        'ORDER_CANCELLED'
      );
    }
    if (codeRow.code_status === 'USED' || codeRow.used_at) {
      throw new BalanceDomainError(
        'This recharge code has already been used.',
        409,
        'CODE_ALREADY_USED'
      );
    }
    if (codeRow.code_status !== 'ACTIVE') {
      throw new BalanceDomainError(
        'This recharge code is no longer active.',
        409,
        'CODE_INACTIVE'
      );
    }
    if (codeRow.order_status === 'COMPLETED' || codeRow.credited_at) {
      throw new BalanceDomainError(
        'This top-up order has already been credited.',
        409,
        'ORDER_ALREADY_CREDITED'
      );
    }

    // Retrieve exact credited balance strictly from the original DB order record (never trust frontend)
    const creditAmount = roundMoney(codeRow.credited_balance_snapshot);

    // Atomic conditional updates to guarantee single-use redemption and prevent double-credit
    const codeUpdate = db
      .prepare(
        `UPDATE topup_recharge_codes
         SET status = 'USED', used_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'ACTIVE' AND used_at IS NULL`
      )
      .run(codeRow.code_id);

    if (codeUpdate.changes !== 1) {
      throw new BalanceDomainError('This recharge code has already been used.', 409, 'CODE_ALREADY_USED');
    }

    const orderUpdate = db
      .prepare(
        `UPDATE topup_orders
         SET payment_status = 'PAID',
             status = 'COMPLETED',
             recharge_code_status = 'USED',
             paid_confirmed_at = COALESCE(paid_confirmed_at, CURRENT_TIMESTAMP),
             credited_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND credited_at IS NULL AND status != 'CANCELLED'`
      )
      .run(codeRow.order_id);

    if (orderUpdate.changes !== 1) {
      throw new BalanceDomainError('This top-up order has already been credited.', 409, 'ORDER_ALREADY_CREDITED');
    }

    // Credit balance atomically
    db.prepare(
      `INSERT INTO user_balances (user_id, balance, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET
         balance = ROUND(balance + excluded.balance, 2),
         updated_at = CURRENT_TIMESTAMP`
    ).run(input.userId, creditAmount);

    const balRow = db
      .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
      .get(input.userId) as { balance: number };
    const newBalance = roundMoney(balRow.balance);

    const txUid = generateUid('TXN');
    db.prepare(
      `INSERT INTO balance_transactions (
        tx_uid, user_id, user_code_snapshot, username_snapshot,
        tx_type, amount_added, amount_deducted, balance_after,
        related_order_id, note, status
      ) VALUES (?, ?, ?, ?, 'TOP-UP CREDIT', ?, 0, ?, ?, ?, 'COMPLETED')`
    ).run(
      txUid,
      input.userId,
      input.userCode,
      input.username,
      creditAmount,
      newBalance,
      codeRow.order_uid,
      `Redeemed code ${codeRow.code} (${codeRow.package_name_snapshot})`
    );

    return {
      creditedAmount: creditAmount,
      newBalance,
      orderUid: codeRow.order_uid,
      packageName: codeRow.package_name_snapshot,
      txUid,
    };
  });

  return tx.immediate();
}

// ============================================================
// STEP 8 — PRODUCT PURCHASE WITH WEBSITE BALANCE (TYPE 1 CODE)
// ============================================================

export function purchaseProductWithBalance(input: {
  userId: number;
  userCode: string;
  username: string;
  fileId: number;
  clientRequestId?: string;
}): {
  purchase: ProductPurchaseRow;
  productName: string;
  amountDeducted: number;
  remainingBalance: number;
  productCode: string;
  downloadUrl: string;
  duplicatePrevented: boolean;
} {
  const db = getBalanceDb();
  const normalizedReqId =
    typeof input.clientRequestId === 'string' && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 80)
      : null;

  const tx = db.transaction(() => {
    // 1. Idempotency protection: prevent duplicate charge if same request is retried
    if (normalizedReqId) {
      const existingPurchase = db
        .prepare(
          `SELECT p.*, f.download_link
           FROM product_purchases p
           JOIN files f ON f.id = p.file_id
           WHERE p.user_id = ? AND p.client_request_id = ?`
        )
        .get(input.userId, normalizedReqId) as
        | (ProductPurchaseRow & { download_link: string })
        | undefined;

      if (existingPurchase) {
        const currentBal = getUserBalance(input.userId);
        const latestAdminCode =
          getProductAdminAccessCode(db, existingPurchase.file_id) ||
          existingPurchase.product_code;
        return {
          purchase: { ...existingPurchase, product_code: latestAdminCode, download_link: undefined },
          productName: existingPurchase.file_name_snapshot,
          amountDeducted: roundMoney(existingPurchase.amount_deducted),
          remainingBalance: currentBal,
          productCode: latestAdminCode,
          downloadUrl: '',
          duplicatePrevented: true,
        };
      }
    }

    // 2. Load product strictly from DB (never trust frontend price!)
    const file = db
      .prepare('SELECT id, name, price, download_link, video_id, delivery_mode FROM files WHERE id = ?')
      .get(input.fileId) as
      | {
          id: number;
          name: string;
          price: string;
          download_link: string;
          video_id?: number | null;
          delivery_mode?: string | null;
        }
      | undefined;

    if (!file) {
      throw new BalanceDomainError('Product not found.', 404, 'FILE_NOT_FOUND');
    }

    const priceAmount = parseProductPrice(file.price);
    if (priceAmount <= 0) {
      throw new BalanceDomainError(
        'This product does not have a valid balance price configured.',
        400,
        'INVALID_PRODUCT_PRICE'
      );
    }

    const mode = file.delivery_mode || 'link';
    const validDownloadRef = validateDownloadLinkOrRef(file.download_link);
    const hasUploadedVideo = Boolean(file.video_id && (mode === 'video' || mode === 'both'));
    const hasValidLink = Boolean(validDownloadRef && (mode === 'link' || mode === 'both'));
    if (!hasUploadedVideo && !hasValidLink) {
      throw new BalanceDomainError(
        'This product does not currently have a valid download link or uploaded video.',
        400,
        'INVALID_DOWNLOAD_URL'
      );
    }

    // Retrieve the EXACT original product access code entered by the administrator.
    // NEVER generate a random PRD-XXXX-XXXX code!
    const adminProductCode = getProductAdminAccessCode(db, file.id);
    if (!adminProductCode) {
      throw new BalanceDomainError(
        'This product access code has not been saved in the Admin Dashboard yet. Please ask the administrator to save the product code first.',
        409,
        'PRODUCT_CODE_NOT_CONFIGURED'
      );
    }

    // 3. Ensure user balance row exists and verify balance on server
    db.prepare(
      `INSERT OR IGNORE INTO user_balances (user_id, balance, updated_at)
       VALUES (?, 0, CURRENT_TIMESTAMP)`
    ).run(input.userId);

    const balRow = db
      .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
      .get(input.userId) as { balance: number };
    const currentBalance = roundMoney(balRow.balance);

    if (currentBalance < priceAmount) {
      throw new BalanceDomainError('INSUFFICIENT BALANCE', 402, 'INSUFFICIENT_BALANCE', {
        currentBalance,
        requiredPrice: priceAmount,
      });
    }

    // 4. Atomic conditional balance deduction (cannot go negative)
    const deductResult = db
      .prepare(
        `UPDATE user_balances
         SET balance = ROUND(balance - ?, 2),
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ? AND balance >= ?`
      )
      .run(priceAmount, input.userId, priceAmount);

    if (deductResult.changes !== 1) {
      throw new BalanceDomainError('INSUFFICIENT BALANCE', 402, 'INSUFFICIENT_BALANCE', {
        currentBalance,
        requiredPrice: priceAmount,
      });
    }

    const afterRow = db
      .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
      .get(input.userId) as { balance: number };
    const remainingBalance = roundMoney(afterRow.balance);

    // 5. Record purchase storing the exact original admin-entered product access code
    const orderUid = generateUid('PUR');
    const productCode = adminProductCode;

    const purchaseInfo = db
      .prepare(
        `INSERT INTO product_purchases (
          order_uid, user_id, file_id, file_name_snapshot,
          amount_deducted, payment_method, product_code, status, client_request_id
        ) VALUES (?, ?, ?, ?, ?, 'BALANCE', ?, 'COMPLETED', ?)`
      )
      .run(
        orderUid,
        input.userId,
        file.id,
        file.name,
        priceAmount,
        productCode,
        normalizedReqId
      );

    // 6. Record immutable audit transaction
    const txUid = generateUid('TXN');
    db.prepare(
      `INSERT INTO balance_transactions (
        tx_uid, user_id, user_code_snapshot, username_snapshot,
        tx_type, amount_added, amount_deducted, balance_after,
        related_order_id, note, status
      ) VALUES (?, ?, ?, ?, 'PRODUCT PURCHASE', 0, ?, ?, ?, ?, 'COMPLETED')`
    ).run(
      txUid,
      input.userId,
      input.userCode,
      input.username,
      priceAmount,
      remainingBalance,
      orderUid,
      `Purchased "${file.name}"`
    );

    const purchase = db
      .prepare('SELECT * FROM product_purchases WHERE id = ?')
      .get(Number(purchaseInfo.lastInsertRowid)) as ProductPurchaseRow;

    // Do NOT leak raw downloadUrl here — customer verifies productCode through Download verification modal
    return {
      purchase: { ...purchase, download_link: undefined },
      productName: file.name,
      amountDeducted: priceAmount,
      remainingBalance,
      productCode,
      downloadUrl: '',
      duplicatePrevented: false,
    };
  });

  return tx.immediate();
}

/**
 * Used ONLY by existing download verification (/api/files/:id/verify-download)
 * to verify TYPE 1 PRODUCT CODE bound strictly to (user_id, file_id).
 * Never matches TYPE 2 TOP-UP CODES.
 */
export function verifyUserProductPurchaseCode(
  userId: number,
  fileId: number,
  rawCode: string
): boolean {
  const code = (rawCode || '').trim().toUpperCase();
  if (!code) return false;
  const db = getBalanceDb();
  const row = db
    .prepare(
      `SELECT id
       FROM product_purchases
       WHERE user_id = ? AND file_id = ? AND UPPER(product_code) = UPPER(?) AND status = 'COMPLETED'`
    )
    .get(userId, fileId, code);
  return Boolean(row);
}

// ============================================================
// HISTORY & AUDITED ADMIN ADJUSTMENTS
// ============================================================

export function listCustomerPurchases(userId: number): ProductPurchaseRow[] {
  const db = getBalanceDb();
  const rows = db
    .prepare(
      `SELECT p.id, p.order_uid, p.user_id, p.file_id, p.file_name_snapshot,
              p.amount_deducted, p.payment_method, p.product_code, p.status,
              p.client_request_id, p.created_at
       FROM product_purchases p
       WHERE p.user_id = ?
       ORDER BY p.id DESC`
    )
    .all(userId) as ProductPurchaseRow[];

  return rows.map((row) => {
    const adminCode = getProductAdminAccessCode(db, row.file_id);
    return {
      ...row,
      product_code: adminCode || row.product_code,
      download_link: undefined,
    };
  });
}

export function listCustomerTransactions(userId: number): BalanceTransactionRow[] {
  const db = getBalanceDb();
  return db
    .prepare(
      `SELECT id, tx_uid, user_id, user_code_snapshot, username_snapshot,
              tx_type, amount_added, amount_deducted, balance_after,
              related_order_id, note, status, created_at
       FROM balance_transactions
       WHERE user_id = ?
       ORDER BY id DESC`
    )
    .all(userId) as BalanceTransactionRow[];
}

export function listAllTransactionsForAdmin(): BalanceTransactionRow[] {
  const db = getBalanceDb();
  return db
    .prepare(
      `SELECT id, tx_uid, user_id, user_code_snapshot, username_snapshot,
              tx_type, amount_added, amount_deducted, balance_after,
              related_order_id, note, status, created_at
       FROM balance_transactions
       ORDER BY id DESC
       LIMIT 500`
    )
    .all() as BalanceTransactionRow[];
}

export function adminAdjustUserBalance(input: {
  userId: number;
  direction: 'add' | 'deduct';
  amount: number;
  note: string;
}): {
  newBalance: number;
  transaction: BalanceTransactionRow;
} {
  const cleanAmount = roundMoney(input.amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new BalanceDomainError('Adjustment amount must be greater than zero.', 400, 'INVALID_AMOUNT');
  }

  const db = getBalanceDb();
  const tx = db.transaction(() => {
    const user = db
      .prepare('SELECT id, user_code, username FROM users WHERE id = ?')
      .get(input.userId) as { id: number; user_code: string; username: string } | undefined;

    if (!user) {
      throw new BalanceDomainError('Customer account not found.', 404, 'USER_NOT_FOUND');
    }

    db.prepare(
      `INSERT OR IGNORE INTO user_balances (user_id, balance, updated_at)
       VALUES (?, 0, CURRENT_TIMESTAMP)`
    ).run(user.id);

    if (input.direction === 'add') {
      db.prepare(
        `UPDATE user_balances
         SET balance = ROUND(balance + ?, 2), updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ?`
      ).run(cleanAmount, user.id);
    } else {
      const upd = db
        .prepare(
          `UPDATE user_balances
           SET balance = ROUND(balance - ?, 2), updated_at = CURRENT_TIMESTAMP
           WHERE user_id = ? AND balance >= ?`
        )
        .run(cleanAmount, user.id, cleanAmount);
      if (upd.changes !== 1) {
        throw new BalanceDomainError(
          'Cannot deduct more than the customer current balance.',
          400,
          'NEGATIVE_BALANCE_PREVENTED'
        );
      }
    }

    const balRow = db
      .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
      .get(user.id) as { balance: number };
    const newBalance = roundMoney(balRow.balance);

    const txUid = generateUid('TXN');
    const adjRef = generateUid('ADJ');
    const info = db
      .prepare(
        `INSERT INTO balance_transactions (
          tx_uid, user_id, user_code_snapshot, username_snapshot,
          tx_type, amount_added, amount_deducted, balance_after,
          related_order_id, note, status
        ) VALUES (?, ?, ?, ?, 'ADMIN ADJUSTMENT', ?, ?, ?, ?, ?, 'COMPLETED')`
      )
      .run(
        txUid,
        user.id,
        user.user_code || String(user.id),
        user.username,
        input.direction === 'add' ? cleanAmount : 0,
        input.direction === 'deduct' ? cleanAmount : 0,
        newBalance,
        adjRef,
        (input.note || '').trim().slice(0, 240) || 'Manual admin balance adjustment'
      );

    const transaction = db
      .prepare('SELECT * FROM balance_transactions WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as BalanceTransactionRow;

    return { newBalance, transaction };
  });

  return tx.immediate();
}
