import type { Checkout, CheckoutInput } from './checkout.js';
import { IndexxPayCheckout } from './indexxPayCheckout.js';

/** Who sent a webhook: each provider has its own address and secret. */
export type WebhookSource = 'stripe' | 'indexx_pay';

const STRIPE_ID = /^(cs|pi)_/;

/**
 * Stripe and indexx Pay side by side. New payments go to the one on offer; payments already made
 * or started stay with the one that took them, so switching over (or back) never loses a payment,
 * a refund or a renewal.
 */
export class CheckoutSwitch implements Checkout {
  constructor(
    private readonly offered: Checkout,
    private readonly stripe: Checkout | null,
    readonly indexxPay: IndexxPayCheckout,
  ) {}

  get mode() {
    return this.offered.mode;
  }

  get offersIndexxPay() {
    return this.offered === this.indexxPay;
  }

  /** Stripe's ids start with cs_ and pi_; everything else is indexx Pay's reference. */
  private of(id: string): Checkout {
    if (!STRIPE_ID.test(id)) return this.indexxPay;
    if (!this.stripe) throw new Error('This payment was made through Stripe, which has no key here.');
    return this.stripe;
  }

  create(input: CheckoutInput) {
    return this.offered.create(input);
  }

  async retrieve(id: string) {
    return this.of(id).retrieve(id);
  }

  async expire(id: string) {
    return this.of(id).expire(id);
  }

  async refund(paymentIntentId: string, key: string) {
    return this.of(paymentIntentId).refund(paymentIntentId, key);
  }

  /** Whether an open checkout is with the provider new payments go to. */
  isOffered(id: string) {
    return (this.of(id) === this.indexxPay) === this.offersIndexxPay;
  }

  parseWebhook(raw: Buffer, signature: string, from: WebhookSource = 'indexx_pay') {
    if (from === 'indexx_pay') return this.indexxPay.parseWebhook(raw, signature);
    if (!this.stripe) throw new Error('Stripe has no key here.');
    return this.stripe.parseWebhook(raw, signature);
  }
}

/** indexx Pay, when this server has its key (even while it isn't on offer); otherwise null. */
export function indexxPayOf(c: Checkout): IndexxPayCheckout | null {
  if (c instanceof IndexxPayCheckout) return c;
  return c instanceof CheckoutSwitch ? c.indexxPay : null;
}

/** Whether new payments go to indexx Pay. */
export function offersIndexxPay(c: Checkout): boolean {
  return c instanceof IndexxPayCheckout || (c instanceof CheckoutSwitch && c.offersIndexxPay);
}
