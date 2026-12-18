import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';

export const CHECKOUT = Symbol('CHECKOUT');

export interface CheckoutInput {
  name: string;
  description: string;
  amountCents: number;
  /** Who is paying, for Stripe's records and receipt emails. */
  email?: string;
  customerId?: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  id: string;
  paid: boolean;
  /** Still waiting for the person (or a delayed payment method). */
  open: boolean;
  amountCents: number;
  currency: string;
  customerId?: string;
  paymentIntentId?: string;
  receiptUrl?: string;
  metadata: Record<string, string>;
}

/** A payment was refunded (in part or in full), from our side or in Stripe's dashboard. */
export interface RefundEvent {
  paymentIntentId: string;
  amountCents: number;
  refundedCents: number;
}

/** A bank dispute (chargeback): opened, then won or lost. */
export interface DisputeEvent {
  paymentIntentId: string;
  disputeId: string;
  state: 'open' | 'won' | 'lost';
}

export type CheckoutEvent =
  | { type: 'paid'; session: CheckoutSession }
  | { type: 'expired'; sessionId: string }
  | { type: 'failed'; sessionId: string }
  | { type: 'refunded'; refund: RefundEvent }
  | { type: 'dispute'; dispute: DisputeEvent }
  /** indexx Pay: a plan that renews changed (see IndexxPayCheckout). */
  | {
      type: 'subscription';
      name: SubscriptionEventName;
      subscription: GatewaySubscription;
      order: SubscriptionOrder | null;
      previousPlanKey: string | null;
      /** When indexx Pay sent it: a retried or late message is older than the last one applied. */
      at: string | null;
    }
  | { type: 'ignored' };

export type SubscriptionEventName =
  | 'subscription.activated'
  | 'subscription.renewed'
  | 'subscription.payment_failed'
  | 'subscription.past_due'
  | 'subscription.cancelled'
  | 'subscription.resumed'
  | 'subscription.ended'
  | 'subscription.plan_changed';

/** An indexx Pay subscription as it reaches a site. Dates are ISO strings. */
export interface GatewaySubscription {
  subscriptionId: string;
  merchantCustomerRef: string;
  planKey: string;
  status: 'incomplete' | 'active' | 'past_due' | 'cancelled' | 'ended';
  provider: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingPlanKey: string | null;
  pastDueSince: string | null;
}

/** The paid order a charge became on indexx Pay. */
export interface SubscriptionOrder {
  merchantOrderRef: string;
  amountCents: number;
  currency: string;
}

/** Takes one-time payments: Stripe Checkout, or a sample stand-in outside production. */
export interface Checkout {
  readonly mode: 'live' | 'sample' | 'off';
  create(input: CheckoutInput): Promise<{ id: string; url: string }>;
  retrieve(id: string): Promise<CheckoutSession>;
  /** Close an open checkout so it can't be paid any more. */
  expire(id: string): Promise<void>;
  /** Give all the money back. `key` stops a retry from refunding twice. */
  refund(paymentIntentId: string, key: string): Promise<void>;
  /** Verify a webhook's signature and read it. Throws when the signature doesn't match. */
  parseWebhook(raw: Buffer, signature: string, from?: 'stripe' | 'indexx_pay'): CheckoutEvent;
}

function fromStripe(s: Stripe.Checkout.Session): CheckoutSession {
  const pi = s.payment_intent;
  const charge = pi && typeof pi !== 'string' ? pi.latest_charge : null;
  return {
    id: s.id,
    paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required',
    open: s.status === 'open' || (s.status === 'complete' && s.payment_status === 'unpaid'),
    amountCents: s.amount_total ?? 0,
    currency: s.currency ?? 'usd',
    customerId: typeof s.customer === 'string' ? s.customer : s.customer?.id,
    paymentIntentId: typeof pi === 'string' ? pi : pi?.id,
    receiptUrl: charge && typeof charge !== 'string' ? (charge.receipt_url ?? undefined) : undefined,
    metadata: (s.metadata ?? {}) as Record<string, string>,
  };
}

const intentOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : x?.id);

/** Stripe-hosted Checkout: card details never reach our servers. */
export class StripeCheckout implements Checkout {
  readonly mode = 'live' as const;
  private readonly stripe: Stripe;

  constructor(
    secretKey: string,
    private readonly webhookSecret?: string,
  ) {
    this.stripe = new Stripe(secretKey, { maxNetworkRetries: 2, appInfo: { name: 'aiainai' } });
  }

