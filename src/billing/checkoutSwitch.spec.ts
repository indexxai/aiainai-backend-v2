import { createHmac } from 'node:crypto';
import { Types, type Model } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { CreditsService } from '../credits/credits.service.js';
import { PaymentSchema, type Payment } from '../database/schemas/payment.schema.js';
import { WorkspaceSchema, type Workspace } from '../database/schemas/workspace.schema.js';
import { FakeCredits } from '../testing/fake-credits.js';
import { MemoryModel } from '../testing/memory-model.js';
import { createCheckout } from './billing.module.js';
import { StripeCheckout, type CheckoutSession } from './checkout.js';
import { CheckoutSwitch, indexxPayOf, offersIndexxPay } from './checkoutSwitch.js';
import { IndexxPayCheckout, shownPlanNames } from './indexxPayCheckout.js';
import { PaymentsService } from './payments.service.js';

const config = (env: Record<string, string>) =>
  ({ get: (k: string) => env[k] }) as unknown as ConfigService<Env, true>;
const STRIPE = {
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_WEBHOOK_SECRET: 'whsec_stripe',
  NODE_ENV: 'production',
};
const IPAY = {
  INDEXX_PAY_GATEWAY_KEY: 'ipk_x',
  INDEXX_PAY_GATEWAY_WEBHOOK_SECRET: 'whsec_ip',
  INDEXX_PAY_GATEWAY_URL: 'https://pay.example',
};

describe('who takes payments', () => {
  it('without an indexx Pay key it is Stripe, exactly as before', () => {
    const c = createCheckout(config(STRIPE));
    expect(c).toBeInstanceOf(StripeCheckout);
    expect(offersIndexxPay(c)).toBe(false);
    expect(indexxPayOf(c)).toBeNull();
  });

  it('with the key, new payments go to indexx Pay', () => {
    const c = createCheckout(config({ ...STRIPE, ...IPAY, INDEXX_PAY_CHECKOUT: 'on' }));
    expect(offersIndexxPay(c)).toBe(true);
    expect(c.mode).toBe('live');
  });

  it('switched off with the key kept: Stripe sells, indexx Pay’s own payments still work', () => {
    const c = createCheckout(config({ ...STRIPE, ...IPAY, INDEXX_PAY_CHECKOUT: 'off' }));
    expect(offersIndexxPay(c)).toBe(false);
    expect(indexxPayOf(c)).toBeInstanceOf(IndexxPayCheckout);
    expect(c.mode).toBe('live');
  });

  it('switched off with no Stripe key: payments are off in production, not taken by indexx Pay', () => {
    const c = createCheckout(config({ ...IPAY, NODE_ENV: 'production', INDEXX_PAY_CHECKOUT: 'off' }));
    expect(c.mode).toBe('off');
    expect(indexxPayOf(c)).toBeInstanceOf(IndexxPayCheckout);
  });
});

async function setup(offer: 'indexx_pay' | 'stripe') {
  const stripeSessions = new Map<string, CheckoutSession>();
  const stripe = new StripeCheckout('sk_test_x', 'whsec_stripe');
  let k = 0;
  vi.spyOn(stripe, 'create').mockImplementation(async (input) => {
    const id = `cs_live_abc${++k}`;
    stripeSessions.set(id, {
      id,
      paid: false,
      open: true,
      amountCents: input.amountCents,
      currency: 'usd',
      paymentIntentId: `pi_${k}`,
      receiptUrl: 'https://r',
      metadata: input.metadata,
    });
    return { id, url: `https://checkout.stripe.com/${id}` };
  });
  vi.spyOn(stripe, 'retrieve').mockImplementation(async (id) => stripeSessions.get(id)!);
  const expire = vi.spyOn(stripe, 'expire').mockResolvedValue();
  const refund = vi.spyOn(stripe, 'refund').mockResolvedValue();
  const asked: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    asked.push({ url, body });
    return new Response(
      JSON.stringify({
        data: {
          ...body,
          orderId: 'ipo_1',
          status: 'open',
          checkoutUrl: `https://pay.example/${asked.length}`,
        },
      }),
    );
  }) as unknown as typeof fetch;
  const ip = new IndexxPayCheckout('ipk_x', 'whsec_ip', 'https://pay.example', fetcher);
  const checkout = new CheckoutSwitch(offer === 'stripe' ? stripe : ip, stripe, ip);
  const workspaces = new MemoryModel('Workspace', WorkspaceSchema);
  const payments = new MemoryModel('Payment', PaymentSchema);
  const svc = new PaymentsService(
    checkout,
    new FakeCredits(0) as unknown as CreditsService,
    payments as unknown as Model<Payment>,
    workspaces as unknown as Model<Workspace>,
  );
  const now = new Date();
  const ws = (await workspaces.create({
    name: 'Mine',
    ownerUserId: 'u1',
    plan: 'free',
    kind: 'personal',
    periodStart: now,
    periodEnd: new Date(now.getTime() + 30 * 86_400_000),
  })) as { _id: Types.ObjectId };
  const doc = async () => (await workspaces.findById(ws._id).lean()) as never;
  const buy = async (s = svc) =>
    s.start(
      await doc(),
      { id: 'u1', email: 'a@b.co' },
      { kind: 'plan', plan: 'pro', interval: 'month' },
      'https://jack.app',
    );
  /** The same data after the server restarts with the other provider on offer. */
  const restart = (to: 'indexx_pay' | 'stripe') =>
    new PaymentsService(
      new CheckoutSwitch(to === 'stripe' ? stripe : ip, stripe, ip),
      new FakeCredits(0) as unknown as CreditsService,
      payments as unknown as Model<Payment>,
      workspaces as unknown as Model<Workspace>,
    );
  const plan = async () => ((await workspaces.findById(ws._id).lean()) as unknown as Workspace).plan;
  return { svc, stripeSessions, stripe, asked, ip, checkout, doc, buy, restart, plan, expire, refund };
}

