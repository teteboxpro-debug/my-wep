import { Router } from 'express';
import {
  BalanceDomainError,
  confirmTopupOrderPaymentFromTelegram,
  findTopupOrderByTelegramReference,
} from '../balanceDb.ts';
import { getDb } from '../db.ts';
import {
  ACCESS_FEE_STARS,
  answerPreCheckoutQuery,
  STARS_CURRENCY,
  verifyWebhookSecret,
} from '../telegram.ts';

const router = Router();

interface TelegramPreCheckoutQuery {
  id: string;
  currency: string;
  total_amount: number;
  invoice_payload: string;
}

interface TelegramSuccessfulPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  telegram_payment_charge_id: string;
  provider_payment_charge_id?: string;
}

interface TelegramUpdate {
  update_id?: number;
  pre_checkout_query?: TelegramPreCheckoutQuery;
  message?: {
    successful_payment?: TelegramSuccessfulPayment;
  };
}

// Official Telegram Bot API webhook endpoint for Telegram Stars (XTR) payment verification
// Supports both existing 200-Stars VIP access requests and customer balance top-up orders
router.post('/telegram/webhook', async (req, res) => {
  const secretHeader = req.headers['x-telegram-bot-api-secret-token'] as
    | string
    | undefined;

  if (!verifyWebhookSecret(secretHeader)) {
    res.status(401).json({ error: 'Invalid Telegram webhook secret.' });
    return;
  }

  const update = req.body as TelegramUpdate;
  const db = getDb();

  try {
    // 1. Handle pre-checkout validation before Telegram charges user
    if (update.pre_checkout_query) {
      const q = update.pre_checkout_query;

      // 1a. Check existing 200-Stars access request invoices first
      const txRow = db
        .prepare(
          'SELECT id, status, amount_stars, currency FROM payment_transactions WHERE invoice_payload = ?'
        )
        .get(q.invoice_payload) as
        | { id: number; status: string; amount_stars: number; currency: string }
        | undefined;

      if (txRow) {
        if (
          txRow.status !== 'created' ||
          q.currency !== STARS_CURRENCY ||
          q.total_amount !== ACCESS_FEE_STARS
        ) {
          await answerPreCheckoutQuery(
            q.id,
            false,
            'Invalid or already processed ETEBOX VIP invoice.'
          );
          res.json({ ok: true, preCheckout: 'rejected' });
          return;
        }

        await answerPreCheckoutQuery(q.id, true);
        res.json({ ok: true, preCheckout: 'approved' });
        return;
      }

      // 1b. Check balance top-up orders (matched by Order ID or website-generated top-up code)
      const topupOrder = findTopupOrderByTelegramReference(q.invoice_payload);
      if (
        !topupOrder ||
        topupOrder.payment_status !== 'UNPAID' ||
        topupOrder.status === 'CANCELLED' ||
        topupOrder.status === 'COMPLETED' ||
        q.currency !== STARS_CURRENCY ||
        q.total_amount !== topupOrder.stars_amount_snapshot
      ) {
        await answerPreCheckoutQuery(
          q.id,
          false,
          'Invalid or already paid ETEBOX VIP top-up order.'
        );
        res.json({ ok: true, preCheckout: 'rejected' });
        return;
      }

      await answerPreCheckoutQuery(q.id, true);
      res.json({ ok: true, preCheckout: 'approved' });
      return;
    }

    // 2. Handle server-confirmed successful_payment
    const payment = update.message?.successful_payment;
    if (payment) {
      if (
        payment.currency !== STARS_CURRENCY ||
        !payment.invoice_payload ||
        !payment.telegram_payment_charge_id
      ) {
        res.status(400).json({ error: 'Invalid Telegram Stars payment payload.' });
        return;
      }

      // 2a. Existing 200-Stars access request payment handling (preserved intact)
      const txRow = db
        .prepare(
          `SELECT id, access_request_id, status
           FROM payment_transactions WHERE invoice_payload = ?`
        )
        .get(payment.invoice_payload) as
        | { id: number; access_request_id: number | null; status: string }
        | undefined;

      if (txRow) {
        if (payment.total_amount !== ACCESS_FEE_STARS) {
          res.status(400).json({ error: 'Invalid Telegram Stars payment amount.' });
          return;
        }

        const existingCharge = db
          .prepare(
            'SELECT id FROM payment_transactions WHERE telegram_payment_charge_id = ?'
          )
          .get(payment.telegram_payment_charge_id);

        if (existingCharge || txRow.status === 'paid') {
          res.json({ ok: true, duplicate: true });
          return;
        }

        const now = new Date().toISOString();
        const applyPayment = db.transaction(() => {
          db.prepare(
            `UPDATE payment_transactions
             SET status = 'paid',
                 telegram_payment_charge_id = ?,
                 provider_payment_charge_id = ?,
                 raw_payload = ?,
                 paid_at = ?
             WHERE id = ?`
          ).run(
            payment.telegram_payment_charge_id,
            payment.provider_payment_charge_id || null,
            JSON.stringify(payment),
            now,
            txRow.id
          );

          if (txRow.access_request_id) {
            db.prepare(
              "UPDATE access_requests SET payment_status = 'paid' WHERE id = ?"
            ).run(txRow.access_request_id);

            const reqRow = db
              .prepare(
                'SELECT username, contact_type, contact_value FROM access_requests WHERE id = ?'
              )
              .get(txRow.access_request_id) as
              | { username: string; contact_type: string; contact_value: string }
              | undefined;

            if (reqRow) {
              db.prepare(
                `INSERT INTO notifications (type, message, is_read)
                 VALUES ('access_request', ?, 0)`
              ).run(
                `New PAID access request (200 Telegram Stars verified): ${reqRow.username} (${reqRow.contact_type.toUpperCase()}: ${reqRow.contact_value}). Awaiting administrator approval & access code.`
              );
            }
          }
        });

        applyPayment();
        res.json({ ok: true, verified: true });
        return;
      }

      // 2b. Balance top-up order payment confirmation
      const topupResult = confirmTopupOrderPaymentFromTelegram({
        reference: payment.invoice_payload,
        telegramPaymentChargeId: payment.telegram_payment_charge_id,
        paidStars: payment.total_amount,
        rawPayload: JSON.stringify(payment),
      });

      res.json({
        ok: true,
        verified: true,
        duplicate: topupResult.duplicate,
        orderUid: topupResult.order.order_uid,
      });
      return;
    }

    res.json({ ok: true, ignored: true });
  } catch (err) {
    if (err instanceof BalanceDomainError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to process Telegram payment webhook.' });
  }
});

// Dedicated server-to-server callback for an external Telegram Stars payment bot
// Authenticated with X-Telegram-Bot-Api-Secret-Token matching TELEGRAM_WEBHOOK_SECRET
router.post('/telegram/topup-confirm', (req, res) => {
  const secretHeader = req.headers['x-telegram-bot-api-secret-token'] as
    | string
    | undefined;

  if (!verifyWebhookSecret(secretHeader)) {
    res.status(401).json({ error: 'Invalid Telegram webhook secret.' });
    return;
  }

  try {
    const reference =
      typeof req.body?.code === 'string' && req.body.code.trim()
        ? req.body.code.trim()
        : typeof req.body?.orderUid === 'string'
        ? req.body.orderUid.trim()
        : '';
    const chargeId =
      typeof req.body?.telegramPaymentChargeId === 'string'
        ? req.body.telegramPaymentChargeId.trim()
        : '';
    const paidStars = Number(req.body?.paidStars);

    const result = confirmTopupOrderPaymentFromTelegram({
      reference,
      telegramPaymentChargeId: chargeId,
      paidStars,
      rawPayload: JSON.stringify(req.body),
    });

    res.json({
      ok: true,
      verified: true,
      duplicate: result.duplicate,
      orderUid: result.order.order_uid,
      paymentStatus: result.order.payment_status,
    });
  } catch (err) {
    if (err instanceof BalanceDomainError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to confirm top-up payment.' });
  }
});

export default router;