  async create(input: CheckoutInput) {
    const session = await this.stripe.checkout.sessions.create({
      mode: 'payment',
      // Cards only: they clear at once, so a plan never waits on a bank for days.
      payment_method_types: ['card'],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: input.amountCents,
            product_data: { name: input.name, description: input.description },
          },
        },
      ],
      ...(input.customerId
        ? { customer: input.customerId, customer_update: { name: 'auto' as const, address: 'auto' as const } }
        : { customer_email: input.email, customer_creation: 'always' as const }),
      // Companies can add their name and tax ID; they appear on the receipt.
      tax_id_collection: { enabled: true },
      client_reference_id: input.metadata.workspaceId,
      metadata: input.metadata,
      payment_intent_data: { metadata: input.metadata, description: input.name },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    });
    if (!session.url) throw new Error('Stripe did not return a checkout URL');
    return { id: session.id, url: session.url };
  }

  async retrieve(id: string) {
    return fromStripe(
      await this.stripe.checkout.sessions.retrieve(id, { expand: ['payment_intent.latest_charge'] }),
    );
  }

  async expire(id: string) {
    await this.stripe.checkout.sessions.expire(id).catch((err: { code?: string }) => {
      // Already paid, expired or closed: nothing to do.
      if (err?.code !== 'resource_missing' && !/status/i.test(String((err as Error).message))) throw err;
    });
  }

  async refund(paymentIntentId: string, key: string) {
    await this.stripe.refunds.create(
      { payment_intent: paymentIntentId, reason: 'duplicate' },
      { idempotencyKey: `refund:${key}` },
    );
  }

  parseWebhook(raw: Buffer, signature: string): CheckoutEvent {
    if (!this.webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not set');
    const event = this.stripe.webhooks.constructEvent(raw, signature, this.webhookSecret);
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = fromStripe(event.data.object);
        return session.paid ? { type: 'paid', session } : { type: 'ignored' };
      }
      case 'checkout.session.expired':
        return { type: 'expired', sessionId: event.data.object.id };
      case 'checkout.session.async_payment_failed':
        return { type: 'failed', sessionId: event.data.object.id };
      case 'charge.refunded': {
        const c = event.data.object;
        const id = intentOf(c.payment_intent);
        return id
          ? {
              type: 'refunded',
              refund: { paymentIntentId: id, amountCents: c.amount, refundedCents: c.amount_refunded },
            }
          : { type: 'ignored' };
      }
      case 'charge.dispute.created':
      case 'charge.dispute.closed': {
        const d = event.data.object;
        const id = intentOf(d.payment_intent);
        if (!id) return { type: 'ignored' };
        const state =
          event.type === 'charge.dispute.created'
            ? 'open'
            : d.status === 'won'
              ? 'won'
              : d.status === 'lost'
                ? 'lost'
                : null;
        // warning_closed and similar end without money moving: treat as won.
        return { type: 'dispute', dispute: { paymentIntentId: id, disputeId: d.id, state: state ?? 'won' } };
      }
      default:
        return { type: 'ignored' };
    }
  }
}

interface SampleSession extends CheckoutSession {
  successUrl: string;
  cancelUrl: string;
  name: string;
  description?: string;
  /** What the sample page says after "Decline". */
  declined?: boolean;
}

/**
 * Local stand-in for Stripe's page: a small page at /api/billing/sample-checkout/<id> with Pay,
 * Decline and Cancel, so every path can be tried without a Stripe account.
 */
export class SampleCheckout implements Checkout {
  readonly mode = 'sample' as const;
  readonly sessions = new Map<string, SampleSession>();
  readonly refunds: string[] = [];

  async create(input: CheckoutInput) {
    const id = `sample_${randomUUID().replace(/-/g, '')}`;
    this.sessions.set(id, {
      id,
      paid: false,
      open: true,
      amountCents: input.amountCents,
      currency: 'usd',
      paymentIntentId: `pi_sample_${id.slice(7, 31)}`,
      metadata: input.metadata,
      successUrl: input.successUrl.replace('{CHECKOUT_SESSION_ID}', id),
      cancelUrl: input.cancelUrl,
      name: input.name,
      description: input.description,
    });
    const origin = new URL(input.successUrl.replace('{CHECKOUT_SESSION_ID}', id)).origin;
    return { id, url: `${origin}/api/billing/sample-checkout/${id}` };
  }

  async retrieve(id: string) {
    const s = this.sessions.get(id);
    if (!s) throw new Error('No such checkout');
    return s;
  }

  /** The sample page's buttons. Returns where to send the browser (null: show the page again). */
  act(id: string, action: 'pay' | 'decline' | 'cancel'): string | null {
    const s = this.sessions.get(id);
    if (!s) return null;
    if (action === 'cancel') return s.cancelUrl;
    if (!s.open && !s.paid) return s.cancelUrl;
    if (action === 'decline') {
      s.declined = true;
      return null;
    }
    s.paid = true;
    s.open = false;
    s.declined = false;
    s.receiptUrl = `https://example.com/sample-receipt/${id}`;
    return s.successUrl;
  }

  async expire(id: string) {
    const s = this.sessions.get(id);
    if (s && !s.paid) s.open = false;
  }

  async refund(paymentIntentId: string) {
    this.refunds.push(paymentIntentId);
  }

  parseWebhook(): CheckoutEvent {
    return { type: 'ignored' };
  }
}

/** Payments switched off (production without a Stripe key). */
export class NoCheckout implements Checkout {
  readonly mode = 'off' as const;
  create(): Promise<never> {
    throw new Error('Payments are off');
  }
  retrieve(): Promise<never> {
    throw new Error('Payments are off');
  }
  expire(): Promise<void> {
    return Promise.resolve();
  }
  refund(): Promise<never> {
    throw new Error('Payments are off');
  }
  parseWebhook(): CheckoutEvent {
    return { type: 'ignored' };
  }
}
