# ETEBOX VIP FOR MOVIES — VPS Security Hardening, Backup, & Incident Response Guide

This document distinguishes between **controls implemented inside the website codebase** and **VPS / DNS / Reverse-Proxy / Cloud WAF controls** recommended during production deployment.

---

## 1. Web Application Firewall (WAF), DDoS Mitigation & Network Rules

### Implemented in Application Code (`server.ts`, `server/security.ts`, `server/routes/*`)
- **Sensitive Path & File Protection (`blockSensitivePathsMiddleware`)**: Blocks public HTTP access (`403`/`404`) to `.env`, `.git`, `.db`/`.sqlite`/`.db-wal`/`.db-shm`, `.bak`, `.sql`, `.enc`, `.key`, `.map`, `/data/`, `/backups/`, `/storage/`, `/server/`, `/scripts/`, `/bot/`, and `../` or encoded `%2e%2e` traversal paths.
- **Application-Layer WAF (`wafInspectionMiddleware`)**: Inspects `/api/*` paths, query parameters, and parsed request bodies for SQL injection signatures, script/XSS injection tags, prototype pollution keys (`__proto__`, `constructor`, `prototype`), null bytes, and JNDI payloads while exempting password fields, bot tokens, and validated URL fields so legitimate user passwords and admin URLs are never blocked.
- **Per-Endpoint Rate Limiting & Automated Abuse Detection**: Progressive rate limiters protect VIP auth, FREE STORE auth/registration, access-code verification, payment/recharge code redemption, points store purchases, video ad start/postback routes, and admin login (including per-IP anti-lockout tracking on unknown admin usernames).

### Recommended VPS & External Network Setup (Before Going Live)
- **External WAF & DDoS Mitigation**: Place **Cloudflare** (Proxied DNS with Managed WAF Rules, Bot Fight / Super Bot Fight Mode, DDoS L3/L4/L7 mitigation, and Strict Full TLS) or equivalent provider WAF in front of the VPS origin IP.
  - Configure WAF exclusions/compatibility so authenticated admin JSON uploads (`multipart/form-data` up to 5 MB for product sample images), Telegram webhook POSTs (`/api/payments/telegram/webhook`), and ad postbacks (`/api/get-free/ads/postback`) are not false-flagged, while still enforcing managed OWASP rules on public endpoints.
  - Hide the origin VPS IP behind Cloudflare and restrict HTTP/HTTPS (`80`/`443`) to Cloudflare edge IPs where practical.
- **VPS Firewall (`ufw`)**:
  ```bash
  sudo ufw default deny incoming
  sudo ufw default allow outgoing
  sudo ufw allow OpenSSH # Or custom SSH port if changed
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
  sudo ufw enable
  ```
  - **Do NOT expose port `3000` (Express backend) directly to the public internet.** Bind Node.js to `127.0.0.1:3000` behind Nginx/Caddy or block `3000/tcp` in `ufw`.
  - **Database & Internal Files**: SQLite (`./data/etebox.db`), backups (`./data/backups/`), and uploaded private samples (`./storage/samples/`) remain local filesystem files with `0700` directory and `0600` file permissions; no TCP database port is opened.
- **SSH Hardening (`/etc/ssh/sshd_config`)**:
  - `PermitRootLogin no`
  - `PasswordAuthentication no` (SSH Ed25519/RSA key-pair auth only)
  - `MaxAuthTries 3`
  - Optional: `fail2ban` protecting `sshd` and Nginx rate-limit bursts.

---

## 2. DNS, TLS, Reverse Proxy & HTTPS Hardening