describe('switching indexx Pay on or off', () => {
  it('a Stripe payment started before the switch is still confirmed and applied', async () => {
    const t = await setup('stripe');
    await t.buy();
    const [id, s] = [...t.stripeSessions][0]!;
    Object.assign(s, { paid: true, open: false });
    const after = t.restart('indexx_pay');
    expect((await after.confirm(await t.doc(), id)).status).toBe('paid');
    expect(await t.plan()).toBe('pro');
  });

  it('Stripe’s signed messages are still read by Stripe, and refunds of its payments go to Stripe', async () => {
    const t = await setup('indexx_pay');
    const raw = Buffer.from(
      JSON.stringify({
        id: 'evt_1',
        object: 'event',
        type: 'checkout.session.expired',
        data: { object: { id: 'cs_live_old' } },
      }),
    );
    const at = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', 'whsec_stripe').update(`${at}.`).update(raw).digest('hex');
    await expect(t.svc.webhook(raw, `t=${at},v1=${v1}`, 'stripe')).resolves.toBeUndefined();
    // The same message at indexx Pay's address is refused: the secrets differ.
    await expect(t.svc.webhook(raw, `t=${at},v1=${v1}`, 'indexx_pay')).rejects.toThrow();
    await t.checkout.refund('pi_1', 'k');
    expect(t.refund).toHaveBeenCalledWith('pi_1', 'k');
    expect(t.asked).toHaveLength(0);
  });

  it('an unpaid Stripe checkout is closed, not offered again, once indexx Pay sells', async () => {
    const t = await setup('stripe');
    await t.buy();
    const r = await t.buy(t.restart('indexx_pay'));
    expect(r).toMatchObject({ reused: false });
    expect(r.url).toMatch(/^https:\/\/pay\.example\//);
    expect(t.expire).toHaveBeenCalledWith('cs_live_abc1');
  });

  it('switched off: no new plans that renew, and buying goes to Stripe', async () => {
    const t = await setup('stripe');
    expect((await t.buy()).url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    await expect(
      t.svc.subscribe(
        await t.doc(),
        { id: 'u1', email: 'a@b.co' },
        { plan: 'pro', interval: 'month' },
        'https://jack.app',
      ),
    ).rejects.toThrow('not available');
    expect(t.asked).toHaveLength(0);
  });
});

describe('plan names on indexx Pay’s checkout', () => {
  it('are the ones people see on Jack', async () => {
    expect(shownPlanNames('Upgrade to Jack Plus until 8 Jan. The time left on Jack Personal.')).toBe(
      'Upgrade to Jack Power until 8 Jan. The time left on Jack Plus.',
    );
    const t = await setup('indexx_pay');
    await t.buy();
    const body = t.asked[0]!.body as { description: string; lineItems: Array<{ name: string }> };
    expect(body.lineItems[0]!.name).toBe('Jack Plus, 1 month');
    expect(body.description).toMatch(/^Jack Plus, 1 month\./);
  });
});
