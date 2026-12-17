import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import { generateSevenDigitUserId, STORAGE_DIR } from './security.ts';

const DB_PATH = path.resolve(
  process.cwd(),
  process.env.DATABASE_PATH || './data/etebox.db'
);

// Pre-computed bcrypt hash (cost 12) for the initial seeded administrator account.
// Can be overridden via ADMIN_USERNAME and ADMIN_PASSWORD environment variables.
const INITIAL_ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'ABOODY').trim();
const INITIAL_ADMIN_HASH =
  '$2b$12$t2Xr4MyvtQJplBrzWZZ9guZ4VKE.LvZ8mSSfATbN9jGK2Q3NoL/5G';

// Pre-computed bcrypt hashes for initial catalog sample passwords & download codes
const CAT1_SAMPLE_HASH =
  '$2b$10$Ex1RPWrHTkgvquPA.fohMemK64dGZFnCuEi7UHyYnCVR7kIZfQ2x.';
const CAT2_SAMPLE_HASH =
  '$2b$10$8NgdB1IipuF/7CMwBUMqW.wl7Pu5FxwrnHh9Ea1nUnds3CrIL8wxO';
const DL_CODE_1_HASH =
  '$2b$10$2BwZ0MYA9uxxrLRqjJpz4.QkDpe/RR9e1q.poDougC0wCM3GPj.ZC';
const DL_CODE_2_HASH =
  '$2b$10$TME3CMt6v1ToBSIlWBy3zOM0PMzReV3toTwzwWc2qI5uJQiMFRotO';

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dataDir = path.dirname(DB_PATH);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(STORAGE_DIR, { recursive: true, mode: 0o700 });

  const db = new Database(DB_PATH);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  seedInitialData(db);

  try {
    fs.chmodSync(dataDir, 0o700);
    fs.chmodSync(STORAGE_DIR, 0o700);
    for (const filePath of [DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
      if (fs.existsSync(filePath)) {
        fs.chmodSync(filePath, 0o600);
      }
    }
  } catch {
    // Non-fatal if OS/mount disallows chmod
  }

  dbInstance = db;
  return db;
}

