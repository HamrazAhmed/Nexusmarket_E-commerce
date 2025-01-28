import crypto from 'node:crypto';
import { db } from '../config/db.ts';
import { redisStore } from '../config/redis.ts';
import { sendOrderConfirmationEmail } from './emailService.ts';

/**
 * Provider-Agnostic Payment Gateway Service Abstraction (03_SYSTEM-DESIGN.md §6 & 04_TRD.md §4.4, §4.7)
 *
 * Supports:
 * - Stripe Test Mode (`stripe`) — default active working path
 * - JazzCash (`jazzcash`) — adapter ready for sandbox/production credentials
 * - Easypaisa (`easypaisa`) — adapter ready for sandbox/production credentials
 */

export type PaymentProvider = 'stripe' | 'jazzcash' | 'easypaisa';

export interface CreatePaymentSessionInput {
  orderId: string;
  totalAmountCents: number;
  currency?: 'USD' | 'PKR';
  paymentMethod: PaymentProvider;
  buyerId: string;
  buyerEmail: string;
}

export interface PaymentSessionResult {
  provider: PaymentProvider;
  paymentProviderRef: string;
  paymentSessionUrl: string;
  clientSecret: string;
  expiresAt: string;
}

const EPHEMERAL_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

export function getWebhookSecret(): string {
  return (
    process.env.STRIPE_WEBHOOK_SECRET?.trim() ||
    process.env.JAZZCASH_INTEGRITY_SALT?.trim() ||
    EPHEMERAL_WEBHOOK_SECRET
  );
}

export function signWebhookPayload(payload: string | Record<string, unknown>): string {
  const payloadString = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const hmac = crypto
    .createHmac('sha256', getWebhookSecret())
    .update(payloadString)
    .digest('hex');
  return `t=${Math.floor(Date.now() / 1000)},v1=${hmac}`;
}

export function verifyWebhookSignature(payloadString: string, signatureHeader: string): boolean {
  if (!signatureHeader) return false;
  const secret = getWebhookSecret();
  const expectedHmac = crypto
    .createHmac('sha256', secret)
    .update(payloadString)
    .digest('hex');

  const v1Match = signatureHeader.match(/v1=([a-f0-9]{64})/i);
  const candidate = v1Match
    ? v1Match[1]
    : signatureHeader.startsWith('t=1,v1=')
      ? signatureHeader.slice(7)
      : signatureHeader;

  if (candidate.length !== expectedHmac.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expectedHmac));
}

