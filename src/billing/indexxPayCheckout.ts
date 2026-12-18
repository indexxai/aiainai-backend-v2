import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PlanInterval } from '../database/schemas/workspace.schema.js';
import type {
  Checkout,
  CheckoutEvent,
  CheckoutInput,
  CheckoutSession,
  GatewaySubscription,
  SubscriptionEventName,
} from './checkout.js';
import { PLAN_PRICES, type PaidPlan } from './payments.logic.js';

/**
 * indexx Pay's hosted checkout (card, Apple/Google Pay, PayPal, bank, Zelle, wire, Venmo, USDT),
 * behind the same `Checkout` as Stripe so plans and credits are applied exactly as before.
 *
 * Our own reference (`ipgw_…`) is the checkout's id everywhere: it is chosen before the order
 * exists, so it can go in the return address (indexx Pay has no {CHECKOUT_SESSION_ID}), and
 * indexx Pay looks orders up by it. It also stands in for Stripe's payment intent in refunds.
 */
export const INDEXX_PAY_PREFIX = 'ipgw_';

/** Plans that renew on indexx Pay: one per plan and term. Names as people see them on Jack. */
export const SUBSCRIPTION_PLAN_NAMES: Record<PaidPlan, string> = { pro: 'Jack Plus', plus: 'Jack Power' };
/** Jack's server says Jack Personal and Jack Plus; people see Jack Plus and Jack Power (as the web app does). */
export const shownPlanNames = (text: string) =>
  text.replace(/\bJack (Personal|Plus)\b/g, (_, name: string) =>
    name === 'Personal' ? 'Jack Plus' : 'Jack Power',
  );
const INTERVAL_KEYS: PlanInterval[] = ['month', 'year'];

export const planKeyFor = (plan: PaidPlan, interval: PlanInterval) => `${plan}-${interval}`;

export function planFromKey(
  key: string | null | undefined,
): { plan: PaidPlan; interval: PlanInterval } | null {
  const [plan, interval] = String(key ?? '').split('-');
  if (!(plan in PLAN_PRICES) || !INTERVAL_KEYS.includes(interval as PlanInterval)) return null;
  return { plan: plan as PaidPlan, interval: interval as PlanInterval };
}

const SUBSCRIPTION_EVENTS: SubscriptionEventName[] = [
  'subscription.activated',
  'subscription.renewed',
  'subscription.payment_failed',
  'subscription.past_due',
  'subscription.cancelled',
  'subscription.resumed',
  'subscription.ended',
  'subscription.plan_changed',
];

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
    init: { method: 'GET' | 'POST' | 'PUT'; body?: unknown; auth?: boolean },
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
        description: shownPlanNames(`${input.name}. ${input.description}`).slice(0, 200),
        customerEmail: input.email,
        successUrl: input.successUrl.replace('{CHECKOUT_SESSION_ID}', ref),
        cancelUrl: input.cancelUrl,
        metadata: input.metadata,
        lineItems: [
          { name: shownPlanNames(input.name).slice(0, 120), quantity: 1, unitAmountCents: input.amountCents },
        ],
      },
    });
    return { id: ref, url: order.checkoutUrl };
  }

  private plansReady: Promise<void> | null = null;

  /** Register the four plans with indexx Pay (same name and price: nothing changes there). */
  ensurePlans(): Promise<void> {
    this.plansReady ??= (async () => {
      for (const interval of INTERVAL_KEYS)
        for (const plan of Object.keys(PLAN_PRICES) as PaidPlan[])
          await this.call(`/plans/${planKeyFor(plan, interval)}`, {
            method: 'PUT',
            body: { name: SUBSCRIPTION_PLAN_NAMES[plan], amountCents: PLAN_PRICES[plan][interval], interval },
          });
    })().catch((err: unknown) => {
      this.plansReady = null; // try again next time
      throw err;
    });
    return this.plansReady;
  }

  /** Start a plan that renews; the shopper finishes on indexx Pay's sign-up page. */
  async subscribe(input: {
    planKey: string;
    customerRef: string;
    email: string;
    successUrl: string;
    cancelUrl: string;
    startAt?: Date;
  }): Promise<{ id: string; url: string }> {
    const out = await this.call<{ subscription: GatewaySubscription; checkoutUrl: string }>(
      '/subscriptions',
      {
        method: 'POST',
        body: {
          planKey: input.planKey,
          merchantCustomerRef: input.customerRef,
          customerEmail: input.email,
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
          ...(input.startAt ? { startAt: input.startAt.toISOString() } : {}),
        },
      },
    );
    return { id: out.subscription.subscriptionId, url: out.checkoutUrl };
  }

  /** Where an order stands on indexx Pay (refunds of plan charges are not sent as messages). */
  async orderState(ref: string): Promise<{ status: GatewayOrder['status']; refundedCents: number }> {
    const o = await this.call<GatewayOrder>(`/orders/${encodeURIComponent(ref)}`, { method: 'GET' });
    return { status: o.status, refundedCents: o.refundedCents ?? 0 };
  }

  /** A customer's subscriptions on Jack, newest first. */
  subscriptionsFor(customerRef: string): Promise<GatewaySubscription[]> {
    return this.call<GatewaySubscription[]>(`/subscriptions?customerRef=${encodeURIComponent(customerRef)}`, {
      method: 'GET',
    });
  }

  /** The shopper's manage page (cancel, resume, change plan, update card). */
  async manageUrl(subscriptionId: string): Promise<string> {
    const out = await this.call<{ url: string }>(
      `/subscriptions/${encodeURIComponent(subscriptionId)}/portal`,
      {
        method: 'POST',
      },
    );
    return out.url;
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

    const event = JSON.parse(raw.toString('utf8')) as {
      type?: string;
      created?: string;
      data?: { order?: GatewayOrder; subscription?: GatewaySubscription; previousPlanVersion?: string };
    };
    if (SUBSCRIPTION_EVENTS.includes(event.type as SubscriptionEventName) && event.data?.subscription) {
      const o = event.data.order;
      return {
        type: 'subscription',
        name: event.type as SubscriptionEventName,
        subscription: event.data.subscription,
        order: o
          ? {
              merchantOrderRef: o.merchantOrderRef,
              amountCents: o.amountCents,
              currency: o.currency || 'usd',
            }
          : null,
        previousPlanKey: event.data.previousPlanVersion ? event.data.previousPlanVersion.split('@')[0] : null,
        at: event.created ?? null,
      };
    }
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
