# Security Summary

Comprehensive pre-VPS security hardening (including Sections 19–30) was applied to the **ETEBOX VIP FOR MOVIES** platform (`React + Vite + Express + SQLite`), preserving all existing customer records, balances, store products, payment links, FREE STORE rewards/points workflows, Telegram delivery bot functionality, and preview embedding compatibility.

| Security / Feature Domain | Implemented Controls & Protections | Status |
| :--- | :--- | :--- |
| **Administrator Authentication & 2FA** | Opt-in RFC 6238 TOTP Two-Factor Authentication with AES-256-GCM encrypted secrets, 8 single-use hashed recovery codes (`POST /api/admin/2fa/setup`, `/enable`, `/disable`, `/login/verify-2fa`), and Admin UI challenge + settings controls. Toggling 2FA or changing admin password revokes prior admin sessions. | Verified |
| **Brute-Force & Anti-Lockout DoS** | Unknown administrator usernames trigger per-IP temporary lockouts without altering real administrator `failed_attempts` or `lockout_until` rows. Password updates require current credentials + 2FA verification (when enabled) and rotate prior sessions. | Verified |
| **Sensitive-Action Re-Authentication** | `verifyAdminReauthOrRespond` enforces a 15-minute re-verification window (`POST /api/admin/verify-reauth`) before modifying Delivery Bot tokens, ad reward settings, manual balance adjustments, or user points adjustments. | Verified |
| **Application WAF & Path Blocking** | `blockSensitivePathsMiddleware` blocks dotfiles (`.env`, `.git`), database/key/backup files, `/server`, `/scripts`, `/bot`, `/storage`, `/etc`, `/proc`, `/root`, and traversal paths (`403`). `wafInspectionMiddleware` rejects SQL injection, XSS, prototype pollution (`__proto__`/`constructor`), null bytes, and JNDI patterns while exempting password/token/URL fields so valid passwords and payment links work cleanly. | Verified |
| **Bot & Automated Abuse Telemetry** | Progressive burst & failure tracking across registration, FREE STORE access codes (`REPEATED_ACCESS_CODE_FAILURE`), VIP recharge codes (`REPEATED_RECHARGE_CODE_FAILURE`), client manipulation (`CLIENT_MANIPULATION`), and unusual balance/points changes (`UNUSUAL_BALANCE_OR_POINTS_CHANGE`). | Verified |
| **Monitoring, Masking & Alerts** | `maskSensitiveLogText` redacts bot tokens, Bearer tokens, signed tokens, long hex strings, and password/secret parameters. Logs auto-prune to 90 days / 5,000 rows. High-severity events trigger deduplicated `security_alert` admin notifications (`notifications` Migration 006). | Verified |
| **Session Revocation Controls** | Password changes revoke prior sessions and rotate cookies; admins can invalidate other admin sessions (`POST /api/admin/sessions/revoke-others`) and force-revoke any VIP (`POST /api/admin/users/:id/revoke-sessions`) or FREE STORE user (`POST /api/admin/get-free/rewards/users/:id/revoke-sessions`). | Verified |
| **Outbound SSRF Protection** | `validateExternalUrlForServerFetch`, `isPrivateOrReservedIp`, and `safeServerFetch` reject loopback, link-local/cloud metadata (`169.254.169.254`), private IPv4/IPv6 ranges, non-HTTP schemes, and manual redirects; all Telegram API calls in `server/telegram.ts` and `bot/telegramClient.ts` use `safeServerFetch`. | Verified |
| **Encrypted Backups & Safe Restore** | `npm run backup` creates AES-256-GCM encrypted `.db.enc` snapshots (`0o600`, random suffix, separate key file outside `backups/`, 14-backup retention) after verifying SQLite `integrity_check` and `foreign_key_check`. `npm run restore` verifies GCM tag, plaintext SHA-256, and SQLite integrity before restoring (`--target` supported for isolated drills). Status visible at `GET /api/admin/backups/status`. | Verified |
| **CSRF, CORS, Headers & Build Hygiene** | Strict Origin/Referer allowlisting (`corsMiddleware`, `csrfProtection`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, iframe-compatible CSP, `Cache-Control: no-store` on private API prefixes, reverse-proxy HTTPS `Strict-Transport-Security`, `build.sourcemap = false`, and clean dependency audit. | Verified |
| **VPS, Nginx, DNS, TLS & Incident Playbooks** | External WAF, Cloudflare/DDoS rules, UFW/SSH firewalling, Nginx reverse-proxy headers, DNS/CAA records, and 8 step-by-step incident response playbooks documented in `SECURITY_HARDENING_AND_INCIDENT_RESPONSE.md` (not executed on host OS in this sandbox). | Documented |

---

## PoC Verification

All checks below were executed against the running local server (`http://localhost:3000`), encrypted SQLite backup/restore CLI scripts, and isolated temporary database harnesses (cleaned up after testing) without altering production catalog or user data in `./data/etebox.db`:

1. **Filesystem Permissions, Encrypted Backup & Isolated Restore (TEST 19 & TEST 20)**
   - Verified `data/` and `data/backups/` permissions (`700`) and `data/etebox.db` + `data/.etebox_backup.key` permissions (`600`), with key stored outside `data/backups/`.
   - Ran `npm run backup`: produced AES-256-GCM encrypted `.db.enc` snapshot (`integrity_check: ok`, `foreign_key_check: []`).
   - Restored `.db.enc` to an isolated temporary target (`--target`) cleanly, confirmed tampered `.db.enc` bytes fail GCM/SHA verification, and verified `GET /api/admin/backups/status` returns `{ ok: true, backupCount >= 1 }` with `encrypted: true`.

2. **Live Server Probes, WAF, Auth Boundaries & Build Hygiene (`http://localhost:3000`, TEST 13 & TEST 14)**
   - Sensitive paths (`/.env`, `/.git/config`, `/data/etebox.db`, `/data/.etebox_backup.key`, `/server/db.ts`, `/scripts/backup-db.mjs`, `/bot/telegramClient.ts`, `/storage/samples/test.jpg`, `/etc/passwd`, `/wp-login.php`, raw `/../../../etc/passwd`) all returned HTTP `403`.
   - Live SQLi (`' UNION SELECT 1,2,3--`), XSS (`<script>alert(1)</script>`), and prototype pollution (`__proto__`) payloads returned HTTP `403`.
   - Valid user registration with complex password symbols (`P@ss<word>&"123!`) succeeded (`201`) without WAF false positives.
   - Behind simulated HTTPS proxy (`X-Forwarded-Proto: https`) in production mode, confirmed `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`.
   - Verified `dist/` build contains zero `.map`, `.db`, `.key`, `.env`, or `.ts/.tsx` files, and `bun audit --json` reported zero vulnerabilities.

3. **Bot Telemetry, Masking, Deduplicated Alerts, Session Revocation & SSRF (TEST 15 – TEST 18)**
   - Triggered repeated invalid VIP recharge code attempts (`>=4`) and FREE STORE entry password attempts (`>=5`), confirming `REPEATED_RECHARGE_CODE_FAILURE`, `REPEATED_ACCESS_CODE_FAILURE`, and tampered registration `CLIENT_MANIPULATION` / `BOT_BURST_ABUSE_DETECTED` events in `security_events`.
   - Verified `maskSensitiveLogText` redacts bot tokens, Bearer tokens, and secrets, and `emitAdminSecurityAlert` deduplicates repeated identical `security_alert` notifications within the dedupe window.
   - Verified VIP password change invalidates prior session cookie while keeping the rotated cookie active, `POST /api/admin/sessions/revoke-others` invalidates other admin sessions, and admin revocation endpoints invalidate active VIP and FREE STORE user sessions (`401`).
   - Verified `safeServerFetch` throws `SsrfBlockedError` against `127.0.0.1`, `169.254.169.254`, `10.0.0.5`, `[::1]`, `file:///etc/passwd`, and untrusted domains.
