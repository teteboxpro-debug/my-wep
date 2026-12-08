import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

async function main() {
  const backupArg = process.argv[2];
  if (!backupArg) {
    console.error('Usage: npm run restore -- <path-to-backup.db>');
    process.exit(1);
  }

  const sourcePath = path.resolve(process.cwd(), backupArg);
  if (!fs.existsSync(sourcePath)) {
    console.error(`Backup file not found: ${sourcePath}`);
    process.exit(1);
  }

  const check = new Database(sourcePath, { readonly: true });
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

  const dbPath = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/etebox.db');
  const safetyDir = path.resolve(path.dirname(dbPath), 'backups');
  fs.mkdirSync(safetyDir, { recursive: true, mode: 0o700 });

  if (fs.existsSync(dbPath)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const preRestorePath = path.join(safetyDir, `etebox_pre_restore_${ts}.db`);
    const cur = new Database(dbPath, { readonly: true });
    await cur.backup(preRestorePath);
    cur.close();
    fs.chmodSync(preRestorePath, 0o600);
    console.log(`Safety snapshot saved to: ${preRestorePath}`);
  }

  const backupDb = new Database(sourcePath, { readonly: true });
  await backupDb.backup(dbPath);
  backupDb.close();
  fs.chmodSync(dbPath, 0o600);

  console.log(`Database restored cleanly from: ${sourcePath}`);
}

main().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});
