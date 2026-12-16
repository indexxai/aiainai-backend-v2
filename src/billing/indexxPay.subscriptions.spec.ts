import { createHmac } from 'node:crypto';
import { Types, type Model } from 'mongoose';
import { describe, expect, it } from 'vitest';
import type { CreditsService } from '../credits/credits.service.js';
import { PaymentSchema, type Payment } from '../database/schemas/payment.schema.js';
import { WorkspaceSchema, type Workspace } from '../database/schemas/workspace.schema.js';
import { PLAN_LIMITS } from '../plans/plans.config.js';
import { FakeCredits } from '../testing/fake-credits.js';
import { MemoryModel } from '../testing/memory-model.js';
import { IndexxPayCheckout } from './indexxPayCheckout.js';
import { PaymentsService } from './payments.service.js';

const SECRET = 'whsec_jack_subs';
const DAY = 86_400_000;

/** indexx Pay for plans that renew: sign-ups recorded, signed plan messages on demand. */
function fakeGateway() {
  const signups: any[] = [];
  const refunds: string[] = [];
  const orders = new Map<string, any>();
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify({ status, data }), { status });
  let n = 0;
  const live: any[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace('/api/v1/inex/indexxpay/v2', '');
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (init.method === 'PUT' && path.startsWith('/plans/')) return reply({});
    if (init.method === 'POST' && path === '/subscriptions') {
      signups.push(body);
      const id = `ipsub_${++n}`;
      return reply({
        subscription: {
          subscriptionId: id,
          merchantCustomerRef: body.merchantCustomerRef,
          planKey: body.planKey,
          status: 'incomplete',
        },
        checkoutUrl: `https://test.pay.indexx.ai/subscribe/${id}`,
      });
    }
    if (init.method === 'GET' && path === '/subscriptions') return reply(live);
    const refund = /^\/orders\/([^/]+)\/refunds$/.exec(path);
    if (refund) {
      refunds.push(decodeURIComponent(refund[1]));
      return reply({});
    }
    const getOrder = /^\/orders\/([^/]+)$/.exec(path);
    if (getOrder) {
      const o = orders.get(decodeURIComponent(getOrder[1]));
      return o ? reply(o) : reply({ code: 'not_found' }, 404);
    }
    const portal = /^\/subscriptions\/([^/]+)\/portal$/.exec(path);
    if (portal) return reply({ url: `https://test.pay.indexx.ai/manage/${portal[1]}` });
    return reply({ code: 'not_found' }, 404);
  }) as unknown as typeof fetch;

  let clock = Date.now() - 3600_000;
  const send = (type: string, data: Record<string, unknown>, created?: Date) => {
    clock += 1000;
    const at = created ?? new Date(clock);
    const raw = Buffer.from(JSON.stringify({ id: `evt_${++n}`, type, created: at.toISOString(), data }));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', SECRET).update(`${t}.`).update(raw).digest('hex');
    return { raw, signature: `t=${t},v1=${v1}` };
  };
  return {
    signups,
    refunds,
    orders,
    live,
    checkout: new IndexxPayCheckout('ipk_jack', SECRET, 'https://test.api.v1.indexx.ai', fetcher),
    send,
  };
}

async function setup(over: Partial<Workspace> = {}) {
  const workspaces = new MemoryModel('Workspace', WorkspaceSchema);
  const payments = new MemoryModel('Payment', PaymentSchema);
  const credits = new FakeCredits(0);
  const gw = fakeGateway();
  const svc = new PaymentsService(
    gw.checkout,
    credits as unknown as CreditsService,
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
    periodEnd: new Date(now.getTime() + 30 * DAY),
    ...over,
  })) as { _id: Types.ObjectId };
  const id = String(ws._id);
  const plain = async () => (await workspaces.findById(ws._id).lean()) as unknown as Workspace;
  const balance = async () => (await credits.balance(ws._id)).spendable;
  const sub = (o: Record<string, unknown> = {}) => ({
    subscriptionId: 'ipsub_a',
    merchantCustomerRef: id,
    planKey: 'pro-month',
    status: 'active',
    provider: 'stripe',
    currentPeriodStart: now.toISOString(),
    currentPeriodEnd: new Date(now.getTime() + 31 * DAY).toISOString(),
    cancelAtPeriodEnd: false,
    pendingPlanKey: null,
    pastDueSince: null,
    ...o,
  });
  const order = (ref: string, cents = 2000) => ({
    merchantOrderRef: ref,
    amountCents: cents,
    currency: 'usd',
    orderId: `ipo_${ref}`,
    status: 'paid',
    metadata: {},
  });
  const deliver = async (type: string, data: Record<string, unknown>, created?: Date) => {
    const m = gw.send(type, data, created);
    await svc.webhook(m.raw, m.signature);
  };
  const set = (fields: Record<string, unknown>) => workspaces.updateOne({ _id: ws._id }, { $set: fields });
  return { svc, gw, ws, id, plain, balance, sub, order, deliver, payments, now, set, workspaces };
}

