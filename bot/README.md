# ETEBOX VIP FOR MOVIES — Independent Telegram Delivery Bot

This folder contains the standalone, bot-independent Telegram Delivery Bot for **ETEBOX VIP FOR MOVIES**.

It shares the existing SQLite database (`./data/etebox.db`) with the website backend, requires **no extra npm packages** and **no Docker**, and supports seamless bot switching without editing any existing products.

---

## 1. Prerequisites

1. Create a Telegram bot via [@BotFather](https://t.me/BotFather) and copy its **Bot Username** and **Bot API Token**.
2. Create or use your private Telegram **Storage Channel** where movie/product files are stored.
3. Add your active Delivery Bot as an **Administrator** in that storage channel (with permission to read/copy messages).
4. Find your numeric Telegram Admin User ID (for example via `@userinfobot`).

---

## 2. Configuration

### Recommended: Admin Dashboard (Centralized & Encrypted)

1. Log in to the ETEBOX Admin Dashboard.
2. Open **DELIVERY BOT SETTINGS** from the sidebar.
3. Enter:
   - **Active Delivery Bot Username** (e.g. `MyDeliveryBot`)
   - **Active Delivery Bot API Token** (encrypted at rest using AES-256-GCM; never exposed back to the browser)
   - **Authorized Admin Telegram IDs** (comma-separated numeric IDs, e.g. `123456789`)
   - **Storage Channel ID** (optional, e.g. `-1004321225173`)
4. Click **TEST CONNECTION** to verify Bot API + storage channel access.
5. Click **SAVE SETTINGS**.

### Optional Environment Variable Fallback

If desired, you may also set these variables in `.env` (see `.env.example`):

- `APP_ENCRYPTION_KEY` — Optional persistent 32-byte key for encrypting stored bot tokens and product codes (if omitted, a local key is automatically generated and saved in `data/.etebox_secret.key`).
- `DELIVERY_BOT_TOKEN` — Fallback bot token if not yet saved in Admin Dashboard.
- `DELIVERY_BOT_USERNAME` — Fallback bot username.
- `DELIVERY_BOT_ADMIN_IDS` — Comma-separated authorized admin Telegram IDs.
- `DELIVERY_CHANNEL_ID` — Optional default storage channel ID.
- `DATABASE_PATH` — Path to the shared SQLite database (defaults to `./data/etebox.db`).

---

## 3. Running the Delivery Bot

Run the bot as its own independent process alongside the website:

```bash
npm run bot
```

The bot automatically:
- Reads the active encrypted configuration from `./data/etebox.db`.
- Registers bot commands (`/start`, `/help`, `/addlink`, `/status`, `/admin`).
- Persists its polling offset so restarts never replay old deliveries.
- **Hot-reloads** automatically if you switch to a new bot in Admin Dashboard > **DELIVERY BOT SETTINGS**.

---

## 4. Registering Products with Bot-Independent References

1. Upload your movie/file to your private Telegram Storage Channel.
2. Copy the channel message link (e.g. `https://t.me/c/4321225173/72`).
3. Send the following command to your Delivery Bot from an authorized admin Telegram account:

   ```text
   /addlink https://t.me/c/4321225173/72
   ```

4. The bot verifies access to the channel and replies with a **Permanent Reference** (e.g. `LTEwMDQzMjEyMjUxNzM6NzI`).
5. Paste either:
   - **Format 1 (Recommended):** `LTEwMDQzMjEyMjUxNzM6NzI`
   - **Format 2 (Legacy Compatible):** `https://t.me/YourBot?start=LTEwMDQzMjEyMjUxNzM6NzI` or `https://t.me/YourBot/LTEwMDQzMjEyMjUxNzM6NzI`

   directly into the existing **Download Link** field of your product in the Admin Dashboard.

When a customer verifies their product access code on the website, ETEBOX dynamically generates `https://t.me/<ActiveBotUsername>?start=<ref>` and the bot delivers the original channel message via `copyMessage`.

---

## 5. Switching to a New Bot (If a Bot Is Suspended or Replaced)

1. Create a new bot via `@BotFather` and add it as an **Administrator** to the same storage channel.
2. Open Admin Dashboard > **DELIVERY BOT SETTINGS**.
3. Enter the new bot username and API token.
4. Click **TEST CONNECTION** to confirm the new bot and channel are reachable.
5. Click **SAVE SETTINGS**.

What happens automatically:
- The previous bot configuration is saved as an encrypted backup (one-click **Restore Previous** rollback is available).
- Every product using Format 1 or Format 2 delivery references immediately resolves to the new active bot — **zero product edits required**.
- The running `npm run bot` process detects the new configuration and switches over automatically.

---

## 6. Available Bot Commands

| Command | Access | Description |
| --- | --- | --- |
| `/start` | Everyone | Welcome message and delivery instructions |
| `/start <ref_code>` | Everyone | Validates reference and delivers the stored channel message |
| `/help` | Everyone | Displays available commands |
| `/addlink <channel_link>` | Admin Only | Verifies channel access and saves a permanent bot-independent reference |
| `/status` | Admin Only | Reports Telegram API connectivity, DB status, and delivery totals |
| `/admin` | Admin Only | Displays admin summary and subcommands |
| `/admin list` | Admin Only | Lists the 10 most recent delivery references |
| `/admin revoke <ref_code>` | Admin Only | Immediately disables delivery for a reference |
| `/admin enable <ref_code>` | Admin Only | Re-enables a revoked reference |
