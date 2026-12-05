import { Router } from 'express';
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

// Official Telegram Bot API webhook endpoint for 200 Telegram Stars (XTR) payment verification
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
      const txRow = db
        .prepare(
          'SELECT id, status, amount_stars, currency FROM payment_transactions WHERE invoice_payload = ?'
        )
        .get(q.invoice_payload) as
        | { id: number; status: string; amount_stars: number; currency: string }
        | undefined;

      if (
        !txRow ||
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

    // 2. Handle server-confirmed successful_payment
    const payment = update.message?.successful_payment;
    if (payment) {
      if (
        payment.currency !== STARS_CURRENCY ||
        payment.total_amount !== ACCESS_FEE_STARS ||
        !payment.invoice_payload ||
        !payment.telegram_payment_charge_id
      ) {
        res.status(400).json({ error: 'Invalid Telegram Stars payment payload.' });
        return;
      }

      // Duplicate payment charge prevention
      const existingCharge = db
        .prepare(
          'SELECT id FROM payment_transactions WHERE telegram_payment_charge_id = ?'
        )
        .get(payment.telegram_payment_charge_id);

      if (existingCharge) {
        res.json({ ok: true, duplicate: true });
        return;
      }

      const txRow = db
        .prepare(
          `SELECT id, access_request_id, status
           FROM payment_transactions WHERE invoice_payload = ?`
        )
        .get(payment.invoice_payload) as
        | { id: number; access_request_id: number | null; status: string }
        | undefined;

      if (!txRow) {
        res.status(404).json({ error: 'Matching invoice transaction not found.' });
        return;
      }

      if (txRow.status === 'paid') {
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

    res.json({ ok: true, ignored: true });
  } catch {
    res.status(500).json({ error: 'Failed to process Telegram payment webhook.' });
  }
});

export default router;
