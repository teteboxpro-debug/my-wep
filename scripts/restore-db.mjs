import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

const ENVELOPE_MAGIC = Buffer.from('ETBXENC1', 'ascii');

function resolveBackupKey(defaultDbPath) {
  const envKey = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }

  const keyFilePath = path.resolve(
    process.env.BACKUP_KEY_FILE || path.join(path.dirname(defaultDbPath), '.etebox_backup.key')
  );
  if (!fs.existsSync(keyFilePath)) {
    throw new Error(
      `Backup encryption key missing. Set BACKUP_ENCRYPTION_KEY or provide key file at ${keyFilePath}`
    );
  }
  const rawHex = fs.readFileSync(keyFilePath, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(rawHex)) {
    throw new Error(`Invalid backup encryption key format at ${keyFilePath}`);
  }
  return Buffer.from(rawHex, 'hex');
}

function parseArgs(argv) {
  let backupArg = '';
  let targetArg = (process.env.RESTORE_TARGET_PATH || '').trim();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      targetArg = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--target=')) {
      targetArg = arg.slice('--target='.length);
    } else if (!arg.startsWith('--') && !backupArg) {
      backupArg = arg;
    }
  }
  return { backupArg, targetArg };
}

async function main() {
  const { backupArg, targetArg } = parseArgs(process.argv.slice(2));
  if (!backupArg) {
    console.error('Usage: npm run restore -- <path-to-backup.db.enc|backup.db> [--target <path>]');
    process.exit(1);
  }

  const sourcePath = path.resolve(process.cwd(), backupArg);
  if (!fs.existsSync(sourcePath)) {
    console.error(`Backup file not found: ${sourcePath}`);
    process.exit(1);
  }

  const defaultDbPath = path.resolve(
    process.cwd(),
    process.env.DATABASE_PATH || './data/etebox.db'
  );
  const targetDbPath = targetArg ? path.resolve(process.cwd(), targetArg) : defaultDbPath;

  let tempDecryptedPath = null;
  let sqliteSourcePath = sourcePath;

  try {
    const rawBuf = fs.readFileSync(sourcePath);
    const isEncrypted =
      sourcePath.endsWith('.enc') ||
      (rawBuf.length >= ENVELOPE_MAGIC.length &&
        rawBuf.subarray(0, ENVELOPE_MAGIC.length).equals(ENVELOPE_MAGIC));

    if (isEncrypted) {
      const headerLen = 8 + 12 + 16 + 32;
      if (rawBuf.length <= headerLen || !rawBuf.subarray(0, 8).equals(ENVELOPE_MAGIC)) {
        console.error('Encrypted backup header is invalid or corrupted.');
        process.exit(1);
      }
      const iv = rawBuf.subarray(8, 20);
      const authTag = rawBuf.subarray(20, 36);
      const expectedSha256 = rawBuf.subarray(36, 68);
      const ciphertext = rawBuf.subarray(68);

      const key = resolveBackupKey(defaultDbPath);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

      const actualSha256 = crypto.createHash('sha256').update(plaintext).digest();
      if (!crypto.timingSafeEqual(expectedSha256, actualSha256)) {
        console.error('Backup SHA-256 checksum verification failed.');
        process.exit(1);
      }

      tempDecryptedPath = path.join(
        os.tmpdir(),
        `etebox_restore_tmp_${process.pid}_${crypto.randomBytes(8).toString('hex')}.db`
      );
      fs.writeFileSync(tempDecryptedPath, plaintext, { mode: 0o600 });
      sqliteSourcePath = tempDecryptedPath;
      console.log(`Encrypted backup decrypted & authenticated cleanly.`);
    }

    const check = new Database(sqliteSourcePath, { readonly: true });
    const integrity = check.pragma('integrity_check');
    const fk = check.pragma('foreign_key_check');
    check.close();

    const ok =
      Array.isArray(integrity) &&
      integrity.length > 0 &&
      integrity[0].integrity_check === 'ok' &&
      Array.isArray(fk) &&
      fk.length === 0;

    if (!ok) {
      console.error('Backup verification failed; aborting restore.', { integrity, fk });
      process.exit(1);
    }

    fs.mkdirSync(path.dirname(targetDbPath), { recursive: true, mode: 0o700 });

    if (fs.existsSync(targetDbPath)) {
      const safetyDir = path.resolve(path.dirname(targetDbPath), 'backups');
      fs.mkdirSync(safetyDir, { recursive: true, mode: 0o700 });
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const preRestorePath = path.join(
        safetyDir,
        `etebox_pre_restore_${ts}_${crypto.randomBytes(4).toString('hex')}.db`
      );
      const cur = new Database(targetDbPath, { readonly: true });
      await cur.backup(preRestorePath);
      cur.close();
      fs.chmodSync(preRestorePath, 0o600);
      console.log(`Safety snapshot saved to: ${preRestorePath}`);
    }

    const backupDb = new Database(sqliteSourcePath, { readonly: true });
    await backupDb.backup(targetDbPath);
    backupDb.close();
    fs.chmodSync(targetDbPath, 0o600);

    console.log(`Database restored cleanly from: ${sourcePath}`);
    console.log(`Target database path: ${targetDbPath}`);
    console.log(`Integrity check:`, integrity);
    console.log(`Foreign key check:`, fk);
  } finally {
    if (tempDecryptedPath && fs.existsSync(tempDecryptedPath)) {
      try {
        fs.unlinkSync(tempDecryptedPath);
      } catch {}
    }
  }
}

main().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});