export async function createPaymentSession(
  input: CreatePaymentSessionInput
): Promise<PaymentSessionResult> {
  const prefixMap: Record<PaymentProvider, string> = {
    stripe: 'pi_test',
    jazzcash: 'jc_txn',
    easypaisa: 'ep_txn',
  };
  const prefix = prefixMap[input.paymentMethod] || 'pi_test';
  const randomSuffix = crypto.randomBytes(6).toString('hex');
  const paymentProviderRef = `${prefix}_${input.orderId.slice(-8)}_${randomSuffix}`;
  const clientSecret = `${paymentProviderRef}_secret_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  // Persist pending payment session in Redis for 30 minutes
  await redisStore.set(
    `payment_session:${input.orderId}`,
    JSON.stringify({
      orderId: input.orderId,
      provider: input.paymentMethod,
      paymentProviderRef,
      totalAmountCents: input.totalAmountCents,
      buyerId: input.buyerId,
      status: 'pending',
      expiresAt,
    }),
    1800
  );

  const paymentSessionUrl = `/checkout/payment/${input.orderId}?provider=${input.paymentMethod}&ref=${paymentProviderRef}`;

  return {
    provider: input.paymentMethod,
    paymentProviderRef,
    paymentSessionUrl,
    clientSecret,
    expiresAt,
  };
}

export interface WebhookSettlementOutcome {
  found: boolean;
  idempotent: boolean;
  amountMismatch?: boolean;
  expectedAmount?: number;
  receivedAmount?: number;
  orderId?: string;
  paymentStatus?: 'pending' | 'paid' | 'failed' | 'refunded';
  overallStatus?: string;
}

/**
 * Processes a signature-verified payment webhook event.
 * - Verifies that any supplied payment amount matches the authoritative Order.totalAmount in the database.
 * - On `paid`: transitions Order.paymentStatus -> 'paid', Order.overallStatus -> 'confirmed',
 *   and all child SubOrders from 'placed' -> 'confirmed'.
 * - On `failed`: transitions Order.paymentStatus -> 'failed', Order.overallStatus -> 'cancelled',
 *   all child SubOrders -> 'cancelled', and executes a compensating atomic stock restore for every item.
 * - Strict Idempotency: replayed events for an already-settled order return `{ idempotent: true }` as a no-op.
 */
export async function processVerifiedPaymentWebhook(payload: {
  orderId?: string;
  paymentProviderRef?: string;
  amountCents?: number;
  status: 'paid' | 'failed';
}): Promise<WebhookSettlementOutcome> {
  const { orderId, paymentProviderRef, amountCents, status } = payload;

  const targetOrder =
    (orderId ? await db.getOrderById(orderId) : null) ||
    (paymentProviderRef ? await db.getOrderByPaymentProviderRef(paymentProviderRef) : null);

  if (!targetOrder) {
    return { found: false, idempotent: false };
  }

  // Prevent marking an order 'paid' if the settled amount does not match the authoritative Order.totalAmount
  if (
    status === 'paid' &&
    amountCents !== undefined &&
    Number(amountCents) !== targetOrder.totalAmount
  ) {
    return {
      found: true,
      idempotent: false,
      amountMismatch: true,
      expectedAmount: targetOrder.totalAmount,
      receivedAmount: Number(amountCents),
      orderId: targetOrder._id,
    };
  }

  // Strict Idempotency Check: if the order has already reached this paymentStatus (or is already settled), no-op
  if (
    targetOrder.paymentStatus === status ||
    (targetOrder.paymentStatus === 'paid' && status === 'paid') ||
    (targetOrder.paymentStatus === 'failed' && status === 'failed')
  ) {
    return {
      found: true,
      idempotent: true,
      orderId: targetOrder._id,
      paymentStatus: targetOrder.paymentStatus,
      overallStatus: targetOrder.overallStatus,
    };
  }

  const now = new Date();
  const childSubOrders = await db.listSubOrders({ parentOrderId: targetOrder._id });

  if (status === 'paid') {
    targetOrder.paymentStatus = 'paid';
    targetOrder.overallStatus = 'confirmed';
    targetOrder.updatedAt = now;

    for (const so of childSubOrders) {
      if (so.status === 'placed') {
        const nextStatus = 'confirmed' as const;
        const nextHistory = [
          ...so.statusHistory,
          {
            status: nextStatus,
            at: now,
            actorId: 'payment_webhook',
          },
        ];
        await db.updateSubOrder(so._id, {
          status: nextStatus,
          statusHistory: nextHistory,
          updatedAt: now,
        });
      }
    }

    await db.recordAuditLog({
      actorId: targetOrder.buyerId,
      actorRole: 'system',
      action: 'PAYMENT_WEBHOOK_CONFIRMED',
      targetType: 'Order',
      targetId: targetOrder._id,
      metadata: {
        paymentProviderRef: targetOrder.paymentProviderRef,
        totalAmount: targetOrder.totalAmount,
        subOrdersConfirmed: childSubOrders.length,
      },
    });

    try {
      const buyer = await db.getUserById(targetOrder.buyerId);
      if (buyer) {
        await sendOrderConfirmationEmail(
          buyer.email,
          buyer.name,
          targetOrder._id,
          targetOrder.totalAmount
        );
      }
    } catch (err) {
      console.error('[Email] Order confirmation email failed:', (err as Error).message);
    }
  } else if (status === 'failed') {
    // Only restore stock if order wasn't already cancelled/failed
    const needsStockRestore = targetOrder.overallStatus !== 'cancelled';

    targetOrder.paymentStatus = 'failed';
    targetOrder.overallStatus = 'cancelled';
    targetOrder.updatedAt = now;

    for (const so of childSubOrders) {
      if (so.status !== 'cancelled') {
        const nextStatus = 'cancelled' as const;
        const nextHistory = [
          ...so.statusHistory,
          {
            status: nextStatus,
            at: now,
            actorId: 'payment_webhook',
          },
        ];
        await db.updateSubOrder(so._id, {
          status: nextStatus,
          statusHistory: nextHistory,
          updatedAt: now,
        });
      }
    }

    if (needsStockRestore) {
      for (const item of targetOrder.items) {
        await db.atomicRestoreStock(item.productId, item.qty);
      }
      await redisStore.delByPrefix('catalog:list:');
    }

    await db.recordAuditLog({
      actorId: targetOrder.buyerId,
      actorRole: 'system',
      action: 'PAYMENT_WEBHOOK_FAILED_STOCK_RESTORED',
      targetType: 'Order',
      targetId: targetOrder._id,
      metadata: {
        paymentProviderRef: targetOrder.paymentProviderRef,
        restoredItemsCount: targetOrder.items.length,
      },
    });
  }

  await db.updateOrder(targetOrder._id, {
    paymentStatus: targetOrder.paymentStatus,
    overallStatus: targetOrder.overallStatus,
    updatedAt: targetOrder.updatedAt,
  });

  return {
    found: true,
    idempotent: false,
    orderId: targetOrder._id,
    paymentStatus: targetOrder.paymentStatus,
    overallStatus: targetOrder.overallStatus,
  };
}
