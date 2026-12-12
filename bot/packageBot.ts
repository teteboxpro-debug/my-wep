import {
  attemptBotAdminRegistrationOrAuth,
  createBotPackageOrder,
  expireStaleBotReservations,
  getAvailablePaymentMethodsForPackage,
  getBotAdminInventoryBreakdown,
  getBotAdminSalesStatistics,
  getBotOrderDetailAdmin,
  getBotOrderForTelegramUser,
  getBotPurchaseSettingsInternal,
  handleStarsSuccessfulPayment,
  isAuthorizedBotAdmin,
  listBotAdminSecurityEvents,
  listBotCatalogPackages,
  listBotOrdersForTelegramUser,
  listBotPackageOrdersAdmin,
  logBotAdminSecurityEvent,
  resolveBotOrderManualAdmin,
  toggleBotFlagByAuthorizedBotAdmin,
  verifyBotCryptoOrderPayment,
  verifyStarsPreCheckoutQuery,
  BotPurchaseError,
  type BotOrderCategory,
  type BotPackageOrderRow,
  type BotPaymentMethod,
} from '../server/botPurchaseDb.ts';
import { getCryptoPaymentSettingsPublic } from '../server/cryptoPaymentsDb.ts';
import {
  getFreeStoreAppVerificationRequired,
  getPackageCodeSettings,
  issueFreeStoreRegistrationCodeForTelegramUser,
} from '../server/packageCodesDb.ts';
import type { InlineKeyboardButton, TelegramApiClient, TelegramUpdate } from './telegramClient.ts';

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function createPackageBotRateLimiter() {
  const buckets = new Map<string, number[]>();
  return (telegramUserId: number): boolean => {
    const key = String(telegramUserId);
    const now = Date.now();
    const list = (buckets.get(key) || []).filter((ts) => now - ts < 30_000);
    if (list.length >= 25) {
      buckets.set(key, list);
      return false;
    }
    list.push(now);
    buckets.set(key, list);
    if (buckets.size > 4000) {
      for (const [k, v] of buckets.entries()) {
        if (v.length === 0 || now - v[v.length - 1] > 120_000) {
          buckets.delete(k);
        }
      }
    }
    return true;
  };
}

function getMainMenuKeyboard(cfg: ReturnType<typeof getBotPurchaseSettingsInternal>['publicConfig']) {
  const rows: InlineKeyboardButton[][] = [];

  const catRow1: InlineKeyboardButton[] = [];
  if (cfg.stars_packages_enabled) {
    catRow1.push({ text: '⭐ STARS PACKAGES', callback_data: 'bp:cat:STARS' });
  }
  if (cfg.usdt_packages_enabled) {
    catRow1.push({ text: '💵 USDT PACKAGES', callback_data: 'bp:cat:USDT' });
  }
  if (catRow1.length > 0) rows.push(catRow1);

  const catRow2: InlineKeyboardButton[] = [];
  if (cfg.gram_packages_enabled) {
    catRow2.push({ text: '💎 GRAM PACKAGES', callback_data: 'bp:cat:GRAM' });
  }
  if (cfg.vip_access_enabled) {
    catRow2.push({ text: '👑 VIP ACCESS', callback_data: 'bp:cat:VIP_ACCESS' });
  }
  if (catRow2.length > 0) rows.push(catRow2);

  const actionRow: InlineKeyboardButton[] = [{ text: '📦 MY ORDERS', callback_data: 'bp:orders' }];
  if (cfg.support_url) {
    actionRow.push({ text: '🆘 SUPPORT', url: cfg.support_url });
  }
  rows.push(actionRow);

  if (getFreeStoreAppVerificationRequired()) {
    rows.push([{ text: '🎟 FREE STORE REGISTRATION CODE', callback_data: 'bp:freecode' }]);
  }

  return { inline_keyboard: rows };
}

function getPaymentMethodLabel(method: BotPaymentMethod): string {
  switch (method) {
    case 'TELEGRAM_STARS':
      return '⭐ Pay with Telegram Stars';
    case 'USDT_TRC20':
      return '💵 Pay with USDT (TRC20)';
    case 'GRAM_TON':
      return '💎 Pay with GRAM (TON)';
  }
}

function formatExpiryRemaining(expiresAtIso: string): string {
  const ms = Date.parse(expiresAtIso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return 'Expired';
  const mins = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export async function deliverOrderCodeToTelegramUser(
  client: TelegramApiClient,
  order: BotPackageOrderRow
): Promise<boolean> {
  if (!order.telegram_chat_id || !order.reserved_code_snapshot) return false;
  const text = [
    `✅ <b>PAYMENT CONFIRMED & CODE DELIVERED</b>`,
    ``,
    `🆔 <b>Order:</b> <code>${escapeHtml(order.order_uid)}</code>`,
    `📦 <b>Package:</b> ${escapeHtml(order.package_label_snapshot)}`,
    `💳 <b>Payment:</b> ${escapeHtml(order.payment_method)} (${escapeHtml(order.expected_amount_display)})`,
    ``,
    `🔑 <b>Your Package Code:</b>`,
    `<code>${escapeHtml(order.reserved_code_snapshot)}</code>`,
    ``,
    order.section === 'VIP_ACCESS'
      ? `Use this access code on the ETEBOX VIP registration page.`
      : `Redeem this code inside ANY logged-in ETEBOX VIP website account on the Balance Recharge page.`,
  ].join('\n');

  const res = await client.sendMessage(order.telegram_chat_id, text, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '📋 COPY CODE', copy_text: { text: order.reserved_code_snapshot } }],
        [{ text: '📦 MY ORDERS', callback_data: 'bp:orders' }, { text: '🏠 MAIN MENU', callback_data: 'bp:menu' }],
      ],
    },
  });
  return Boolean(res.ok);
}

async function sendFreeStoreRegistrationCodeReply(
  client: TelegramApiClient,
  chatId: string | number,
  telegramUserId: number
): Promise<void> {
  if (!getFreeStoreAppVerificationRequired()) {
    await client.sendMessage(
      chatId,
      [
        `ℹ️ <b>FREE STORE REGISTRATION</b>`,
        ``,
        `Free Store registration verification is currently <b>OFF</b>. You can create a Free Store account directly on the website without a registration code.`,
      ].join('\n'),
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🏠 MAIN MENU', callback_data: 'bp:menu' }]],
        },
      }
    );
    return;
  }

  const res = issueFreeStoreRegistrationCodeForTelegramUser(String(telegramUserId));
  if (!res.ok) {
    await client.sendMessage(
      chatId,
      `⚠️ ${escapeHtml(res.message)}`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🏠 MAIN MENU', callback_data: 'bp:menu' }]],
        },
      }
    );
    return;
  }

  const lines = res.alreadyIssued
    ? [
        `🎟 <b>YOUR FREE STORE REGISTRATION CODE</b>`,
        ``,
        `🔑 <code>${escapeHtml(res.code)}</code>`,
        `📌 <b>Status:</b> ${escapeHtml(res.status)}`,
        ``,
        res.status === 'REDEEMED'
          ? `This code was already used to create a Free Store account. Each Telegram account is strictly limited to one registration code.`
          : `This single-use code was previously issued to your Telegram account. Paste it in the Free Store registration form (Telegram ID is not required).`,
      ]
    : [
        `🎟 <b>YOUR FREE STORE REGISTRATION CODE</b>`,
        ``,
        `🔑 <code>${escapeHtml(res.code)}</code>`,
        ``,
        `Paste this single-use code into the <b>Create Free Account</b> form on the website.`,
        `<i>Note: Each Telegram account can receive only one Free Store registration code.</i>`,
      ];

  await client.sendMessage(chatId, lines.join('\n'), {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '📋 COPY REGISTRATION CODE', copy_text: { text: res.code } }],
        [{ text: '🏠 MAIN MENU', callback_data: 'bp:menu' }],
      ],
    },
  });
}