### Implemented in Application Code (`server.ts`, `server/security.ts`)
- `app.set('trust proxy', parseTrustProxy())` parses trusted reverse-proxy `X-Forwarded-For` and `X-Forwarded-Proto` headers (`TRUST_PROXY=1` in `.env.example`).
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` is automatically emitted in `production` when `isRequestSecure(req)` is true.
- Session cookies use `HttpOnly`, `Secure`, `SameSite=None`, `Partitioned` over HTTPS.
- Explicit `ALLOWED_ORIGINS` and `APP_URL` CORS + CSRF allowlisting rejects untrusted cross-origin requests.

### Recommended Nginx Reverse Proxy Configuration
Configure Certbot / Let's Encrypt TLS 1.2 + 1.3 certificates and forward requests to the local Node.js server (`http://127.0.0.1:3000`):

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name your-domain.com www.your-domain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name your-domain.com;

    ssl_certificate /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 10m;

    # Block hidden files & private directories at proxy layer too
    location ~ /\.(?!well-known) { deny all; return 403; }
    location ~* ^/(data|backups|storage|server|scripts|bot)/ { deny all; return 403; }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
    }
}
```

### Recommended DNS Records
- **A / AAAA**: Point root domain and subdomains to the CDN/VPS endpoint.
- **CAA**: Restrict certificate issuance to Let's Encrypt (`0 issue "letsencrypt.org"`).
- **SPF / DMARC (if domain sends email)**: `v=spf1 -all` and `v=DMARC1; p=reject;` if no outbound mail is sent from the domain, preventing spoofing.

---

## 3. Encrypted Database Backups & Verified Restore

### Implemented Scripts (`scripts/backup-db.mjs`, `scripts/restore-db.mjs`)
- **Encryption**: Backups are created via SQLite hot `.backup()` to a temporary file, verified with `PRAGMA integrity_check` and `PRAGMA foreign_key_check`, hashed with SHA-256, encrypted using **AES-256-GCM**, and written as `data/backups/etebox_backup_<timestamp>_<randomHex>.db.enc` (`0o600`). Temporary plaintext snapshots are removed in `finally`.
- **Separate Key Storage**: Production deployments should set `BACKUP_ENCRYPTION_KEY` in the server environment (or an external root-owned secret store / off-box backup vault) rather than leaving keys beside encrypted `.db.enc` archives. When unset locally, a `0o600` key file is stored separately at `data/.etebox_backup.key` outside `data/backups/`.
- **Retention**: Automatically keeps the newest `BACKUP_RETENTION_COUNT` (default `14`) backup files.
- **Off-Box Copy (Recommended VPS Cron)**: Schedule `npm run backup` via cron/systemd timer and replicate `.db.enc` files off-VPS (e.g., private S3-compatible bucket or secondary encrypted storage) keeping keys strictly separate from backup archives.
- **Verified Restore**:
  ```bash
  # Test restore into an isolated temporary file first:
  node scripts/restore-db.mjs data/backups/<file>.db.enc --target /tmp/etebox_verify.db

  # Restore live database (creates automatic pre-restore safety snapshot first):
  npm run restore -- data/backups/<file>.db.enc
  ```

---

## 4. Supply Chain & Build Hygiene
- Production Vite builds disable client source maps (`build.sourcemap: false` in `vite.config.ts`).
- `dist/` contains only bundled client assets and public cinema images—never `.env`, `.db`, `.key`, or server credentials.
- Dependency vulnerability auditing (`bun audit`) and lockfile pinning (`bun.lock`) should be checked before every deployment.

---

## 5. Incident Response & Recovery Playbooks

**Core Rule**: Never automatically delete legitimate customer accounts, purchase histories, balances, or referral records during incident containment. Preserve database evidence first.

### Scenario 1: Compromised Admin Account
1. **Detect**: Review Admin Notifications (`security_alert`), `GET /api/admin/security-logs`, unknown IPs, or unexpected `ADMIN_LOGIN` / `ADMIN_CREDENTIALS_UPDATED` / `ADMIN_2FA_DISABLED` events.
2. **Contain & Revoke**: Rotate `admins` password immediately via Admin Account Settings (which revokes all active admin sessions) or server-side emergency SQL/script if locked out, and call `POST /api/admin/sessions/revoke-others`.
3. **Harden**: Enable TOTP 2FA immediately (`POST /api/admin/2fa/setup` & `/enable`), regenerate recovery codes, and inspect recent `admin_audit_logs` for unauthorized catalog, bot token, balance, or points edits.
4. **Recover & Verify**: Revert unauthorized edits using audit log history or verified encrypted backup (`--target` comparison first), then review `security_logs` and IP blocks.

### Scenario 2: Compromised Customer / User Account (VIP or FREE STORE)
1. **Detect**: Repeated failed logins, suspicious device changes, or customer compromise report.
2. **Contain & Revoke**:
   - For VIP users: call `POST /api/admin/users/:id/revoke-sessions`, reset password (`POST /api/admin/users/:id/reset-password`), or temporarily block (`POST /api/admin/users/:id/block`) without deleting user records.
   - For FREE STORE users: call `POST /api/admin/get-free/rewards/users/:id/revoke-sessions` and set status if needed (`POST /api/admin/get-free/rewards/users/:id/status`).
3. **Preserve & Verify**: Preserve transaction/purchase/referral ledger rows for investigation; unblock/reactivate once verified with the legitimate owner.

### Scenario 3: Exposed Environment Variables or Cryptographic Keys
1. **Detect**: Accidental commit, log leak, or server file exposure alert.
2. **Contain**: Immediately generate new secrets on the VPS for `APP_ENCRYPTION_KEY`, `GET_FREE_TOKEN_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `BACKUP_ENCRYPTION_KEY`, and `DELIVERY_BOT_TOKEN`.
3. **Revoke & Re-encrypt**: Re-save the new Delivery Bot token via Admin Dashboard (`PUT /api/admin/delivery-bot/settings`), update ad provider postback secrets, revoke all sessions (`DELETE FROM sessions` & `free_store_sessions`), and run a fresh encrypted backup (`npm run backup`) with the new key.

