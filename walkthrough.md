# Security Summary

Comprehensive pre-VPS security hardening and functional updates were applied to the **ETEBOX VIP FOR MOVIES** platform (`React + Vite + Express + SQLite`), preserving all existing customer records, balances, store products, payment links, Telegram delivery bot workflows, and preview embedding compatibility.

| Security / Feature Domain | Implemented Controls & Protections | Status |
| :--- | :--- | :--- |
| **Administrator Authentication & 2FA** | Opt-in RFC 6238 TOTP Two-Factor Authentication with AES-256-GCM encrypted secrets, 8 single-use hashed recovery codes (`POST /api/admin/2fa/setup`, `/enable`, `/disable`, `/login/verify-2fa`), and Admin UI challenge + settings controls. | Verified |
| **Brute-Force & Anti-Lockout DoS** | Unknown administrator usernames trigger per-IP temporary lockouts (`unknownAdminIpTracker`) without altering real administrator `failed_attempts` or `lockout_until` rows. Password updates require current credentials + 2FA verification (when enabled) and rotate prior admin sessions. | Verified |
| **Sensitive-Action Re-Authentication** | `verifyAdminReauthOrRespond` enforces a 15-minute re-verification window (`POST /api/admin/verify-reauth`) before modifying Delivery Bot tokens, ad reward settings, manual balance adjustments, or user points adjustments. | Verified |
| **CSRF & CORS Hardening** | Strict Origin/Referer allowlisting (`isOriginAllowed` + `corsMiddleware`) denies untrusted origins with HTTP `403`. `csrfProtection` strictly rejects untrusted `Origin` / `Referer` requests even if `X-Requested-With` is forged. | Verified |
| **HTTP Security Headers & Preview Safety** | Sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, restrictive `Permissions-Policy`, `Cache-Control: no-store` on sensitive API prefixes (`/api/admin`, `/api/auth`, `/api/balance`), conditional `Strict-Transport-Security`, and `Content-Security-Policy` without blocking AI Studio iframe embedding. | Verified |
| **Error & IP Handling** | Explicit JSON `404` fallback for `/api/*`, sanitized error responses in `production`, and `app.set('trust proxy', parseTrustProxy())` + `getClientIp(req)` replacing raw header lookups across rate limiters, logins, and postbacks. | Verified |
| **SQLite Storage, Backups & Secret Hygiene** | Enforces `0o700` on `data/` and sample storage, `0o600` on `data/etebox.db*`, adds SQLite `.backup()` / integrity-checked restore scripts (`npm run backup` / `npm run restore`), persistent HMAC key derivation (`derivePurposeSecret`), `.gitignore` env exclusions, and documented VPS env flags (`.env.example`, including `DISABLE_EMBEDDED_DELIVERY_BOT`). | Verified |
| **Audit & Security Telemetry** | Persistent `admin_audit_logs` and `security_events` tables track logins, 2FA toggles, lockouts, bot token changes, GET FREE setting edits, and manual balance/points updates, viewable in Admin Account Settings (`GET /api/admin/security-logs`). | Verified |
| **GET FREE `REQUEST ACCESS CODE`** | Added Admin support link & toggle (`support_contact_url`, `request_access_enabled`) with platform-aware prefilled WhatsApp/Telegram message (`My User ID: [USER_ID]`) and clipboard fallback beside User ID, preserving existing access code `00000` and all reward flows. | Verified |

---

## PoC Verification

All checks below were executed directly against the running server (`http://localhost:3000`), live SQLite hot backup (`npm run backup`), and an isolated temporary database harness (`/tmp/etebox_sec_verify.db`, removed after testing) without modifying production records in `./data/etebox.db`:

1. **Filesystem Permissions & Hot SQLite Backup**
   - Verified `data/` mode `700` and `data/etebox.db` mode `600`.
   - Ran `npm run backup`: produced integrity-checked snapshot (`integrity_check: ok`, `foreign_key_check: []`).

2. **Live HTTP Security Headers, Auth Boundaries, CORS & CSRF (`http://localhost:3000`)**
   - `GET /`: returned `200` with `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, iframe-compatible `Content-Security-Policy`, and no `X-Frame-Options`.
   - `GET /api/admin/me`, `/api/admin/security-logs`, `/api/admin/2fa/status`, `/api/balance/summary`: unauthenticated requests returned `401` with `Cache-Control: no-store`.
   - `GET /api/nonexistent-test-route`: returned `404` JSON `{ "error": "API route not found." }`.
   - `GET /api/auth/public-settings` with `Origin: https://evil.example`: denied with HTTP `403` and no `Access-Control-Allow-Origin` header.
   - `POST /api/admin/login` with `Origin: https://evil.example` and forged `X-Requested-With: XMLHttpRequest`: denied with HTTP `403`.

3. **Isolated End-to-End Security & Feature Suite (`/tmp/etebox_sec_verify.db`)**
   - **Anti-DoS Admin Login**: Three invalid attempts against an unknown admin username locked the attacker IP (`429`) while leaving the valid administrator account `failed_attempts = 0` and `lockout_until = NULL`.
   - **TOTP 2FA Lifecycle**: Configured 2FA via `POST /api/admin/2fa/setup` and `/enable` (issuing 8 recovery codes), verified password step returns `{ requires2fa: true, challengeToken }`, rejected invalid code (`401`), issued admin session on valid RFC 6238 code (`200`), and verified recovery code redemption on `POST /api/admin/2fa/disable`.
   - **Session Re-Authentication Window**: Backdated `sessions.reauth_at` by 20 minutes; `PUT /api/admin/get-free/rewards/ad-settings` returned `403` with `{ reauthRequired: true }`, then succeeded (`200`) immediately after `POST /api/admin/verify-reauth`.
   - **GET FREE `REQUEST ACCESS CODE`**: Saved `support_contact_url` and `request_access_enabled = true` via `PUT /api/admin/get-free/settings`, verified `POST /api/get-free/verify-access` with code `00000` returned `ok: true` with `request_access_enabled: 1`, and confirmed `GET /api/get-free/rewards/overview` returned `requestAccessSupport.enabled = true`.
   - **Audit & Security Logs**: `GET /api/admin/security-logs` returned recorded `auditLogs` and `securityEvents` entries across the test sequence.