async function sendMainMenu(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  if (!cfg.bot_enabled) {
    await client.sendMessage(
      chatId,
      '⏸ The Telegram package store is temporarily paused. Please check back later.'
    );
    return;
  }

  const text = [
    `👑 <b>ETEBOX VIP STORE — PACKAGE BOT</b>`,
    ``,
    `Select a package category below to browse live inventory, reserve your code for 15 minutes, and receive automatic instant delivery upon verified payment.`,
  ].join('\n');

  const markup = getMainMenuKeyboard(cfg);
  if (editMessageId) {
    const edited = await client.editMessageText(chatId, editMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: markup,
    });
    if (edited.ok) return;
  }
  await client.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: markup });
}

async function sendCategoryPackages(
  client: TelegramApiClient,
  chatId: string | number,
  category: BotOrderCategory,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  const isCatEnabled =
    (category === 'STARS' && cfg.stars_packages_enabled) ||
    (category === 'USDT' && cfg.usdt_packages_enabled) ||
    (category === 'GRAM' && cfg.gram_packages_enabled) ||
    (category === 'VIP_ACCESS' && cfg.vip_access_enabled);

  if (!cfg.bot_enabled || !isCatEnabled) {
    await sendMainMenu(client, chatId, editMessageId);
    return;
  }

  const items = listBotCatalogPackages(category);
  const titleMap: Record<BotOrderCategory, string> = {
    STARS: '⭐ STARS PACKAGES',
    USDT: '💵 USDT PACKAGES',
    GRAM: '💎 GRAM PACKAGES',
    VIP_ACCESS: '👑 VIP ACCESS PACKAGES',
  };

  const rows: InlineKeyboardButton[][] = items.map((item) => {
    const stockTag = item.availableCount > 0 ? `(${item.availableCount} left)` : '(Out of stock)';
    const priceTag =
      category === 'STARS'
        ? `${item.starsAmount}⭐`
        : category === 'VIP_ACCESS' && item.packageRefKey === 'VIP_200_STARS'
        ? `${item.starsAmount}⭐`
        : `$${item.usdAmount.toFixed(2)}`;
    return [
      {
        text: `${item.name} — ${priceTag} ${stockTag}`,
        callback_data: `bp:pkg:${category}:${item.packageRefKey}`,
      },
    ];
  });
  rows.push([{ text: '⬅️ BACK TO MENU', callback_data: 'bp:menu' }]);

  const text =
    items.length > 0
      ? `<b>${titleMap[category]}</b>\n\nChoose a package below:`
      : `<b>${titleMap[category]}</b>\n\nNo active packages found in this category.`;

  if (editMessageId) {
    const edited = await client.editMessageText(chatId, editMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
    if (edited.ok) return;
  }
  await client.sendMessage(chatId, text, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  });
}

async function sendPackageCheckoutMethods(
  client: TelegramApiClient,
  chatId: string | number,
  category: BotOrderCategory,
  packageRefKey: string,
  editMessageId?: number
) {
  const catalog = listBotCatalogPackages(category);
  const pkg = catalog.find((p) => p.packageRefKey === packageRefKey);
  if (!pkg) {
    await sendCategoryPackages(client, chatId, category, editMessageId);
    return;
  }

  const methods = getAvailablePaymentMethodsForPackage(category, packageRefKey);
  const rows: InlineKeyboardButton[][] = [];

  if (pkg.availableCount > 0) {
    for (const m of methods) {
      rows.push([
        {
          text: getPaymentMethodLabel(m),
          callback_data: `bp:pay:${category}:${packageRefKey}:${m}`,
        },
      ]);
    }
  }
  rows.push([
    { text: '⬅️ BACK', callback_data: `bp:cat:${category}` },
    { text: '🏠 MENU', callback_data: 'bp:menu' },
  ]);

  const lines = [
    `📦 <b>${escapeHtml(pkg.name)}</b>`,
    `${escapeHtml(pkg.subtitle)}`,
    `📊 <b>Available Stock:</b> ${pkg.availableCount > 0 ? `${pkg.availableCount} code(s)` : 'Out of stock'}`,
    ``,
    pkg.availableCount <= 0
      ? `❌ This package is currently out of stock.`
      : methods.length === 0
      ? `⚠️ No payment methods are currently enabled for this package.`
      : `Select a payment method below to reserve a code for 15 minutes:`,
  ];

  const text = lines.join('\n');
  if (editMessageId) {
    const edited = await client.editMessageText(chatId, editMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
    if (edited.ok) return;
  }
  await client.sendMessage(chatId, text, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  });
}

async function sendUserOrdersList(
  client: TelegramApiClient,
  chatId: string | number,
  telegramUserId: number,
  editMessageId?: number
) {
  const orders = listBotOrdersForTelegramUser(telegramUserId, 10);
  const rows: InlineKeyboardButton[][] = orders.map((ord) => [
    {
      text: `${ord.order_uid} · ${ord.package_label_snapshot.slice(0, 22)} [${ord.payment_status}]`,
      callback_data: `bp:ord:${ord.order_uid}`,
    },
  ]);
  rows.push([{ text: '🏠 MAIN MENU', callback_data: 'bp:menu' }]);

  const text =
    orders.length === 0
      ? `📦 <b>MY ORDERS</b>\n\nYou have not placed any orders yet.`
      : `📦 <b>MY ORDERS</b>\n\nShowing your latest ${orders.length} order(s). Tap an order to view details or check payment status:`;

  if (editMessageId) {
    const edited = await client.editMessageText(chatId, editMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
    if (edited.ok) return;
  }
  await client.sendMessage(chatId, text, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  });
}