describe('Jack plans that renew through indexx Pay', () => {
  it('activated on Free: the plan until indexx Pay’s period end, a month of credits, a payment row', async () => {
    const { deliver, plain, balance, sub, order, payments } = await setup();
    const s = sub();
    await deliver('subscription.activated', { subscription: s, order: order('sub:in_1') });
    await deliver('subscription.activated', { subscription: s, order: order('sub:in_1') }); // retried
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(w.planInterval).toBe('month');
    expect(new Date(w.proUntil!).getTime()).toBe(new Date(s.currentPeriodEnd).getTime() + 12 * 3600_000);
    expect(await balance()).toBe(PLAN_LIMITS.pro.monthlyCredits);
    expect((w as any).subscription).toMatchObject({ id: 'ipsub_a', status: 'active', planKey: 'pro-month' });
    const rows = (await payments.find({}).lean()) as unknown as Payment[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'plan', product: 'pro', status: 'paid', amountCents: 2000 });
  });

  it('renewed: one more period, applied once however often it arrives', async () => {
    const { deliver, plain, sub, order, now } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    const next = sub({
      currentPeriodStart: new Date(now.getTime() + 31 * DAY).toISOString(),
      currentPeriodEnd: new Date(now.getTime() + 62 * DAY).toISOString(),
    });
    await deliver('subscription.renewed', { subscription: next, order: order('sub:in_2') });
    await deliver('subscription.renewed', { subscription: next, order: order('sub:in_2') });
    expect(new Date((await plain()).proUntil!).getTime()).toBe(
      new Date(next.currentPeriodEnd).getTime() + 12 * 3600_000,
    );
  });

  it('plan changed up (Plus → Power): Power now, with the extra credits for the rest of the month', async () => {
    const { deliver, plain, balance, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    const before = await balance();
    const msg = { subscription: sub({ planKey: 'plus-month' }), previousPlanVersion: 'pro-month@v1' };
    await deliver('subscription.plan_changed', msg);
    await deliver('subscription.plan_changed', msg); // retried
    expect((await plain()).plan).toBe('plus');
    const extra = (await balance()) - before;
    expect(extra).toBeGreaterThan(0);
    expect(extra).toBeLessThanOrEqual(PLAN_LIMITS.plus.monthlyCredits - PLAN_LIMITS.pro.monthlyCredits);
  });

  it('plan changed down: the lower plan from now, credits left as they are', async () => {
    const { deliver, plain, balance, sub, order } = await setup();
    await deliver('subscription.activated', {
      subscription: sub({ planKey: 'plus-month' }),
      order: order('sub:in_1', 5000),
    });
    const before = await balance();
    await deliver('subscription.plan_changed', {
      subscription: sub({ planKey: 'pro-month' }),
      previousPlanVersion: 'plus-month@v1',
    });
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(before);
  });

  it('payment due: access is kept through the 14 days', async () => {
    const { deliver, plain, sub, order, now } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    const due = new Date(now.getTime() + 31 * DAY);
    await deliver('subscription.past_due', {
      subscription: sub({ status: 'past_due', pastDueSince: due.toISOString() }),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(new Date(w.proUntil!).getTime()).toBeGreaterThanOrEqual(due.getTime() + 14 * DAY);
    expect((w as any).subscription.status).toBe('past_due');
  });

  it('cancelled: nothing changes until the paid-until date', async () => {
    const { deliver, plain, sub, order } = await setup();
    const s = sub();
    await deliver('subscription.activated', { subscription: s, order: order('sub:in_1') });
    await deliver('subscription.cancelled', {
      subscription: sub({ status: 'cancelled', cancelAtPeriodEnd: true }),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(new Date(w.proUntil!).getTime()).toBe(new Date(s.currentPeriodEnd).getTime() + 12 * 3600_000);
    expect((w as any).subscription).toMatchObject({ status: 'cancelled', cancelAtPeriodEnd: true });
  });

  it('resumed: the plan shows as renewing again', async () => {
    const { deliver, plain, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await deliver('subscription.cancelled', {
      subscription: sub({ status: 'cancelled', cancelAtPeriodEnd: true }),
    });
    await deliver('subscription.resumed', {
      subscription: sub({ status: 'active', cancelAtPeriodEnd: false }),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect((w as any).subscription).toMatchObject({ status: 'active', cancelAtPeriodEnd: false });
  });

  it('ended right away by staff: "cancelled" (already ended) then "ended" still goes back to Free', async () => {
    const { deliver, plain, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await deliver('subscription.cancelled', { subscription: sub({ status: 'ended', cancelAtPeriodEnd: false }) });
    await deliver('subscription.ended', { subscription: sub({ status: 'ended', cancelAtPeriodEnd: false }) });
    expect((await plain()).plan).toBe('free');
  });

  it('a retried "ended" after the end was applied changes nothing (prepaid bought since stays)', async () => {
    const { deliver, plain, sub, order, workspaces, ws } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await deliver('subscription.ended', { subscription: sub({ status: 'ended' }) });
    expect((await plain()).plan).toBe('free');
    await workspaces.updateOne({ _id: ws._id }, { $set: { plan: 'pro' } });
    await deliver('subscription.ended', { subscription: sub({ status: 'ended' }) });
    expect((await plain()).plan).toBe('pro');
  });

  it('ended: back to Free now', async () => {
    const { deliver, plain, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await deliver('subscription.ended', { subscription: sub({ status: 'ended' }) });
    const w = await plain();
    expect(w.plan).toBe('free');
    expect(new Date(w.proUntil!).getTime()).toBeLessThanOrEqual(Date.now());
    expect((w as any).subscription.status).toBe('ended');
  });

  it('a message about another subscription than the workspace’s current one changes nothing', async () => {
    const { deliver, plain, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await deliver('subscription.ended', {
      subscription: sub({ subscriptionId: 'ipsub_old', status: 'ended' }),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect((w as any).subscription.id).toBe('ipsub_a');
  });

  it('a first charge after prepaid days ran out starts the plan; one while still paid up extends it', async () => {
    const until = new Date(Date.now() + 5 * DAY);
    const { deliver, plain, sub, order } = await setup({
      plan: 'pro',
      proUntil: until,
      planInterval: 'month',
    } as any);
    const s = sub({
      currentPeriodStart: until.toISOString(),
      currentPeriodEnd: new Date(until.getTime() + 31 * DAY).toISOString(),
    });
    await deliver('subscription.activated', { subscription: s, order: order('sub:in_9') });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(new Date(w.proUntil!).getTime()).toBe(new Date(s.currentPeriodEnd).getTime() + 12 * 3600_000);
  });
});

describe('Jack sign-up and manage for plans that renew', () => {
  const user = { id: 'u1', email: 'buyer@example.test' };

  it('on Free: signs up now with the workspace as the customer, back to the plans page', async () => {
    const { svc, gw, id, plain } = await setup();
    const out = await svc.subscribe(
      (await plain()) as never,
      user,
      { plan: 'pro', interval: 'month' },
      'https://test.jackai.si',
    );
    expect(out.url).toBe('https://test.pay.indexx.ai/subscribe/ipsub_1');
    expect(gw.signups[0]).toEqual({
      planKey: 'pro-month',
      merchantCustomerRef: id,
      customerEmail: 'buyer@example.test',
      successUrl: 'https://test.jackai.si/settings/billing/plans?subscribed=1',
      cancelUrl: 'https://test.jackai.si/settings/billing/plans',
    });
    expect(((await plain()) as any).subscription).toMatchObject({
      id: 'ipsub_1',
      status: 'incomplete',
      planKey: 'pro-month',
    });
  });

  it('paid up on prepaid: the first charge waits until the paid days end', async () => {
    const until = new Date(Date.now() + 9 * DAY);
    const { svc, gw, plain } = await setup({ plan: 'pro', proUntil: until, planInterval: 'month' } as any);
    await svc.subscribe(
      (await plain()) as never,
      user,
      { plan: 'pro', interval: 'month' },
      'https://test.jackai.si',
    );
    expect(gw.signups[0].startAt).toBe(until.toISOString());
  });

  it('a second sign-up while one is live is refused', async () => {
    const { svc, deliver, sub, order, plain } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await expect(
      svc.subscribe(
        (await plain()) as never,
        user,
        { plan: 'plus', interval: 'month' },
        'https://test.jackai.si',
      ),
    ).rejects.toMatchObject({ code: 'conflict', details: { reason: 'already_subscribed' } });
  });

  it('manage opens indexx Pay’s manage page for the current subscription', async () => {
    const { svc, deliver, sub, order, plain } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    expect(await svc.manageUrl((await plain()) as never)).toBe('https://test.pay.indexx.ai/manage/ipsub_a');
  });
});

describe('Jack plans that renew: review fixes', () => {
  const user = { id: 'u1', email: 'buyer@example.test' };
  const later = (days: number) => new Date(Date.now() + days * DAY).toISOString();

  it('C1: a downgrade’s renewal (lower price, plan still the old one) applies the lower plan', async () => {
    const { deliver, plain, set, sub, order, payments } = await setup();
    await deliver('subscription.activated', {
      subscription: sub({ planKey: 'plus-month' }),
      order: order('sub:in_1', 5000),
    });
    await set({ proUntil: new Date(Date.now() - 3600_000) }); // the renewal lands after the paid time
    await deliver('subscription.renewed', {
      subscription: sub({ planKey: 'plus-month', pendingPlanKey: 'pro-month', currentPeriodEnd: later(31) }),
      order: order('sub:in_2', 2000),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(new Date(w.proUntil!).getTime()).toBeGreaterThan(Date.now() + 30 * DAY);
    expect(await payments.findOne({ sessionId: 'sub:in_2' }).lean()).toMatchObject({
      status: 'paid',
      applied: true,
    });
  });

  it('C2: a charge never shortens paid time already bought', async () => {
    const { deliver, plain, sub, order } = await setup({
      plan: 'pro',
      proUntil: new Date(Date.now() + 40 * DAY),
      planInterval: 'month',
    } as any);
    await deliver('subscription.activated', {
      subscription: sub({ currentPeriodEnd: later(31) }),
      order: order('sub:in_1'),
    });
    expect(new Date((await plain()).proUntil!).getTime()).toBeGreaterThanOrEqual(
      Date.now() + 40 * DAY - 60_000,
    );
  });

  it('C2: no paying by hand while a plan renews automatically', async () => {
    const { svc, deliver, sub, order, plain } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await expect(
      svc.start(
        (await plain()) as never,
        user,
        { kind: 'plan', plan: 'pro', interval: 'month' },
        'https://jack.app',
      ),
    ).rejects.toMatchObject({ code: 'conflict', details: { reason: 'subscription_live' } });
  });

  it('C3: nothing brings an ended subscription back, even a retried charge', async () => {
    const { deliver, plain, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    await deliver('subscription.ended', { subscription: sub({ status: 'ended' }) });
    await deliver('subscription.renewed', {
      subscription: sub({ currentPeriodEnd: later(62) }),
      order: order('sub:in_2'),
    });
    const w = await plain();
    expect(w.plan).toBe('free');
    expect((w as any).subscription.status).toBe('ended');
  });

  it('C4: a charge Jack can’t apply is never refunded (that would end the plan)', async () => {
    const { deliver, gw, plain, sub, order } = await setup({
      plan: 'plus',
      proUntil: new Date(Date.now() + 3600_000),
      planInterval: 'month',
    } as any);
    await deliver('subscription.activated', {
      subscription: sub({ currentPeriodEnd: later(31) }),
      order: order('sub:in_1'),
    });
    expect(gw.refunds).toEqual([]);
    expect((await plain()).plan).toBe('pro'); // the last prepaid hour of Power gives way to the subscription
  });

  it('I1: payment due after the plan lapsed: access back for the 14 days', async () => {
    const { deliver, plain, set, sub, order } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    const due = new Date(Date.now() - 3600_000);
    await set({ plan: 'free', proUntil: due });
    await deliver('subscription.past_due', {
      subscription: sub({ status: 'past_due', pastDueSince: due.toISOString() }),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(new Date(w.proUntil!).getTime()).toBeGreaterThanOrEqual(due.getTime() + 14 * DAY);
  });

  it('I2: a subscription that never charged doesn’t take prepaid days away when it ends', async () => {
    const until = new Date(Date.now() + 60 * DAY);
    const { deliver, plain, sub } = await setup({
      plan: 'pro',
      proUntil: until,
      planInterval: 'month',
    } as any);
    await deliver('subscription.cancelled', {
      subscription: sub({ status: 'cancelled', currentPeriodEnd: until.toISOString() }),
    });
    await deliver('subscription.ended', {
      subscription: sub({ status: 'ended', currentPeriodEnd: until.toISOString() }),
    });
    const w = await plain();
    expect(w.plan).toBe('pro');
    expect(new Date(w.proUntil!).getTime()).toBe(until.getTime());
  });

  it('I3: a sign-up that starts later shows once indexx Pay has it, and can be managed', async () => {
    const { svc, gw, id, plain } = await setup();
    await svc.subscribe(
      (await plain()) as never,
      user,
      { plan: 'pro', interval: 'month' },
      'https://jack.app',
    );
    gw.live.push({
      subscriptionId: 'ipsub_1',
      merchantCustomerRef: id,
      planKey: 'pro-month',
      status: 'active',
      provider: 'stripe',
      currentPeriodStart: null,
      currentPeriodEnd: later(9),
      cancelAtPeriodEnd: false,
      pendingPlanKey: null,
      pastDueSince: null,
    });
    await svc.syncSubscription((await plain()) as never);
    expect(((await plain()) as any).subscription).toMatchObject({ id: 'ipsub_1', status: 'active' });
    expect(await svc.manageUrl((await plain()) as never)).toBe('https://test.pay.indexx.ai/manage/ipsub_1');
  });

  it('I4: an older message arriving late doesn’t overwrite a newer one', async () => {
    const { deliver, plain, sub, order } = await setup();
    const t = Date.now();
    await deliver(
      'subscription.activated',
      { subscription: sub(), order: order('sub:in_1') },
      new Date(t - 3000),
    );
    await deliver(
      'subscription.cancelled',
      { subscription: sub({ status: 'cancelled', cancelAtPeriodEnd: true }) },
      new Date(t - 1000),
    );
    await deliver(
      'subscription.activated',
      { subscription: sub(), order: order('sub:in_1') },
      new Date(t - 2000),
    );
    expect(((await plain()) as any).subscription).toMatchObject({
      status: 'cancelled',
      cancelAtPeriodEnd: true,
    });
  });

  it('I5: a refunded charge shows as refunded once the plan ends', async () => {
    const { deliver, gw, sub, order, payments } = await setup();
    await deliver('subscription.activated', { subscription: sub(), order: order('sub:in_1') });
    gw.orders.set('sub:in_1', {
      ...order('sub:in_1'),
      status: 'refunded',
      refundedCents: 2000,
      checkoutUrl: '',
      processing: null,
    });
    await deliver('subscription.ended', { subscription: sub({ status: 'ended' }) });
    expect(await payments.findOne({ sessionId: 'sub:in_1' }).lean()).toMatchObject({
      status: 'refunded',
      refundedCents: 2000,
      applied: false,
    });
  });
});
