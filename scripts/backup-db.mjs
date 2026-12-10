import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

const ENVELOPE_MAGIC = Buffer.from('ETBXENC1', 'ascii'); // 8 bytes

function resolveBackupKey(dbPath) {
  const envKey = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    return {
      key: crypto.createHash('sha256').update(envKey, 'utf8').digest(),
      source: 'env:BACKUP_ENCRYPTION_KEY',
    };
  }

  // Separate from backupDir (data/backups) and never placed in public/ or dist/
  const keyFilePath = path.resolve(
    process.env.BACKUP_KEY_FILE || path.join(path.dirname(dbPath), '.etebox_backup.key')
  );
  fs.mkdirSync(path.dirname(keyFilePath), { recursive: true, mode: 0o700 });

  if (fs.existsSync(keyFilePath)) {
    const rawHex = fs.readFileSync(keyFilePath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(rawHex)) {
      try {
        fs.chmodSync(keyFilePath, 0o600);
      } catch {}
      return { key: Buffer.from(rawHex, 'hex'), source: keyFilePath };
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFilePath, generated.toString('hex'), { mode: 0o600 });
  return { key: generated, source: keyFilePath };
}

function pruneOldBackups(backupDir, keepCount) {
  if (!Number.isInteger(keepCount) || keepCount <= 0) return;
  const files = fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith('etebox_backup_') && (f.endsWith('.db.enc') || f.endsWith('.db')))
    .map((f) => {
      const fullPath = path.join(backupDir, f);
      return { name: f, fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const stale of files.slice(keepCount)) {
    try {
      fs.unlinkSync(stale.fullPath);
    } catch {}
  }
}

async function main() {
  const dbPath = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/etebox.db');
  if (!fs.existsSync(dbPath)) {
    console.error(`Database not found at: ${dbPath}`);
    process.exit(1);
  }

  const backupDir = path.resolve(
    process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups')
  );
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(backupDir, 0o700);
  } catch {}

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const randomSuffix = crypto.randomBytes(8).toString('hex');
  const encDestPath = path.join(backupDir, `etebox_backup_${ts}_${randomSuffix}.db.enc`);
  const tempRawPath = path.join(
    os.tmpdir(),
    `etebox_bk_tmp_${process.pid}_${crypto.randomBytes(8).toString('hex')}.db`
  );

  try {
    const source = new Database(dbPath, { readonly: true });
    await source.backup(tempRawPath);
    source.close();

    const verify = new Database(tempRawPath, { readonly: true });
    const integrity = verify.pragma('integrity_check');
    const fk = verify.pragma('foreign_key_check');
    verify.close();

    const ok =
      Array.isArray(integrity) &&
      integrity.length > 0 &&
      integrity[0].integrity_check === 'ok' &&
      Array.isArray(fk) &&
      fk.length === 0;

    if (!ok) {
      console.error('Database integrity check failed before encryption:', { integrity, fk });
      process.exit(1);
    }

    const plaintext = fs.readFileSync(tempRawPath);
    const sha256 = crypto.createHash('sha256').update(plaintext).digest(); // 32 bytes
    const { key, source: keySource } = resolveBackupKey(dbPath);
    const iv = crypto.randomBytes(12); // 12 bytes
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag(); // 16 bytes

    // Binary envelope: [8B magic 'ETBXENC1'][12B IV][16B GCM tag][32B plaintext SHA-256][ciphertext]
    const envelope = Buffer.concat([ENVELOPE_MAGIC, iv, authTag, sha256, ciphertext]);
    fs.writeFileSync(encDestPath, envelope, { mode: 0o600 });
    try {
      fs.chmodSync(encDestPath, 0o600);
    } catch {}

    const retention = Number(process.env.BACKUP_RETENTION_COUNT || 14);
    pruneOldBackups(backupDir, Number.isFinite(retention) && retention > 0 ? retention : 14);

    console.log(`Encrypted SQLite backup written safely to: ${encDestPath}`);
    console.log(`Key source (stored separately from backups): ${keySource}`);
    console.log(`Integrity check:`, integrity);
    console.log(`Foreign key check:`, fk);
    console.log(`Plaintext SHA-256:`, sha256.toString('hex'));
  } finally {
    if (fs.existsSync(tempRawPath)) {
      try {
        fs.unlinkSync(tempRawPath);
      } catch {}
    }
  }
}

main().catch((err) => {
  console.error('Backup failed:', err);
  process.exit(1);
});