async function sendSingleOrderView(
  client: TelegramApiClient,
  chatId: string | number,
  telegramUserId: number,
  orderUid: string,
  editMessageId?: number
) {
  const ord = getBotOrderForTelegramUser(orderUid, telegramUserId);
  if (!ord) {
    await client.sendMessage(chatId, '❌ Order not found for your Telegram account.');
    return;
  }

  const lines = [
    `🧾 <b>ORDER DETAILS — ${escapeHtml(ord.order_uid)}</b>`,
    ``,
    `📦 <b>Package:</b> ${escapeHtml(ord.package_label_snapshot)}`,
    `💳 <b>Method:</b> ${escapeHtml(ord.payment_method)}`,
    `💰 <b>Amount:</b> <code>${escapeHtml(ord.expected_amount_display)}</code>`,
    `📌 <b>Payment Status:</b> <b>${escapeHtml(ord.payment_status)}</b>`,
    `🚚 <b>Delivery Status:</b> <b>${escapeHtml(ord.delivery_status)}</b>`,
  ];

  const rows: InlineKeyboardButton[][] = [];

  if (ord.delivery_status === 'DELIVERED' && ord.reserved_code_snapshot) {
    lines.push(``);
    lines.push(`🔑 <b>Delivered Code:</b>`);
    lines.push(`<code>${escapeHtml(ord.reserved_code_snapshot)}</code>`);
    rows.push([{ text: '📋 COPY CODE', copy_text: { text: ord.reserved_code_snapshot } }]);
  } else if (ord.payment_status === 'PENDING' || ord.payment_status === 'UNDERPAID') {
    lines.push(`⏳ <b>Time Left:</b> ${escapeHtml(formatExpiryRemaining(ord.expires_at))}`);
    if (ord.payment_method !== 'TELEGRAM_STARS') {
      lines.push(``);
      lines.push(`🏦 <b>Wallet:</b> <code>${escapeHtml(ord.receiving_wallet_address)}</code>`);
      if (ord.payment_method === 'GRAM_TON') {
        lines.push(`🏷 <b>Memo (Required):</b> <code>${escapeHtml(ord.payment_memo)}</code>`);
      }
      lines.push(`Use <code>/tx ${escapeHtml(ord.order_uid)} YOUR_TX_HASH</code> or tap Verify below.`);
      rows.push([{ text: '✅ I HAVE PAID — VERIFY', callback_data: `bp:chk:${ord.order_uid}` }]);
    }
  } else if (ord.verification_note) {
    lines.push(``);
    lines.push(`ℹ️ ${escapeHtml(ord.verification_note)}`);
  }

  rows.push([
    { text: '📦 MY ORDERS', callback_data: 'bp:orders' },
    { text: '🏠 MAIN MENU', callback_data: 'bp:menu' },
  ]);

  const text = lines.join('\n');
  if (editMessageId) {
    const edited = await client.editMessageText(chatId, editMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
    if (edited.ok) return;
  }
  await client.sendMessage(chatId, text, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  });
}

// ============================================================
// BOT ADMINISTRATOR MENU & SCREENS (STRICT USER ID AUTH)
// ============================================================

async function sendAdminView(
  client: TelegramApiClient,
  chatId: string | number,
  text: string,
  rows: InlineKeyboardButton[][],
  editMessageId?: number
) {
  if (editMessageId) {
    const edited = await client.editMessageText(chatId, editMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
    if (edited.ok) return;
  }
  await client.sendMessage(chatId, text, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  });
}

async function sendBotAdminMenu(
  client: TelegramApiClient,
  chatId: string | number,
  telegramUserId: number,
  editMessageId?: number
) {
  if (!isAuthorizedBotAdmin(telegramUserId)) return;
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();

  const text = [
    `🛡 <b>BOT ADMINISTRATION MENU</b>`,
    ``,
    `👤 <b>Primary Admin ID:</b> <code>${escapeHtml(cfg.primary_admin_telegram_id)}</code>`,
    `🤖 <b>Bot Status:</b> ${cfg.bot_enabled ? '🟢 ENABLED' : '⏸ PAUSED'} (${cfg.webhook_enabled ? 'WEBHOOK' : 'POLLING'})`,
    ``,
    `Select an administration section below:`,
  ].join('\n');

  const rows: InlineKeyboardButton[][] = [
    [{ text: 'PACKAGE MANAGEMENT', callback_data: 'ba:pkgs' }],
    [{ text: 'PACKAGE CODE INVENTORY', callback_data: 'ba:inv' }],
    [{ text: 'SALES AND ORDERS', callback_data: 'ba:ord:ALL' }],
    [{ text: 'TELEGRAM STARS SETTINGS', callback_data: 'ba:stars' }],
    [{ text: 'CRYPTO PAYMENT SETTINGS', callback_data: 'ba:crypto' }],
    [{ text: 'BOT CONFIGURATION', callback_data: 'ba:cfg' }],
    [{ text: 'SALES STATISTICS', callback_data: 'ba:stats' }],
    [{ text: 'ADMIN SECURITY SETTINGS', callback_data: 'ba:sec' }],
    [{ text: '⬅️ STORE MENU', callback_data: 'bp:menu' }],
  ];

  await sendAdminView(client, chatId, text, rows, editMessageId);
}