interface Migration {
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    name: '001_initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp')),
        contact_value TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        access_code TEXT UNIQUE,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'blocked', 'pending')),
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        last_login TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_users_access_code ON users(access_code);
      CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        sample_password_hash TEXT NOT NULL,
        sample_password_display TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_categories_sort_order ON categories(sort_order, id);

      CREATE TABLE IF NOT EXISTS files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        price TEXT NOT NULL,
        download_code_hash TEXT NOT NULL,
        download_link TEXT NOT NULL,
        buy_link TEXT NOT NULL,
        image_url TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_files_category_id ON files(category_id);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK(type IN ('access_request', 'blocked_user', 'password_recovery')),
        message TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read, created_at DESC);

      CREATE TABLE IF NOT EXISTS admins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        lockout_until TEXT
      );

      CREATE TABLE IF NOT EXISTS access_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp')),
        contact_value TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'paid', 'failed')),
        request_status TEXT NOT NULL DEFAULT 'pending' CHECK(request_status IN ('pending', 'approved', 'rejected')),
        status_token_hash TEXT,
        invoice_payload TEXT UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests(request_status, payment_status);

      CREATE TABLE IF NOT EXISTS password_recovery_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp')),
        contact_value TEXT NOT NULL,
        request_status TEXT NOT NULL DEFAULT 'pending' CHECK(request_status IN ('pending', 'resolved')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_pwd_recovery_status ON password_recovery_requests(request_status);
    `,
  },
  {
    name: '002_sessions_sample_tokens_payments',
    sql: `
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK(role IN ('user', 'admin')),
        subject_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_subject ON sessions(role, subject_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS sample_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sample_tokens_expires ON sample_tokens(expires_at);

      CREATE TABLE IF NOT EXISTS payment_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        access_request_id INTEGER REFERENCES access_requests(id) ON DELETE SET NULL,
        invoice_payload TEXT NOT NULL UNIQUE,
        telegram_payment_charge_id TEXT UNIQUE,
        provider_payment_charge_id TEXT,
        amount_stars INTEGER NOT NULL DEFAULT 200,
        currency TEXT NOT NULL DEFAULT 'XTR',
        status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created', 'paid', 'failed')),
        raw_payload TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        paid_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_payments_request ON payment_transactions(access_request_id);
    `,
  },
];

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT name FROM migrations').all() as { name: string }[]).map(
      (r) => r.name
    )
  );

  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.name)) {
      const tx = db.transaction(() => {
        db.exec(migration.sql);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migration.name);
      });
      tx();
    }
  }

  // Migration 003: Non-destructive VIP upgrades (7-digit ID, 5-char activation, login attempt monitoring)
  if (!applied.has('003_vip_upgrades')) {
    const tx = db.transaction(() => {
      ensureColumn(db, 'users', 'user_code', 'TEXT');
      ensureColumn(db, 'users', 'account_stage', "TEXT NOT NULL DEFAULT 'active'");
      ensureColumn(db, 'users', 'previous_status', 'TEXT');
      ensureColumn(db, 'users', 'login_failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(db, 'users', 'access_code_used', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(db, 'users', 'activated_at', 'TEXT');

      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_code ON users(user_code);
        CREATE INDEX IF NOT EXISTS idx_users_account_stage ON users(account_stage);

        CREATE TABLE IF NOT EXISTS login_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          user_code TEXT,
          username TEXT NOT NULL,
          login_method TEXT NOT NULL,
          failed_attempts_count INTEGER NOT NULL,
          account_status TEXT NOT NULL,
          ip_address TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_login_attempts_user ON login_attempts(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_login_attempts_created ON login_attempts(created_at DESC);
      `);

      // Backfill any pre-existing users with unique 7-digit IDs & preserved activation status
      const existingUsers = db
        .prepare('SELECT id, user_code, status, access_code FROM users')
        .all() as {
        id: number;
        user_code: string | null;
        status: string;
        access_code: string | null;
      }[];

      for (const u of existingUsers) {
        if (!u.user_code) {
          let code = generateSevenDigitUserId();
          while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(code)) {
            code = generateSevenDigitUserId();
          }
          const stage =
            u.status === 'active'
              ? 'active'
              : u.access_code
              ? 'paid'
              : 'new';
          db.prepare(
            `UPDATE users
             SET user_code = ?,
                 account_stage = ?,
                 access_code_used = CASE WHEN ? = 'active' THEN 1 ELSE 0 END,
                 activated_at = CASE WHEN ? = 'active' THEN CURRENT_TIMESTAMP ELSE NULL END
             WHERE id = ?`
          ).run(code, stage, stage, stage, u.id);
        }
      }

      // One-time update of the initial seeded admin username from Abood -> ABOODY
      // without changing the hashed password or touching custom admin usernames
      const oldSeeded = db
        .prepare("SELECT id FROM admins WHERE LOWER(username) = 'abood'")
        .get() as { id: number } | undefined;
      const alreadyAboody = db
        .prepare("SELECT id FROM admins WHERE LOWER(username) = 'aboody'")
        .get() as { id: number } | undefined;
      if (oldSeeded && !alreadyAboody) {
        db.prepare("UPDATE admins SET username = 'ABOODY' WHERE id = ?").run(
          oldSeeded.id
        );
      }

      db.prepare('INSERT INTO migrations (name) VALUES (?)').run('003_vip_upgrades');
    });
    tx();
  }

  // Migration 004: Non-destructive expansion of contact_type CHECK constraint to include 'email'
  // across users, access_requests, and password_recovery_requests while preserving all rows & FKs.
  if (!applied.has('004_email_contact_and_app_links')) {
    db.pragma('foreign_keys = OFF');
    try {
      const tx = db.transaction(() => {
        // 1. Rebuild users with email contact_type support
        db.exec(`
          CREATE TABLE users_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp', 'email')),
            contact_value TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            access_code TEXT UNIQUE,
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'blocked', 'pending')),
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            last_login TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            user_code TEXT,
            account_stage TEXT NOT NULL DEFAULT 'active',
            previous_status TEXT,
            login_failed_attempts INTEGER NOT NULL DEFAULT 0,
            access_code_used INTEGER NOT NULL DEFAULT 0,
            activated_at TEXT
          );
          INSERT INTO users_new (
            id, username, contact_type, contact_value, password_hash, access_code,
            status, failed_attempts, last_login, created_at, user_code, account_stage,
            previous_status, login_failed_attempts, access_code_used, activated_at
          )
          SELECT
            id, username, contact_type, contact_value, password_hash, access_code,
            status, failed_attempts, last_login, created_at, user_code, account_stage,
            previous_status, login_failed_attempts, access_code_used, activated_at
          FROM users;
          DROP TABLE users;
          ALTER TABLE users_new RENAME TO users;
          CREATE INDEX IF NOT EXISTS idx_users_access_code ON users(access_code);
          CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_code ON users(user_code);
          CREATE INDEX IF NOT EXISTS idx_users_account_stage ON users(account_stage);
        `);

        // 2. Rebuild access_requests with email contact_type support
        db.exec(`
          CREATE TABLE access_requests_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp', 'email')),
            contact_value TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'paid', 'failed')),
            request_status TEXT NOT NULL DEFAULT 'pending' CHECK(request_status IN ('pending', 'approved', 'rejected')),
            status_token_hash TEXT,
            invoice_payload TEXT UNIQUE,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
          );
          INSERT INTO access_requests_new (
            id, username, contact_type, contact_value, password_hash,
            payment_status, request_status, status_token_hash, invoice_payload, created_at
          )
          SELECT
            id, username, contact_type, contact_value, password_hash,
            payment_status, request_status, status_token_hash, invoice_payload, created_at
          FROM access_requests;
          DROP TABLE access_requests;
          ALTER TABLE access_requests_new RENAME TO access_requests;
          CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests(request_status, payment_status);
        `);

        // 3. Rebuild password_recovery_requests with email contact_type support
        db.exec(`
          CREATE TABLE password_recovery_requests_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp', 'email')),
            contact_value TEXT NOT NULL,
            request_status TEXT NOT NULL DEFAULT 'pending' CHECK(request_status IN ('pending', 'resolved')),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
          );
          INSERT INTO password_recovery_requests_new (
            id, contact_type, contact_value, request_status, created_at
          )
          SELECT
            id, contact_type, contact_value, request_status, created_at
          FROM password_recovery_requests;
          DROP TABLE password_recovery_requests;
          ALTER TABLE password_recovery_requests_new RENAME TO password_recovery_requests;
          CREATE INDEX IF NOT EXISTS idx_pwd_recovery_status ON password_recovery_requests(request_status);
        `);

        const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
        if (fkViolations.length > 0) {
          throw new Error(
            `Foreign key violation detected during migration 004: ${JSON.stringify(fkViolations)}`
          );
        }

        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(
          '004_email_contact_and_app_links'
        );
      });
      tx();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  // Migration 005: Default empty app download toggles to '1' (enabled) so saving a URL immediately shows the button
  // while empty or explicitly disabled links remain hidden. Never alters any already-populated URL toggle.
  if (!applied.has('005_app_links_default_enabled')) {
    const tx = db.transaction(() => {
      const androidUrl = db
        .prepare("SELECT value FROM settings WHERE key = 'android_app_url'")
        .get() as { value: string } | undefined;
      if (!androidUrl || !androidUrl.value.trim()) {
        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('android_app_enabled', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
        ).run();
      }
      const appleUrl = db
        .prepare("SELECT value FROM settings WHERE key = 'apple_app_url'")
        .get() as { value: string } | undefined;
      if (!appleUrl || !appleUrl.value.trim()) {
        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('apple_app_enabled', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
        ).run();
      }
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(
        '005_app_links_default_enabled'
      );
    });
    tx();
  }

  // Migration 006: Non-destructively expand notifications.type CHECK constraint to include 'security_alert'
  if (!applied.has('006_security_alert_notifications')) {
    const tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE notifications_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL CHECK(type IN ('access_request', 'blocked_user', 'password_recovery', 'security_alert')),
          message TEXT NOT NULL,
          is_read INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO notifications_new (id, type, message, is_read, created_at)
        SELECT id, type, message, is_read, created_at FROM notifications;
        DROP TABLE notifications;
        ALTER TABLE notifications_new RENAME TO notifications;
        CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read, created_at DESC);
      `);

      const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error(
          `Foreign key violation detected during migration 006: ${JSON.stringify(fkViolations)}`
        );
      }

      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(
        '006_security_alert_notifications'
      );
    });
    tx();
  }
}

function copySeedSampleImage(sourceRelative: string, destFilename: string): string | null {
  try {
    const destPath = path.join(STORAGE_DIR, destFilename);
    if (fs.existsSync(destPath)) {
      return destFilename;
    }
    const candidates = [
      path.resolve(process.cwd(), sourceRelative),
      path.resolve(process.cwd(), 'dist', sourceRelative),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        fs.copyFileSync(candidate, destPath);
        return destFilename;
      }
    }
  } catch {
    // Non-fatal if image file missing in custom deployment
  }
  return null;
}

function seedInitialData(db: Database.Database): void {
  // 1. Seed initial administrator account ONLY if admins table is empty
  // (preserves any username/password changes made via Admin Account Settings!)
  const adminCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM admins').get() as { cnt: number }
  ).cnt;

  if (adminCount === 0) {
    const passwordHash = process.env.ADMIN_PASSWORD
      ? bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12)
      : INITIAL_ADMIN_HASH;
    db.prepare(
      'INSERT INTO admins (username, password_hash, failed_attempts, lockout_until) VALUES (?, ?, 0, NULL)'
    ).run(INITIAL_ADMIN_USERNAME, passwordHash);
  }

  // 2. Seed default store settings (only insert missing keys)
  const defaultSettings: Record<string, string> = {
    telegram_link: 'https://t.me/eteboxvip',
    whatsapp_link: 'https://wa.me/10000000000',
    support_link: 'https://t.me/eteboxvipsupport',
    vip_support_contact_url: '',
    vip_request_button_enabled: '1',
    vip_bot_redirect_enabled: '1',
    vip_bot_url: '',
    vip_bot_disabled_message: 'VIP code requests are temporarily unavailable.',
    payment_url: 'https://t.me/eteboxvip',
    instagram_link: 'https://instagram.com/eteboxvip',
    twitter_link: 'https://x.com/eteboxvip',
    youtube_link: '',
    store_contact_info: 'ETEBOX VIP FOR MOVIES — 24/7 Private Digital Cinema Desk',
    android_app_url: '',
    android_app_enabled: '1',
    apple_app_url: '',
    apple_app_enabled: '1',
  };
  const upsertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [key, value] of Object.entries(defaultSettings)) {
    upsertSetting.run(key, value);
  }

  // 3. Seed default categories & catalog files only if categories table is completely empty
  const catCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM categories').get() as { cnt: number }
  ).cnt;

  if (catCount === 0) {
    const imgNoir = copySeedSampleImage(
      'src/assets/images/sample_cinema_noir_1796344280015.jpg',
      'seed_sample_noir.jpg'
    );
    const imgDesert = copySeedSampleImage(
      'src/assets/images/sample_cinema_desert_1796344277577.jpg',
      'seed_sample_desert.jpg'
    );
    const imgHeist = copySeedSampleImage(
      'src/assets/images/sample_cinema_heist_1796344279655.jpg',
      'seed_sample_heist.jpg'
    );
    const imgOcean = copySeedSampleImage(
      'src/assets/images/sample_cinema_ocean_1796344278954.jpg',
      'seed_sample_ocean.jpg'
    );

    const tx = db.transaction(() => {
      const cat1 = db
        .prepare(
          'INSERT INTO categories (name, sample_password_hash, sample_password_display, sort_order) VALUES (?, ?, ?, ?)'
        )
        .run('FILE 1 TO 50', CAT1_SAMPLE_HASH, 'VIP-SAMPLE-100', 1);

      const cat2 = db
        .prepare(
          'INSERT INTO categories (name, sample_password_hash, sample_password_display, sort_order) VALUES (?, ?, ?, ?)'
        )
        .run('FILE 51 TO 100', CAT2_SAMPLE_HASH, 'VIP-SAMPLE-200', 2);

      const insertFile = db.prepare(
        `INSERT INTO files (category_id, name, price, download_code_hash, download_link, buy_link, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      // 8 files in FILE 1 TO 50 so pagination (6 per page -> Page 1 + Page 2) works seamlessly
      const cat1Files = [
        ['FILE 01 — MIDNIGHT BOULEVARD 4K', '$15', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgNoir],
        ['FILE 02 — GOLDEN DUNES IMAX', '$18', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgDesert],
        ['FILE 03 — OBSIDIAN VAULT HDR', '$20', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgHeist],
        ['FILE 04 — MEDITERRANEAN DRIFT', '$16', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgOcean],
        ['FILE 05 — VELVET NOCTURNE REMUX', '$22', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgNoir],
        ['FILE 06 — SAHARA HORIZON 4K', '$19', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgDesert],
        ['FILE 07 — MONACO PROTOCOL UHD', '$25', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgHeist],
        ['FILE 08 — AMALFI TWILIGHT HDR10', '$17', DL_CODE_1_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgOcean],
      ];

      for (const f of cat1Files) {
        insertFile.run(cat1.lastInsertRowid, ...f);
      }

      const cat2Files = [
        ['FILE 51 — IMPERIAL ARCHIVE 4K', '$24', DL_CODE_2_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgHeist],
        ['FILE 52 — CASABLANCA RAIN 35MM', '$20', DL_CODE_2_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgNoir],
        ['FILE 53 — RED SEA MIRAGE IMAX', '$28', DL_CODE_2_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgDesert],
        ['FILE 54 — CAPRI HARBOR DIRECTOR CUT', '$21', DL_CODE_2_HASH, 'https://t.me/eteboxvip', 'https://t.me/eteboxvip', imgOcean],
      ];

      for (const f of cat2Files) {
        insertFile.run(cat2.lastInsertRowid, ...f);
      }
    });
    tx();
  }
}

export function getSettingsMap(db: Database.Database): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as {
    key: string;
    value: string;
  }[];
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}
