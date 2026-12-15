import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Checkout, CheckoutEvent, CheckoutInput, CheckoutSession } from './checkout.js';

/**
 * indexx Pay's hosted checkout (card, Apple/Google Pay, PayPal, bank, Zelle, wire, Venmo, USDT),
 * behind the same `Checkout` as Stripe so plans and credits are applied exactly as before.
 *
 * Our own reference (`ipgw_…`) is the checkout's id everywhere: it is chosen before the order
 * exists, so it can go in the return address (indexx Pay has no {CHECKOUT_SESSION_ID}), and
 * indexx Pay looks orders up by it. It also stands in for Stripe's payment intent in refunds.
 */
export const INDEXX_PAY_PREFIX = 'ipgw_';

/** A webhook whose signature doesn't match: answered 400 so indexx Pay shows it as failed. */
export class IndexxPaySignatureError extends Error {
  readonly type = 'IndexxPaySignatureError';
}

/** indexx Pay answered with an error. */
export class IndexxPayError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface GatewayOrder {
  orderId: string;
  merchantOrderRef: string;
  status: 'open' | 'paid' | 'partially_refunded' | 'refunded' | 'cancelled' | 'expired';
  amountCents: number;
  currency: string;
  checkoutUrl: string;
  processing: { method: string; since: string } | null;
  refundedCents: number;
  metadata: Record<string, string>;
}

const PAID: GatewayOrder['status'][] = ['paid', 'partially_refunded', 'refunded'];
/** How old a signed webhook may be (indexx Pay's own limit). */
const SIGNATURE_TOLERANCE_S = 5 * 60;
const TIMEOUT_MS = 15_000;

export function toSession(o: GatewayOrder): CheckoutSession {
  return {
    id: o.merchantOrderRef,
    paid: PAID.includes(o.status),
    // A bank payment still clearing is open too: it may yet be paid, and must not be closed.
    open: o.status === 'open',
    amountCents: o.amountCents,
    currency: o.currency || 'usd',
    paymentIntentId: o.merchantOrderRef,
    metadata: o.metadata ?? {},
  };
}

export class IndexxPayCheckout implements Checkout {
  readonly mode = 'live' as const;
  private readonly base: string;

  constructor(
    private readonly key: string,
    private readonly webhookSecret: string | undefined,
    baseUrl: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.base = `${baseUrl.replace(/\/+$/, '')}/api/v1/inex/indexxpay/v2`;
  }

  private async call<T>(
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown; auth?: boolean },
  ): Promise<T> {
    const res = await this.fetcher(`${this.base}${path}`, {
      method: init.method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'jack-backend/indexx-pay',
        ...(init.auth === false ? {} : { Authorization: `Bearer ${this.key}` }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { data?: unknown } | null;
    if (!res.ok) {
      const err = (json?.data ?? {}) as { code?: string; message?: string };
      throw new IndexxPayError(
        res.status,
        err.code ?? 'error',
        err.message ?? `indexx Pay answered ${res.status}`,
      );
    }
    return json?.data as T;
  }

  async create(input: CheckoutInput) {
    const ref = `${INDEXX_PAY_PREFIX}${randomUUID().replace(/-/g, '')}`;
    const order = await this.call<GatewayOrder>('/orders', {
      method: 'POST',
      body: {
        merchantOrderRef: ref,
        amountCents: input.amountCents,
        currency: 'usd',
        description: `${input.name}. ${input.description}`.slice(0, 200),
        customerEmail: input.email,
        successUrl: input.successUrl.replace('{CHECKOUT_SESSION_ID}', ref),
        cancelUrl: input.cancelUrl,
        metadata: input.metadata,
        lineItems: [{ name: input.name.slice(0, 120), quantity: 1, unitAmountCents: input.amountCents }],
      },
    });
    return { id: ref, url: order.checkoutUrl };
  }

  async retrieve(id: string) {
    return toSession(await this.call<GatewayOrder>(`/orders/${encodeURIComponent(id)}`, { method: 'GET' }));
  }

  /** Close an unpaid checkout. One with a bank payment on its way is left to finish. */
  async expire(id: string) {
    const order = await this.call<GatewayOrder>(`/orders/${encodeURIComponent(id)}`, { method: 'GET' });
    if (order.status !== 'open' || order.processing) return;
    await this.call(`/checkout/${encodeURIComponent(order.orderId)}/cancel`, {
      method: 'POST',
      auth: false,
    }).catch((err: unknown) => {
      // Paid or a payment started in the meantime: nothing to close.
      if (err instanceof IndexxPayError && err.httpStatus === 409) return;
      throw err;
    });
  }

  /** Give all the money back. A second call finds it refunded already and does nothing. */
  async refund(paymentIntentId: string, key: string) {
    try {
      await this.call(`/orders/${encodeURIComponent(paymentIntentId)}/refunds`, {
        method: 'POST',
        body: { reason: `Jack refund ${key}`.slice(0, 200) },
      });
    } catch (err) {
      if (err instanceof IndexxPayError && err.httpStatus === 409) {
        const order = await this.call<GatewayOrder>(`/orders/${encodeURIComponent(paymentIntentId)}`, {
          method: 'GET',
        });
        if (order.status === 'refunded') return;
      }
      throw err;
    }
  }

  parseWebhook(raw: Buffer, signature: string): CheckoutEvent {
    if (!this.webhookSecret) throw new IndexxPaySignatureError('No indexx Pay webhook secret is set.');
    const parts = Object.fromEntries(
      signature.split(',').map((p) => {
        const i = p.indexOf('=');
        return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
      }),
    ) as { t?: string; v1?: string };
    const t = Number(parts.t);
    if (!parts.v1 || !Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > SIGNATURE_TOLERANCE_S)
      throw new IndexxPaySignatureError('Webhook signature is missing or too old.');
    const expected = createHmac('sha256', this.webhookSecret).update(`${parts.t}.`).update(raw).digest();
    const given = Buffer.from(parts.v1, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new IndexxPaySignatureError('Webhook signature does not match.');

    const event = JSON.parse(raw.toString('utf8')) as { type?: string; data?: { order?: GatewayOrder } };
    const order = event.data?.order;
    if (!order?.merchantOrderRef?.startsWith(INDEXX_PAY_PREFIX)) return { type: 'ignored' };
    switch (event.type) {
      case 'order.paid':
        return { type: 'paid', session: toSession(order) };
      case 'order.refunded':
        return {
          type: 'refunded',
          refund: {
            paymentIntentId: order.merchantOrderRef,
            amountCents: order.amountCents,
            refundedCents: order.refundedCents,
          },
        };
      case 'order.cancelled':
        return { type: 'expired', sessionId: order.merchantOrderRef };
      default:
        // order.processing: a bank payment started; "paid" follows when it clears.
        return { type: 'ignored' };
    }
  }
}