### Scenario 4: Unauthorized Payment-Code / Recharge-Code Redemption
1. **Detect**: `REPEATED_RECHARGE_CODE_FAILURE` alert or unexpected `payment_transactions` / `recharge_codes` / `topup_orders` state.
2. **Contain**: Revoke suspect user sessions (`revoke-sessions`) and place account under review/block (`POST /api/admin/users/:id/block`). Disable or revoke compromised unredeemed codes.
3. **Preserve & Recover**: Audit `balance_transactions` and `security_events` to trace source IP and account ID; perform audited balance correction (`POST /api/admin/balance/adjust`) if needed while keeping full transaction ledger intact.

### Scenario 5: Unauthorized Points or Balance Manipulation
1. **Detect**: `UNUSUAL_BALANCE_OR_POINTS_CHANGE`, `BOT_BURST_ABUSE_DETECTED`, or abnormal `free_store_points_transactions` / `balance_transactions`.
2. **Contain**: Freeze involved user account(s), restrict offending devices (`POST /api/admin/get-free/rewards/fraud/devices/:deviceId/restrict`), and revoke user sessions.
3. **Investigate & Recover**: Inspect `free_store_referrals`, `ad_watch_sessions`, and `admin_audit_logs` to determine whether abuse came from referral farming, leaked postback secrets, or admin credential misuse. Rotate `postback_secret` if external S2S tampering is suspected; issue audited point/balance adjustments or reject fraudulent pending referrals without deleting user profiles.

### Scenario 6: Suspected Database Exposure or Tampering
1. **Detect**: `SUSPICIOUS_PATH_PROBE`, `WAF_BLOCKED_REQUEST`, unexplained `PRAGMA` anomalies, or unexpected record changes.
2. **Contain**: Put reverse proxy into maintenance mode / stop app process, take an immediate forensic snapshot copy of `data/etebox.db*` (`chmod 600`), and block attacker IPs at WAF/firewall.
3. **Recover**: Decrypt and verify the latest clean encrypted backup to a staging path (`node scripts/restore-db.mjs <file>.db.enc --target /tmp/verify.db`), diff row counts and recent timestamps, restore cleanly, rotate all keys/passwords, and clear all active sessions.

### Scenario 7: Malicious File Upload Attempt
1. **Detect**: Rejected upload errors, suspicious `storage/samples/` file presence, or WAF alerts.
2. **Contain**: Confirm `validateImageMagicBytes` and `STORAGE_DIR` `resolveSafeStoragePath` containment blocked non-image payloads. Scan `storage/samples/` for any unexpected extensions or unreferenced files; remove only verified orphaned/malicious files outside product sample mappings.
3. **Verify**: Confirm sample image delivery endpoints still serve only inline verified images with `X-Content-Type-Options: nosniff`.

### Scenario 8: Full VPS Compromise
1. **Detect**: Unauthorized SSH logins, unexpected background processes, altered files, or outbound traffic anomalies.
2. **Contain**: Isolate VPS network access at hosting firewall, revoke all API keys, Telegram bot tokens, SSH keys, and admin credentials from a trusted clean workstation.
3. **Recover & Rebuild**: Provision a clean VPS with hardened SSH/UFW/Nginx, deploy a clean verified build (`npm ci`, `bun audit`, `npm run build`), copy encrypted off-box backup + secret key safely, verify integrity via `restore-db.mjs --target`, restore DB, start services, and monitor `security_logs` and notifications closely.
