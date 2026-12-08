import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

async function main() {
  const dbPath = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/etebox.db');
  if (!fs.existsSync(dbPath)) {
    console.error(`Database not found at: ${dbPath}`);
    process.exit(1);
  }

  const backupDir = path.resolve(path.dirname(dbPath), 'backups');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const destPath = path.join(backupDir, `etebox_backup_${ts}.db`);

  const source = new Database(dbPath, { readonly: true });
  await source.backup(destPath);
  source.close();

  const verify = new Database(destPath, { readonly: true });
  const integrity = verify.pragma('integrity_check');
  const fk = verify.pragma('foreign_key_check');
  verify.close();

  fs.chmodSync(destPath, 0o600);

  console.log(`SQLite backup written safely to: ${destPath}`);
  console.log(`Integrity check:`, integrity);
  console.log(`Foreign key check:`, fk);
}

main().catch((err) => {
  console.error('Backup failed:', err);
  process.exit(1);
});