async function sendBotAdminPackageManagement(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  const starsList = listBotCatalogPackages('STARS');
  const usdtList = listBotCatalogPackages('USDT');
  const vipList = listBotCatalogPackages('VIP_ACCESS');

  const lines = [
    `📦 <b>PACKAGE MANAGEMENT</b>`,
    ``,
    `<b>Category Visibility in Bot:</b>`,
    `• STARS PACKAGES: ${cfg.stars_packages_enabled ? '🟢 ON' : '🔴 OFF'}`,
    `• USDT PACKAGES: ${cfg.usdt_packages_enabled ? '🟢 ON' : '🔴 OFF'}`,
    `• GRAM PACKAGES: ${cfg.gram_packages_enabled ? '🟢 ON' : '🔴 OFF'}`,
    `• VIP ACCESS: ${cfg.vip_access_enabled ? '🟢 ON' : '🔴 OFF'}`,
    ``,
    `<b>Active Catalog (${starsList.length} Stars, ${usdtList.length} USDT/GRAM, ${vipList.length} VIP):</b>`,
    ...starsList.slice(0, 5).map((p) => `• ${escapeHtml(p.name)} — ${p.starsAmount}⭐ (${p.availableCount} avail)`),
    ...usdtList.slice(0, 5).map((p) => `• ${escapeHtml(p.name)} — $${p.usdAmount.toFixed(2)} (${p.availableCount} avail)`),
    ...vipList.map((p) => `• ${escapeHtml(p.name)} (${p.availableCount} avail)`),
  ];

  const rows: InlineKeyboardButton[][] = [
    [
      {
        text: `STARS PACKAGES: ${cfg.stars_packages_enabled ? 'ON' : 'OFF'}`,
        callback_data: 'ba:tcat:STARS:pkgs',
      },
      {
        text: `USDT PACKAGES: ${cfg.usdt_packages_enabled ? 'ON' : 'OFF'}`,
        callback_data: 'ba:tcat:USDT:pkgs',
      },
    ],
    [
      {
        text: `GRAM PACKAGES: ${cfg.gram_packages_enabled ? 'ON' : 'OFF'}`,
        callback_data: 'ba:tcat:GRAM:pkgs',
      },
      {
        text: `VIP ACCESS: ${cfg.vip_access_enabled ? 'ON' : 'OFF'}`,
        callback_data: 'ba:tcat:VIP_ACCESS:pkgs',
      },
    ],
    [{ text: '🔑 PACKAGE CODE INVENTORY', callback_data: 'ba:inv' }],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminInventory(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { sectionRows, packageRows } = getBotAdminInventoryBreakdown();
  const lines = [
    `🔑 <b>PACKAGE CODE INVENTORY</b>`,
    ``,
    `<b>Section Totals (Shared Website + Bot Pool):</b>`,
  ];

  if (sectionRows.length === 0) {
    lines.push('No package codes found in inventory.');
  } else {
    for (const s of sectionRows) {
      lines.push(
        `• <b>${escapeHtml(s.section)}:</b> Avail <b>${s.available_cnt}</b> | Res <b>${s.reserved_cnt}</b> | Deliv <b>${
          s.delivered_cnt + s.redeemed_cnt
        }</b> | Dis <b>${s.disabled_cnt}</b>`
      );
    }
  }

  if (packageRows.length > 0) {
    lines.push(``);
    lines.push(`<b>By Package:</b>`);
    for (const p of packageRows.slice(0, 15)) {
      lines.push(
        `• [${escapeHtml(p.section)}] ${escapeHtml(p.label || p.package_ref_key)}: <b>${p.available_cnt}</b> avail (${p.reserved_cnt} res, ${p.delivered_cnt} sold)`
      );
    }
  }

  const rows: InlineKeyboardButton[][] = [
    [{ text: '🔄 REFRESH INVENTORY', callback_data: 'ba:inv' }],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminOrders(
  client: TelegramApiClient,
  chatId: string | number,
  filter: string,
  editMessageId?: number
) {
  const normalizedFilter =
    filter === 'PENDING' || filter === 'CONFIRMED' || filter === 'MANUAL_REVIEW' ? filter : 'ALL';
  const orders = listBotPackageOrdersAdmin({
    status: normalizedFilter === 'ALL' ? undefined : normalizedFilter,
    limit: 8,
  });

  const lines = [
    `🧾 <b>SALES AND ORDERS</b> (Filter: ${escapeHtml(normalizedFilter)})`,
    ``,
    orders.length === 0
      ? `No matching bot orders found.`
      : `Select an order below to inspect, re-verify, deliver, or release stock:`,
  ];

  const rows: InlineKeyboardButton[][] = orders.map((ord) => [
    {
      text: `${ord.order_uid} · ${ord.payment_status} · ${ord.expected_amount_display}`,
      callback_data: `ba:ordv:${ord.order_uid}`,
    },
  ]);

  rows.push([
    { text: 'All', callback_data: 'ba:ord:ALL' },
    { text: 'Pending', callback_data: 'ba:ord:PENDING' },
    { text: 'Review', callback_data: 'ba:ord:MANUAL_REVIEW' },
    { text: 'Confirmed', callback_data: 'ba:ord:CONFIRMED' },
  ]);
  rows.push([{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }]);

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminOrderDetail(
  client: TelegramApiClient,
  chatId: string | number,
  orderUid: string,
  editMessageId?: number
) {
  const detail = getBotOrderDetailAdmin(orderUid);
  if (!detail) {
    await sendAdminView(
      client,
      chatId,
      `❌ Order <code>${escapeHtml(orderUid)}</code> not found.`,
      [[{ text: '⬅️ SALES AND ORDERS', callback_data: 'ba:ord:ALL' }]],
      editMessageId
    );
    return;
  }

  const { order } = detail;
  const lines = [
    `🧾 <b>ADMIN ORDER INSPECT — ${escapeHtml(order.order_uid)}</b>`,
    ``,
    `👤 <b>Buyer TG ID:</b> <code>${escapeHtml(order.telegram_user_id)}</code>${
      order.telegram_username ? ` (@${escapeHtml(order.telegram_username)})` : ''
    }`,
    `📦 <b>Package:</b> ${escapeHtml(order.package_label_snapshot)} (${escapeHtml(order.category)})`,
    `💳 <b>Method:</b> ${escapeHtml(order.payment_method)}`,
    `💰 <b>Expected:</b> <code>${escapeHtml(order.expected_amount_display)}</code> ${escapeHtml(order.currency)}`,
    `💵 <b>Received:</b> <code>${escapeHtml(order.received_amount_display || '—')}</code>`,
    `📌 <b>Payment:</b> <b>${escapeHtml(order.payment_status)}</b> | <b>Delivery:</b> <b>${escapeHtml(
      order.delivery_status
    )}</b>`,
    `🔒 <b>Reservation:</b> ${escapeHtml(order.reservation_status)}`,
    `🏷 <b>Proof:</b> <code>${escapeHtml(
      order.verified_tx_hash || order.telegram_payment_charge_id || 'None'
    )}</code>`,
    ...(order.verification_note ? [`ℹ️ <b>Note:</b> ${escapeHtml(order.verification_note)}`] : []),
  ];

  const rows: InlineKeyboardButton[][] = [];
  if (order.delivery_status === 'DELIVERED') {
    rows.push([{ text: '📨 RE-SEND CODE TO BUYER', callback_data: `ba:resend:${order.order_uid}` }]);
  } else {
    if (order.payment_method !== 'TELEGRAM_STARS') {
      rows.push([{ text: '🔄 RE-VERIFY ON-CHAIN', callback_data: `ba:reverify:${order.order_uid}` }]);
    }
    if (order.verified_tx_hash || order.telegram_payment_charge_id) {
      rows.push([{ text: '✅ DELIVER CODE (VERIFIED)', callback_data: `ba:resdel:${order.order_uid}` }]);
    }
    rows.push([{ text: '❌ MARK FAILED & RELEASE STOCK', callback_data: `ba:resfail:${order.order_uid}` }]);
  }
  rows.push([
    { text: '⬅️ ORDERS', callback_data: 'ba:ord:ALL' },
    { text: '🏠 ADMIN MENU', callback_data: 'ba:menu' },
  ]);

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminStarsSettings(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  const pkgSettings = getPackageCodeSettings();

  const lines = [
    `⭐ <b>TELEGRAM STARS SETTINGS</b>`,
    ``,
    `• <b>Stars Checkout (XTR):</b> ${cfg.telegram_stars_payment_enabled ? '🟢 ENABLED' : '🔴 DISABLED'}`,
    `• <b>Stars Packages Category:</b> ${cfg.stars_packages_enabled ? '🟢 VISIBLE' : '🔴 HIDDEN'}`,
    `• <b>Website Conversion Formula:</b> ${pkgSettings.stars_unit_amount} Stars = $${pkgSettings.usd_per_stars_unit.toFixed(
      2
    )} USD`,
    `• <b>VIP Access Stars Price:</b> ${pkgSettings.vip_stars_price} Stars`,
    `• <b>Rounding Mode:</b> ${escapeHtml(pkgSettings.usdt_rounding_mode)}`,
  ];

  const rows: InlineKeyboardButton[][] = [
    [
      {
        text: `Stars Payment: ${cfg.telegram_stars_payment_enabled ? 'ON (Tap to Disable)' : 'OFF (Tap to Enable)'}`,
        callback_data: 'ba:tpay:TELEGRAM_STARS:stars',
      },
    ],
    [
      {
        text: `Stars Category: ${cfg.stars_packages_enabled ? 'VISIBLE' : 'HIDDEN'}`,
        callback_data: 'ba:tcat:STARS:stars',
      },
    ],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminCryptoSettings(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  const cryptoCfg = getCryptoPaymentSettingsPublic();

  const lines = [
    `💎 <b>CRYPTO PAYMENT SETTINGS</b>`,
    ``,
    `<b>USDT (TRON TRC20):</b>`,
    `• Bot Toggle: ${cfg.usdt_payment_enabled ? '🟢 ON' : '🔴 OFF'} | Website Ready: ${
      cryptoCfg.usdt_enabled ? '🟢 YES' : '🔴 NO'
    }`,
    `• Wallet: <code>${escapeHtml(cryptoCfg.usdt_wallet_address || 'Not Configured')}</code>`,
    `• Required Confirmations: ${cryptoCfg.usdt_required_confirmations}`,
    ``,
    `<b>GRAM (TON Jetton):</b>`,
    `• Bot Toggle: ${cfg.gram_payment_enabled ? '🟢 ON' : '🔴 OFF'} | Website Ready: ${
      cryptoCfg.gram_enabled && cryptoCfg.gram_contract_verified ? '🟢 VERIFIED' : '🔴 NOT READY'
    }`,
    `• Wallet: <code>${escapeHtml(cryptoCfg.gram_wallet_address || 'Not Configured')}</code>`,
    `• Jetton: ${escapeHtml(cryptoCfg.gram_verified_symbol || 'GRAM')} (${
      cryptoCfg.gram_verified_decimals ?? '?'
    } decimals)`,
    ``,
    `<i>Wallet addresses and API keys are managed in the Website Admin Dashboard.</i>`,
  ];

  const rows: InlineKeyboardButton[][] = [
    [
      {
        text: `Bot USDT (TRC20): ${cfg.usdt_payment_enabled ? 'ON' : 'OFF'}`,
        callback_data: 'ba:tpay:USDT_TRC20:crypto',
      },
      {
        text: `Bot GRAM (TON): ${cfg.gram_payment_enabled ? 'ON' : 'OFF'}`,
        callback_data: 'ba:tpay:GRAM_TON:crypto',
      },
    ],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminConfiguration(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  const lines = [
    `⚙️ <b>BOT CONFIGURATION</b>`,
    ``,
    `• <b>Store Status:</b> ${cfg.bot_enabled ? '🟢 ENABLED' : '⏸ PAUSED'}`,
    `• <b>Connection Status:</b> ${escapeHtml(cfg.connection_status)}`,
    `• <b>Bot Identity:</b> ${cfg.bot_username ? `@${escapeHtml(cfg.bot_username)}` : 'Unknown'} (ID: ${escapeHtml(
      cfg.bot_id || '—'
    )})`,
    `• <b>Transport Mode:</b> ${cfg.webhook_enabled ? 'WEBHOOK' : 'POLLING'}`,
    ...(cfg.webhook_enabled && cfg.webhook_url
      ? [`• <b>Webhook URL:</b> <code>${escapeHtml(cfg.webhook_url)}</code>`]
      : []),
    `• <b>Support Link:</b> ${cfg.support_url ? escapeHtml(cfg.support_url) : 'Not set'}`,
  ];

  const rows: InlineKeyboardButton[][] = [
    [
      {
        text: cfg.bot_enabled ? '⏸ PAUSE STORE BOT' : '▶️ ENABLE STORE BOT',
        callback_data: 'ba:tbot',
      },
    ],
    [{ text: '🧹 SWEEP EXPIRED RESERVATIONS', callback_data: 'ba:sweep' }],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminSalesStats(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const st = getBotAdminSalesStatistics();
  const lines = [
    `📊 <b>SALES STATISTICS</b>`,
    ``,
    `<b>Orders Overview:</b>`,
    `• Total Orders: <b>${st.total_orders}</b> (Last 24h: <b>${st.orders_24h}</b>)`,
    `• Confirmed / Delivered: <b>${st.confirmed_orders}</b> (Last 24h: <b>${st.confirmed_24h}</b>)`,
    `• Active Pending: <b>${st.pending_orders}</b>`,
    `• Expired: <b>${st.expired_orders}</b> | Needs Review: <b>${st.attention_orders}</b>`,
    ``,
    `<b>Confirmed Revenue Breakdown:</b>`,
    `• Telegram Stars (XTR): <b>${st.stars_revenue_xtr} ⭐</b>`,
    `• USDT (TRC20): <b>$${Number(st.usdt_revenue_usd).toFixed(2)} USD</b>`,
    `• GRAM (TON): <b>$${Number(st.gram_revenue_usd).toFixed(2)} USD</b>`,
    `• Combined USD Package Value: <b>$${Number(st.total_usd_value).toFixed(2)} USD</b>`,
  ];

  const rows: InlineKeyboardButton[][] = [
    [{ text: '🔄 REFRESH STATISTICS', callback_data: 'ba:stats' }],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

async function sendBotAdminSecuritySettings(
  client: TelegramApiClient,
  chatId: string | number,
  editMessageId?: number
) {
  const { publicConfig: cfg } = getBotPurchaseSettingsInternal();
  const events = listBotAdminSecurityEvents(6);

  const lines = [
    `🛡 <b>ADMIN SECURITY SETTINGS</b>`,
    ``,
    `• <b>Primary Admin User ID:</b> <code>${escapeHtml(cfg.primary_admin_telegram_id)}</code>`,
    `• <b>Registration Lock:</b> ${
      cfg.admin_registration_locked ? '🔒 LOCKED TO SINGLE ADMIN' : '🔓 UNLOCKED'
    }`,
    `• <b>Registered At:</b> ${escapeHtml(cfg.primary_admin_registered_at || '—')}`,
    `• <b>Activation Code:</b> 🔒 Set &amp; Hashed (never displayed)`,
    ``,
    `<i>To change the admin activation code or reset the primary admin lock, use the Website Admin Dashboard → Telegram Bot Package Purchase Settings.</i>`,
    ``,
    `<b>Recent Security Events:</b>`,
    ...(events.length === 0
      ? ['• No events recorded yet.']
      : events.map((ev) => `• <b>${escapeHtml(ev.event_type)}</b> — ${escapeHtml(ev.details.slice(0, 90))}`)),
  ];

  const rows: InlineKeyboardButton[][] = [
    [{ text: '🔄 REFRESH SECURITY LOG', callback_data: 'ba:sec' }],
    [{ text: '⬅️ ADMIN MENU', callback_data: 'ba:menu' }],
  ];

  await sendAdminView(client, chatId, lines.join('\n'), rows, editMessageId);
}

export async function handlePackageBotUpdate(
  update: TelegramUpdate,
  client: TelegramApiClient,
  allowRequest: (telegramUserId: number) => boolean
): Promise<void> {
  expireStaleBotReservations();

  // 1. Pre-Checkout Query (Telegram Stars verification BEFORE Telegram charges user)
  if (update.pre_checkout_query) {
    const pcq = update.pre_checkout_query;
    const check = verifyStarsPreCheckoutQuery({
      invoicePayload: pcq.invoice_payload,
      telegramUserId: pcq.from.id,
      currency: pcq.currency,
      totalAmount: pcq.total_amount,
    });
    await client.answerPreCheckoutQuery({
      preCheckoutQueryId: pcq.id,
      ok: check.ok,
      errorMessage: check.ok ? undefined : check.errorMessage,
    });
    return;
  }

  // 2. Callback Query (Inline button clicks)
  if (update.callback_query) {
    const cq = update.callback_query;
    if (!cq.from || cq.from.is_bot) return;
    if (!allowRequest(cq.from.id)) {
      await client.answerCallbackQuery(cq.id, {
        text: 'Too many requests. Please wait a few seconds.',
        show_alert: true,
      });
      return;
    }

    const chatId = cq.message?.chat.id ?? cq.from.id;
    const msgId = cq.message?.message_id;
    const data = (cq.data || '').trim();

    if (data.startsWith('ba:')) {
      if (!isAuthorizedBotAdmin(cq.from.id)) {
        logBotAdminSecurityEvent({
          telegramUserId: cq.from.id,
          telegramUsername: cq.from.username,
          eventType: 'ADMIN_CALLBACK_DENIED',
          details: `Unauthorized user attempted bot admin callback ${data.slice(0, 32)}.`,
        });
        await client.answerCallbackQuery(cq.id, {
          text: '⛔ Unauthorized. Only the registered primary administrator can access admin controls.',
          show_alert: true,
        });
        return;
      }

      if (data === 'ba:menu') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminMenu(client, chatId, cq.from.id, msgId);
        return;
      }
      if (data === 'ba:pkgs') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminPackageManagement(client, chatId, msgId);
        return;
      }
      if (data === 'ba:inv') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminInventory(client, chatId, msgId);
        return;
      }
      if (data.startsWith('ba:ord:')) {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminOrders(client, chatId, data.slice('ba:ord:'.length), msgId);
        return;
      }
      if (data.startsWith('ba:ordv:')) {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminOrderDetail(client, chatId, data.slice('ba:ordv:'.length), msgId);
        return;
      }
      if (data === 'ba:stars') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminStarsSettings(client, chatId, msgId);
        return;
      }
      if (data === 'ba:crypto') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminCryptoSettings(client, chatId, msgId);
        return;
      }
      if (data === 'ba:cfg') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminConfiguration(client, chatId, msgId);
        return;
      }
      if (data === 'ba:stats') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminSalesStats(client, chatId, msgId);
        return;
      }
      if (data === 'ba:sec') {
        await client.answerCallbackQuery(cq.id);
        await sendBotAdminSecuritySettings(client, chatId, msgId);
        return;
      }
      if (data === 'ba:tbot') {
        try {
          const updated = toggleBotFlagByAuthorizedBotAdmin({
            telegramUserId: cq.from.id,
            telegramUsername: cq.from.username,
            action: { kind: 'BOT_ENABLED' },
          });
          await client.answerCallbackQuery(cq.id, {
            text: updated.bot_enabled ? 'Store bot enabled' : 'Store bot paused',
          });
          await sendBotAdminConfiguration(client, chatId, msgId);
        } catch (err) {
          await client.answerCallbackQuery(cq.id, {
            text: err instanceof BotPurchaseError ? err.message : 'Unable to toggle bot status.',
            show_alert: true,
          });
        }
        return;
      }
      if (data === 'ba:sweep') {
        const released = expireStaleBotReservations();
        await client.answerCallbackQuery(cq.id, {
          text: `Sweep complete: ${released} expired reservation(s) released.`,
          show_alert: true,
        });
        await sendBotAdminConfiguration(client, chatId, msgId);
        return;
      }
      if (data.startsWith('ba:tcat:')) {
        const parts = data.split(':');
        const cat = parts[2] as BotOrderCategory;
        const ret = parts[3] || 'pkgs';
        let answered = false;
        try {
          if (cat !== 'STARS' && cat !== 'USDT' && cat !== 'GRAM' && cat !== 'VIP_ACCESS') {
            throw new BotPurchaseError('Invalid package category.', 400, 'INVALID_CATEGORY');
          }
          toggleBotFlagByAuthorizedBotAdmin({
            telegramUserId: cq.from.id,
            telegramUsername: cq.from.username,
            action: { kind: 'CATEGORY', category: cat },
          });
          await client.answerCallbackQuery(cq.id, { text: `Updated ${cat} visibility` });
          answered = true;
          if (ret === 'stars') {
            await sendBotAdminStarsSettings(client, chatId, msgId);
          } else {
            await sendBotAdminPackageManagement(client, chatId, msgId);
          }
        } catch (err) {
          const errMsg =
            err instanceof BotPurchaseError ? err.message : 'Unable to toggle package category.';
          if (!answered) {
            await client
              .answerCallbackQuery(cq.id, {
                text: errMsg.slice(0, 190),
                show_alert: true,
              })
              .catch(() => undefined);
          } else {
            await client
              .sendMessage(chatId, `⚠️ ${escapeHtml(errMsg)}`)
              .catch(() => undefined);
          }
        }
        return;
      }
      if (data.startsWith('ba:tpay:')) {
        const parts = data.split(':');
        const method = parts[2] as BotPaymentMethod;
        const ret = parts[3] || 'crypto';
        let answered = false;
        try {
          if (
            method !== 'TELEGRAM_STARS' &&
            method !== 'USDT_TRC20' &&
            method !== 'GRAM_TON'
          ) {
            throw new BotPurchaseError('Invalid payment method.', 400, 'INVALID_PAYMENT_METHOD');
          }
          toggleBotFlagByAuthorizedBotAdmin({
            telegramUserId: cq.from.id,
            telegramUsername: cq.from.username,
            action: { kind: 'PAYMENT', method },
          });
          await client.answerCallbackQuery(cq.id, { text: `Updated ${method}` });
          answered = true;
          if (ret === 'stars') {
            await sendBotAdminStarsSettings(client, chatId, msgId);
          } else {
            await sendBotAdminCryptoSettings(client, chatId, msgId);
          }
        } catch (err) {
          const errMsg =
            err instanceof BotPurchaseError ? err.message : 'Unable to toggle payment method.';
          if (!answered) {
            await client
              .answerCallbackQuery(cq.id, {
                text: errMsg.slice(0, 190),
                show_alert: true,
              })
              .catch(() => undefined);
          } else {
            await client
              .sendMessage(chatId, `⚠️ ${escapeHtml(errMsg)}`)
              .catch(() => undefined);
          }
        }
        return;
      }
      if (data.startsWith('ba:reverify:')) {
        const orderUid = data.slice('ba:reverify:'.length);
        await client.answerCallbackQuery(cq.id, { text: 'Re-verifying on blockchain...' });
        try {
          const res = await verifyBotCryptoOrderPayment({ orderUid, isAdmin: true });
          if (res.verified && res.order.delivery_status === 'DELIVERED') {
            await deliverOrderCodeToTelegramUser(client, res.order);
          }
          await sendBotAdminOrderDetail(client, chatId, orderUid, msgId);
        } catch (err) {
          await client.sendMessage(
            chatId,
            `⚠️ ${escapeHtml(err instanceof BotPurchaseError ? err.message : 'Verification failed.')}`
          );
        }
        return;
      }
      if (data.startsWith('ba:resend:')) {
        const orderUid = data.slice('ba:resend:'.length);
        const detail = getBotOrderDetailAdmin(orderUid);
        if (detail && detail.order.delivery_status === 'DELIVERED') {
          const sent = await deliverOrderCodeToTelegramUser(client, detail.order);
          await client.answerCallbackQuery(cq.id, {
            text: sent ? 'Code re-sent to buyer chat.' : 'Telegram delivery failed.',
            show_alert: true,
          });
        } else {
          await client.answerCallbackQuery(cq.id, { text: 'Order not eligible for resend.', show_alert: true });
        }
        return;
      }
      if (data.startsWith('ba:resdel:')) {
        const orderUid = data.slice('ba:resdel:'.length);
        try {
          const updated = resolveBotOrderManualAdmin({
            orderUid,
            action: 'DELIVER_VERIFIED_CODE',
            note: 'Approved by primary bot administrator via Telegram Admin Menu',
            adminUsername: `tg:${cq.from.id}`,
          });
          if (updated.delivery_status === 'DELIVERED') {
            await deliverOrderCodeToTelegramUser(client, updated);
          }
          await client.answerCallbackQuery(cq.id, { text: 'Code delivered!' });
          await sendBotAdminOrderDetail(client, chatId, orderUid, msgId);
        } catch (err) {
          await client.answerCallbackQuery(cq.id, {
            text: err instanceof BotPurchaseError ? err.message : 'Delivery resolution failed.',
            show_alert: true,
          });
        }
        return;
      }
      if (data.startsWith('ba:resfail:')) {
        const orderUid = data.slice('ba:resfail:'.length);
        try {
          resolveBotOrderManualAdmin({
            orderUid,
            action: 'MARK_FAILED_RELEASE_STOCK',
            note: 'Marked failed & stock released via Telegram Admin Menu',
            adminUsername: `tg:${cq.from.id}`,
          });
          await client.answerCallbackQuery(cq.id, { text: 'Order marked failed & stock released.' });
          await sendBotAdminOrderDetail(client, chatId, orderUid, msgId);
        } catch (err) {
          await client.answerCallbackQuery(cq.id, {
            text: err instanceof BotPurchaseError ? err.message : 'Action failed.',
            show_alert: true,
          });
        }
        return;
      }

      await client.answerCallbackQuery(cq.id);
      return;
    }

    if (data === 'bp:menu') {
      await client.answerCallbackQuery(cq.id);
      await sendMainMenu(client, chatId, msgId);
      return;
    }

    if (data === 'bp:orders') {
      await client.answerCallbackQuery(cq.id);
      await sendUserOrdersList(client, chatId, cq.from.id, msgId);
      return;
    }

    if (data === 'bp:freecode') {
      await client.answerCallbackQuery(cq.id);
      await sendFreeStoreRegistrationCodeReply(client, chatId, cq.from.id);
      return;
    }

    if (data.startsWith('bp:cat:')) {
      const cat = data.slice('bp:cat:'.length) as BotOrderCategory;
      await client.answerCallbackQuery(cq.id);
      await sendCategoryPackages(client, chatId, cat, msgId);
      return;
    }

    if (data.startsWith('bp:pkg:')) {
      const rest = data.slice('bp:pkg:'.length);
      const sep = rest.indexOf(':');
      if (sep > 0) {
        const cat = rest.slice(0, sep) as BotOrderCategory;
        const refKey = rest.slice(sep + 1);
        await client.answerCallbackQuery(cq.id);
        await sendPackageCheckoutMethods(client, chatId, cat, refKey, msgId);
        return;
      }
    }

    if (data.startsWith('bp:pay:')) {
      const parts = data.split(':');
      // bp:pay:<CAT>:<refKey>:<METHOD>
      if (parts.length >= 5) {
        const cat = parts[2] as BotOrderCategory;
        const method = parts[parts.length - 1] as BotPaymentMethod;
        const refKey = parts.slice(3, parts.length - 1).join(':');

        try {
          const order = await createBotPackageOrder({
            telegramUserId: cq.from.id,
            telegramUsername: cq.from.username,
            telegramChatId: chatId,
            category: cat,
            packageRefKey: refKey,
            paymentMethod: method,
          });
          await client.answerCallbackQuery(cq.id, { text: `Reserved ${order.order_uid} (15m)` });

          if (order.payment_method === 'TELEGRAM_STARS') {
            const invRes = await client.sendInvoice({
              chatId,
              title: order.package_label_snapshot.slice(0, 32),
              description: `Order ${order.order_uid} — Automatic instant package code delivery after payment.`,
              payload: order.order_uid,
              currency: 'XTR',
              providerToken: '',
              prices: [
                {
                  label: order.package_label_snapshot.slice(0, 32),
                  amount: order.expected_stars_amount,
                },
              ],
            });
            if (!invRes.ok) {
              await client.sendMessage(
                chatId,
                `⚠️ Could not open Telegram Stars invoice (${escapeHtml(
                  invRes.description || 'Unknown error'
                )}). Your code reservation will release automatically if unpaid.`
              );
            }
            return;
          }

          // Crypto instructions message (USDT TRC20 / GRAM TON)
          const cryptoLines = [
            `🧾 <b>CRYPTO PAYMENT RESERVATION CREATED</b>`,
            ``,
            `🆔 <b>Order ID:</b> <code>${escapeHtml(order.order_uid)}</code>`,
            `📦 <b>Package:</b> ${escapeHtml(order.package_label_snapshot)}`,
            `🌐 <b>Network:</b> ${escapeHtml(
              order.payment_method === 'USDT_TRC20' ? 'TRON (TRC20)' : 'TON (GRAM Jetton)'
            )}`,
            `💰 <b>Exact Amount:</b> <code>${escapeHtml(order.expected_amount_display)}</code> ${escapeHtml(
              order.currency
            )}`,
            `🏦 <b>Receiving Wallet:</b>`,
            `<code>${escapeHtml(order.receiving_wallet_address)}</code>`,
            ...(order.payment_method === 'GRAM_TON'
              ? [
                  `🏷 <b>REQUIRED Payment Memo / Comment:</b>`,
                  `<code>${escapeHtml(order.payment_memo)}</code>`,
                  `<i>Include this exact memo in your TON Jetton transfer so we can verify your payment automatically.</i>`,
                ]
              : [
                  `📄 <b>Contract:</b> <code>${escapeHtml(order.token_contract_address)}</code>`,
                ]),
            ``,
            `⏳ <b>Code Reserved For:</b> 15 minutes`,
            `After sending, tap <b>I HAVE PAID — VERIFY</b> or send:\n<code>/tx ${escapeHtml(
              order.order_uid
            )} YOUR_TX_HASH</code>`,
          ];

          const cryptoBtns: InlineKeyboardButton[][] = [
            [{ text: '📋 COPY AMOUNT', copy_text: { text: order.expected_amount_display } }],
            [{ text: '📋 COPY WALLET', copy_text: { text: order.receiving_wallet_address } }],
          ];
          if (order.payment_method === 'GRAM_TON') {
            cryptoBtns.push([{ text: '📋 COPY MEMO', copy_text: { text: order.payment_memo } }]);
          }
          cryptoBtns.push([
            { text: '✅ I HAVE PAID — VERIFY', callback_data: `bp:chk:${order.order_uid}` },
          ]);
          cryptoBtns.push([
            { text: '📦 MY ORDERS', callback_data: 'bp:orders' },
            { text: '🏠 MENU', callback_data: 'bp:menu' },
          ]);

          await client.sendMessage(chatId, cryptoLines.join('\n'), {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: cryptoBtns },
          });
          return;
        } catch (err) {
          const msg =
            err instanceof BotPurchaseError
              ? err.message
              : 'Unable to create order at this moment. Please try again.';
          await client.answerCallbackQuery(cq.id, { text: msg.slice(0, 180), show_alert: true });
          return;
        }
      }
    }

    if (data.startsWith('bp:chk:')) {
      const orderUid = data.slice('bp:chk:'.length).trim();
      await client.answerCallbackQuery(cq.id, { text: 'Checking blockchain...' });
      try {
        const res = await verifyBotCryptoOrderPayment({
          orderUid,
          telegramUserId: String(cq.from.id),
        });
        if (res.verified && res.order.delivery_status === 'DELIVERED') {
          await deliverOrderCodeToTelegramUser(client, res.order);
        } else {
          await client.sendMessage(
            chatId,
            `🔎 <b>Order ${escapeHtml(orderUid)}:</b> ${escapeHtml(res.message)}\n\nYou can also submit your TX hash via:\n<code>/tx ${escapeHtml(
              orderUid
            )} YOUR_TX_HASH</code>`,
            {
              parse_mode: 'HTML',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '🔄 CHECK AGAIN', callback_data: `bp:chk:${orderUid}` }],
                  [{ text: '📦 MY ORDERS', callback_data: 'bp:orders' }],
                ],
              },
            }
          );
        }
      } catch (err) {
        const msg =
          err instanceof BotPurchaseError ? err.message : 'Unable to verify payment right now.';
        await client.sendMessage(chatId, `⚠️ ${escapeHtml(msg)}`);
      }
      return;
    }

    if (data.startsWith('bp:ord:')) {
      const orderUid = data.slice('bp:ord:'.length).trim();
      await client.answerCallbackQuery(cq.id);
      await sendSingleOrderView(client, chatId, cq.from.id, orderUid, msgId);
      return;
    }

    await client.answerCallbackQuery(cq.id);
    return;
  }

  // 3. Regular Message (Successful Telegram Stars payment OR user command)
  const msg = update.message;
  if (!msg || !msg.from || msg.from.is_bot) return;
  if (msg.chat.type !== 'private') return;

  // Handle Telegram Stars successful_payment BEFORE general rate limiter so paid receipts never drop
  if (msg.successful_payment) {
    try {
      const sp = msg.successful_payment;
      const result = handleStarsSuccessfulPayment({
        invoicePayload: sp.invoice_payload,
        telegramUserId: msg.from.id,
        currency: sp.currency,
        totalAmount: sp.total_amount,
        telegramPaymentChargeId: sp.telegram_payment_charge_id,
        providerPaymentChargeId: sp.provider_payment_charge_id,
      });

      if (result.status === 'DELIVERED') {
        await deliverOrderCodeToTelegramUser(client, result.order);
      } else if (result.status === 'MANUAL_REVIEW') {
        await client.sendMessage(
          msg.chat.id,
          `⚠️ <b>Payment Received (${escapeHtml(result.order.order_uid)})</b>\n\n${escapeHtml(
            result.message
          )}\nAn administrator will review and resolve your order shortly.`,
          { parse_mode: 'HTML' }
        );
      }
      // If ALREADY_DELIVERED, do not send duplicate delivery messages.
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Error processing Stars payment.';
      await client.sendMessage(msg.chat.id, `⚠️ ${escapeHtml(errMsg)}`);
    }
    return;
  }

  if (!allowRequest(msg.from.id)) {
    await client.sendMessage(msg.chat.id, '⏳ Please wait a few seconds before sending another request.');
    return;
  }

  const text = (msg.text || '').trim();
  if (!text) {
    await sendMainMenu(client, msg.chat.id);
    return;
  }

  // Admin Registration & Authentication (/admin or /admin <activation_code>)
  if (text === '/admin' || /^\/admin(?:@[A-Za-z0-9_]+)?(?:\s+|$)/i.test(text)) {
    const restMatch = text.match(/^\/admin(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
    const providedCode = restMatch?.[1]?.trim() || '';
    const authRes = attemptBotAdminRegistrationOrAuth({
      telegramUserId: msg.from.id,
      telegramUsername: msg.from.username,
      providedCode,
    });

    if (authRes.outcome === 'REGISTERED_PRIMARY') {
      await client.sendMessage(
        msg.chat.id,
        `✅ <b>Primary Bot Administrator Registered</b>\n\nTelegram User ID <code>${escapeHtml(
          String(msg.from.id)
        )}</code> is now locked as the sole administrator of this bot.`,
        { parse_mode: 'HTML' }
      );
      await sendBotAdminMenu(client, msg.chat.id, msg.from.id);
      return;
    }
    if (authRes.outcome === 'AUTHORIZED_EXISTING') {
      await sendBotAdminMenu(client, msg.chat.id, msg.from.id);
      return;
    }
    if (authRes.outcome === 'NEEDS_CODE') {
      await client.sendMessage(
        msg.chat.id,
        `🔐 <b>Administrator Registration</b>\n\nSend <code>/admin ACTIVATION_CODE</code> to register your Telegram User ID as the primary administrator.`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    if (authRes.outcome === 'INVALID_CODE') {
      await client.sendMessage(
        msg.chat.id,
        `⛔ Invalid activation code. Remaining attempts before temporary lockout: <b>${authRes.remainingAttempts}</b>.`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    if (authRes.outcome === 'LOCKED_OUT') {
      const mins = Math.max(1, Math.ceil(authRes.retryAfterSeconds / 60));
      await client.sendMessage(
        msg.chat.id,
        `⏳ Too many administrator authentication attempts. Please try again in ~${mins} minute(s).`
      );
      return;
    }

    await client.sendMessage(
      msg.chat.id,
      `⛔ Access denied. Only the registered primary administrator Telegram User ID can use administrative commands.`
    );
    return;
  }

  if (/^\/start(?:\s+freecode)\b/i.test(text) || /^\/freecode\b/i.test(text)) {
    await sendFreeStoreRegistrationCodeReply(client, msg.chat.id, msg.from.id);
    return;
  }

  if (text.startsWith('/start') || text.startsWith('/menu')) {
    await sendMainMenu(client, msg.chat.id);
    return;
  }

  if (text.startsWith('/orders')) {
    await sendUserOrdersList(client, msg.chat.id, msg.from.id);
    return;
  }

  if (text.startsWith('/tx')) {
    const parts = text.split(/\s+/).filter(Boolean);
    if (parts.length < 3) {
      await client.sendMessage(
        msg.chat.id,
        `Usage: <code>/tx ORDER_UID TRANSACTION_HASH</code>`,
        { parse_mode: 'HTML' }
      );
      return;
    }
    const orderUid = parts[1].trim();
    const txHash = parts[2].trim();
    try {
      const res = await verifyBotCryptoOrderPayment({
        orderUid,
        telegramUserId: String(msg.from.id),
        txHashHint: txHash,
      });
      if (res.verified && res.order.delivery_status === 'DELIVERED') {
        await deliverOrderCodeToTelegramUser(client, res.order);
      } else {
        await client.sendMessage(
          msg.chat.id,
          `🔎 <b>Order ${escapeHtml(orderUid)}:</b> ${escapeHtml(res.message)}`,
          { parse_mode: 'HTML' }
        );
      }
    } catch (err) {
      const errMsg = err instanceof BotPurchaseError ? err.message : 'Transaction check failed.';
      await client.sendMessage(msg.chat.id, `⚠️ ${escapeHtml(errMsg)}`);
    }
    return;
  }

  if (text.startsWith('/help')) {
    await client.sendMessage(
      msg.chat.id,
      [
        `ℹ️ <b>ETEBOX PACKAGE BOT HELP</b>`,
        ``,
        `• /menu — Browse Stars, USDT, GRAM, and VIP Access packages`,
        `• /freecode — Get your single-use Free Store registration code`,
        `• /orders — View your orders & delivered codes`,
        `• /tx &lt;ORDER_ID&gt; &lt;TX_HASH&gt; — Verify a crypto transfer`,
      ].join('\n'),
      { parse_mode: 'HTML' }
    );
    return;
  }

  await sendMainMenu(client, msg.chat.id);
}
