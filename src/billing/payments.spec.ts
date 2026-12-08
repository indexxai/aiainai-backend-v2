import Stripe from 'stripe';
import { Types, type Model } from 'mongoose';
import { describe, expect, it } from 'vitest';
import type { CreditsService } from '../credits/credits.service.js';
import { PaymentSchema, type Payment } from '../database/schemas/payment.schema.js';
import { WorkspaceSchema, type Workspace } from '../database/schemas/workspace.schema.js';
import { FakeCredits } from '../testing/fake-credits.js';
import { MemoryModel } from '../testing/memory-model.js';
import { SampleCheckout, StripeCheckout } from './checkout.js';
import { monthlyPaidUntil, planForPeriod, quotePlan } from './payments.logic.js';
import { PaymentsService } from './payments.service.js';

describe('plan prices (logic)', () => {
  it('charges the full price from Free and the difference for an upgrade', () => {
    expect(quotePlan('free', 'pro')).toMatchObject({ cents: 2000, credits: 2000, upgrade: false });
    expect(quotePlan('free', 'plus')).toMatchObject({ cents: 5000, credits: 7500, upgrade: false });
    expect(quotePlan('pro', 'plus')).toMatchObject({
      cents: 3000,
      credits: 5500,
      upgrade: true,
      from: 'pro',
    });
    expect(quotePlan('pro', 'pro')).toBeNull();
    expect(quotePlan('plus', 'pro')).toBeNull();
  });

  it('works out when an old monthly plan ends from its payments', () => {
    expect(monthlyPaidUntil([])).toBeNull();
    expect(monthlyPaidUntil([new Date('2026-01-31T00:00:00Z')])).toEqual(new Date('2026-02-28T00:00:00Z'));
    // A second payment after the first month ended starts a new month from its own date.
    expect(monthlyPaidUntil([new Date('2026-01-10T00:00:00Z'), new Date('2026-03-05T00:00:00Z')])).toEqual(
      new Date('2026-04-05T00:00:00Z'),
    );
  });

  it('keeps a bought plan for life; only old monthly payments end', () => {
    const later = new Date('2030-01-01T00:00:00Z');
    expect(planForPeriod({ plan: 'plus', proUntil: null }, later)).toBe('plus');
    expect(planForPeriod({ plan: 'pro', proUntil: new Date('2026-01-01T00:00:00Z') }, later)).toBe('free');
  });
});

async function setup(plan: 'free' | 'pro' | 'plus' = 'free') {
  const workspaces = new MemoryModel('Workspace', WorkspaceSchema);
  const payments = new MemoryModel('Payment', PaymentSchema);
  const credits = new FakeCredits(0);
  const checkout = new SampleCheckout();
  const svc = new PaymentsService(
    checkout,
    credits as unknown as CreditsService,
    payments as unknown as Model<Payment>,
    workspaces as unknown as Model<Workspace>,
  );
  const now = new Date();
  const ws = (await workspaces.create({
    name: 'Mine',
    ownerUserId: 'u1',
    plan,
    kind: 'personal',
    periodStart: now,
    periodEnd: new Date(now.getTime() + 30 * 86_400_000),
  })) as { _id: Types.ObjectId };
  await credits.grant({ workspaceId: ws._id, amount: 100, key: 'start', bucket: 'plan' });
  const doc = async () => (await workspaces.findById(ws._id).lean()) as never;
  const plain = async () => (await workspaces.findById(ws._id).lean()) as unknown as Workspace;
  const open = async (body: Parameters<PaymentsService['start']>[2], fresh = false) => {
    const r = await svc.start(await doc(), { id: 'u1', email: 'a@b.co' }, body, 'http://app', { fresh });
    return { ...r, id: r.url.split('/').pop()! };
  };
  /** Open the checkout and press Pay on the sample page. */
  const pay = async (body: Parameters<PaymentsService['start']>[2]) => {
    const { id } = await open(body);
    checkout.act(id, 'pay');
    return id;
  };
  const balance = async () => (await credits.balance(ws._id)).spendable;
  const row = async (sessionId: string) =>
    (await payments.findOne({ sessionId }).lean()) as unknown as Payment & { _id: Types.ObjectId };
  return { svc, credits, ws, open, pay, doc, plain, balance, row, payments, workspaces, checkout };
}

describe('PaymentsService', () => {
  it('adds a top-up once, however many times it is confirmed', async () => {
    const { svc, credits, pay, doc, balance } = await setup();
    const id = await pay({ kind: 'topup', pack: '1200' });
    const r1 = await svc.confirm(await doc(), id);
    const r2 = await svc.confirm(await doc(), id);
    expect([r1.status, r2.status]).toEqual(['paid', 'paid']);
    expect(await balance()).toBe(1300);
    expect(credits.entries.at(-1)?.reason).toBe('Bought 1,200 credits');
    const listed = await svc.list(await doc());
    expect(listed.items.map((i) => [i.item, i.amountCents, i.status])).toEqual([
      ['1,200 credits', 1000, 'paid'],
    ]);
    expect(listed.items[0]!.receiptUrl).toContain('sample-receipt');
  });

  it('Free → Personal for life with 2,000 credits; Free’s monthly credits stay', async () => {
    const { svc, pay, doc, plain, balance, open } = await setup();
    const r = await svc.confirm(await doc(), await pay({ kind: 'plan', plan: 'pro' }));
    expect(r).toMatchObject({ status: 'paid', plan: 'pro', credits: 2000, amountCents: 2000 });
    const ws = await plain();
    expect(ws.plan).toBe('pro');
    expect(ws.proUntil).toBeNull();
    expect(ws.planBoughtAt).toBeInstanceOf(Date);
    expect(await balance()).toBe(2100);
    // Buying it again is refused before any payment page opens.
    await expect(open({ kind: 'plan', plan: 'pro' })).rejects.toMatchObject({
      code: 'conflict',
      details: { reason: 'already_owned' },
    });
  });

  it('Personal → Plus costs the $30 difference and adds 5,500 credits', async () => {
    const { svc, pay, doc, plain, balance, row, checkout } = await setup();
    await svc.confirm(await doc(), await pay({ kind: 'plan', plan: 'pro' }));
    const id = await pay({ kind: 'plan', plan: 'plus' });
    expect((await checkout.retrieve(id)).amountCents).toBe(3000);
    const r = await svc.confirm(await doc(), id);
    expect(r).toMatchObject({ status: 'paid', plan: 'plus', credits: 5500 });
    expect((await plain()).plan).toBe('plus');
    expect(await balance()).toBe(100 + 2000 + 5500);
    expect((await row(id)).fromPlan).toBe('pro');
    const listed = await svc.list(await doc());
    expect(listed.items.map((i) => i.item)).toEqual(['Upgrade to Jack Plus', 'Jack Personal, plan for life']);
  });

  it('a second click goes back to the open checkout; “start over” closes it', async () => {
    const { open, row, checkout } = await setup();
    const a = await open({ kind: 'plan', plan: 'plus' });
    const b = await open({ kind: 'plan', plan: 'plus' });
    expect([a.reused, b.reused]).toEqual([false, true]);
    expect(b.id).toBe(a.id);
    const c = await open({ kind: 'plan', plan: 'plus' }, true);
    expect(c.reused).toBe(false);
    expect(c.id).not.toBe(a.id);
    expect((await row(a.id)).status).toBe('expired');
    expect((await checkout.retrieve(a.id)).open).toBe(false);
  });

  it('refunds a second payment for a plan they already have, at once', async () => {
    const { svc, open, doc, balance, row, checkout } = await setup();
    // Two tabs: both checkouts were opened while still on Free.
    const first = await open({ kind: 'plan', plan: 'pro' });
    const second = await open({ kind: 'plan', plan: 'pro' }, true);
    checkout.sessions.get(first.id)!.open = true; // the first tab is still on Stripe's page
    checkout.act(first.id, 'pay');
    checkout.act(second.id, 'pay');
    await svc.confirm(await doc(), first.id);
    const r = await svc.confirm(await doc(), second.id);
    expect(r.status).toBe('refunded');
    expect(r.note).toBe('You already had Jack Personal, so we refunded this payment.');
    expect(checkout.refunds).toEqual([checkout.sessions.get(second.id)!.paymentIntentId]);
    expect(await balance()).toBe(2100);
    expect((await row(second.id)).applied).toBe(false);
  });

  it('leaving Stripe without paying changes nothing and isn’t listed', async () => {
    const { svc, open, doc, plain, checkout } = await setup();
    const { id } = await open({ kind: 'plan', plan: 'pro' });
    expect(checkout.act(id, 'cancel')).toBe('http://app/settings/billing/plans?checkout=cancelled');
    expect(checkout.act(id, 'decline')).toBeNull();
    expect((await svc.confirm(await doc(), id)).status).toBe('pending');
    await checkout.expire(id);
    expect((await svc.confirm(await doc(), id)).status).toBe('unpaid');
    expect((await plain()).plan).toBe('free');
    expect((await svc.list(await doc())).items).toEqual([]);
  });

  it('a full refund of a plan goes back to the plan before and takes the unused credits', async () => {
    const { svc, pay, doc, plain, balance, row, credits, ws } = await setup();
    const pro = await pay({ kind: 'plan', plan: 'pro' });
    await svc.confirm(await doc(), pro);
    const plus = await pay({ kind: 'plan', plan: 'plus' });
    await svc.confirm(await doc(), plus);
    // Spend some, then the upgrade is refunded: back to Personal, 5,500 taken back where possible.
    const h = await credits.hold({ workspaceId: ws._id, amount: 3000 });
    await credits.settle({ holdId: h.holdId, actual: 3000 });
    const pi = (await row(plus)).paymentIntentId!;
    await svc.refunded({ paymentIntentId: pi, amountCents: 3000, refundedCents: 3000 });
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(0);
    expect((await row(plus)).status).toBe('refunded');
    expect((await svc.list(await doc())).items[0]).toMatchObject({ status: 'refunded' });
    // The same webhook again changes nothing.
    await svc.refunded({ paymentIntentId: pi, amountCents: 3000, refundedCents: 3000 });
    expect((await plain()).plan).toBe('pro');
  });

  it('a partial refund only notes it', async () => {
    const { svc, pay, doc, plain, balance, row } = await setup();
    const id = await pay({ kind: 'plan', plan: 'pro' });
    await svc.confirm(await doc(), id);
    await svc.refunded({
      paymentIntentId: (await row(id)).paymentIntentId!,
      amountCents: 2000,
      refundedCents: 500,
    });
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(2100);
    expect((await svc.list(await doc())).items[0]).toMatchObject({
      status: 'partly_refunded',
      note: '$5 of this payment was refunded.',
    });
  });

  it('a bank dispute pauses the plan; won gives it back, lost keeps it off', async () => {
    const { svc, pay, doc, plain, balance, row } = await setup();
    const id = await pay({ kind: 'plan', plan: 'pro' });
    await svc.confirm(await doc(), id);
    const pi = (await row(id)).paymentIntentId!;
    await svc.disputed({ paymentIntentId: pi, disputeId: 'dp_1', state: 'open' });
    expect((await plain()).plan).toBe('free');
    expect(await balance()).toBe(100);
    expect((await svc.list(await doc())).items[0]!.status).toBe('disputed');
    // A late copy of the "paid" webhook doesn't undo the pause.
    await svc.fulfill(await (svc as unknown as { checkout: SampleCheckout }).checkout.retrieve(id));
    expect((await plain()).plan).toBe('free');
    await svc.disputed({ paymentIntentId: pi, disputeId: 'dp_1', state: 'won' });
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(2100);

    const id2 = await pay({ kind: 'plan', plan: 'plus' });
    await svc.confirm(await doc(), id2);
    const pi2 = (await row(id2)).paymentIntentId!;
    await svc.disputed({ paymentIntentId: pi2, disputeId: 'dp_2', state: 'open' });
    await svc.disputed({ paymentIntentId: pi2, disputeId: 'dp_2', state: 'lost' });
    expect((await plain()).plan).toBe('pro');
    expect((await row(id2)).status).toBe('refunded');
  });

  it('a payment that fails after Stripe said OK is listed as failed', async () => {
    const { svc, open, doc } = await setup();
    const { id } = await open({ kind: 'topup', pack: '500' });
    await svc.ended(id, 'failed');
    const items = (await svc.list(await doc())).items;
    expect(items[0]).toMatchObject({
      status: 'failed',
      note: 'Your bank turned it down. Nothing was charged.',
    });
  });

  it('puts back the end date of old monthly plans (they end after the month paid for)', async () => {
    const { svc, workspaces, payments } = await setup();
    const day = 86_400_000;
    const now = new Date('2026-12-08T12:00:00Z');
    const make = async (name: string, plan: string, extra: object = {}) =>
      (
        (await workspaces.create({
          name,
          ownerUserId: name,
          plan,
          proUntil: null,
          periodEnd: now,
          ...extra,
        })) as {
          _id: Types.ObjectId;
        }
      )._id;
    const pay = (workspaceId: Types.ObjectId, at: Date, more: object = {}) =>
      payments.create({
        workspaceId,
        sessionId: `cs_test_${workspaceId}${at.getTime()}`,
        kind: 'plan',
        product: 'pro',
        amountCents: 2000,
        status: 'paid',
        paidAt: at,
        ...more,
      });
    // Paid on 20 Nov: still has its month, until 20 Dec.
    const current = await make('current', 'pro');
    await pay(current, new Date('2026-11-20T09:00:00Z'));
    // Paid on 1 Oct: the month is over, back to Free.
    const over = await make('over', 'pro');
    await pay(over, new Date('2026-10-01T09:00:00Z'));
    // Paid twice in a row: two months from the first payment's date.
    const twice = await make('twice', 'pro');
    await pay(twice, new Date('2026-11-01T09:00:00Z'));
    await pay(twice, new Date(Date.parse('2026-11-01T09:00:00Z') + 10 * day));
    // Bought a plan for life since: left alone.
    const lifetime = await make('lifetime', 'pro', { planBoughtAt: now });
    await pay(lifetime, new Date('2026-10-01T09:00:00Z'));
    await pay(lifetime, now, { fromPlan: 'free' });

    expect(await svc.restoreMonthlyExpiry(now)).toBe(3);
    const get = async (id: Types.ObjectId) => (await workspaces.findById(id).lean()) as unknown as Workspace;
    expect(await get(current)).toMatchObject({ plan: 'pro', proUntil: new Date('2026-12-20T09:00:00Z') });
    expect(await get(over)).toMatchObject({ plan: 'free', proUntil: new Date('2026-11-01T09:00:00Z') });
    expect(await get(twice)).toMatchObject({ plan: 'pro', proUntil: new Date('2027-01-01T09:00:00Z') });
    expect(await get(lifetime)).toMatchObject({ plan: 'pro', proUntil: null });
    // Running it again changes nothing.
    expect(await svc.restoreMonthlyExpiry(now)).toBe(0);
  });

  it('someone on a Personal month paid the old way can keep Personal for life for the full $20', async () => {
    const { svc, workspaces, ws, pay, doc, plain, checkout, balance } = await setup();
    const until = new Date(Date.now() + 10 * 86_400_000);
    await workspaces.updateOne({ _id: ws._id }, { $set: { plan: 'pro', proUntil: until } });
    const id = await pay({ kind: 'plan', plan: 'pro' });
    expect((await checkout.retrieve(id)).amountCents).toBe(2000);
    const r = await svc.confirm(await doc(), id);
    expect(r).toMatchObject({ status: 'paid', plan: 'pro', credits: 2000 });
    expect(await plain()).toMatchObject({ plan: 'pro', proUntil: null });
    expect(await balance()).toBe(2100);
  });

  it('ignores a session whose amount does not match the price', async () => {
    const { svc, ws, balance } = await setup();
    await svc.fulfill({
      id: 'sample_x1234',
      paid: true,
      open: false,
      amountCents: 1,
      currency: 'usd',
      metadata: { workspaceId: ws._id.toHexString(), kind: 'plan', product: 'plus', fromPlan: 'pro' },
    });
    expect(await balance()).toBe(100);
  });

  it('comes back to the project it was paid from', async () => {
    const { svc, doc, checkout } = await setup();
    const r = await svc.start(await doc(), { id: 'u1' }, { kind: 'topup', pack: '500' }, 'http://app', {
      returnTo: '/apps/6750c0ffee0000000000abcd',
    });
    const s = checkout.sessions.get(r.url.split('/').pop()!)!;
    expect(s.successUrl).toContain('&return=%2Fapps%2F6750c0ffee0000000000abcd');
    expect(s.cancelUrl).toBe('http://app/apps/6750c0ffee0000000000abcd?checkout=cancelled');
  });

  it('refuses another workspace’s payment', async () => {
    const { svc, pay } = await setup();
    const id = await pay({ kind: 'topup', pack: '500' });
    const other = { _id: new Types.ObjectId() } as never;
    await expect(svc.confirm(other, id)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('Stripe webhook', () => {
  const secret = 'whsec_test_secret';
  const co = new StripeCheckout('sk_test_123', secret);
  const signed = (type: string, object: object) => {
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object } });
    return [Buffer.from(payload), Stripe.webhooks.generateTestHeaderString({ payload, secret })] as const;
  };

  it('accepts a signed checkout.session.completed and rejects a bad signature', () => {
    const [raw, header] = signed('checkout.session.completed', {
      id: 'cs_test_abc',
      object: 'checkout.session',
      payment_status: 'paid',
      status: 'complete',
      amount_total: 1000,
      currency: 'usd',
      customer: 'cus_1',
      payment_intent: 'pi_1',
      metadata: { workspaceId: 'w', kind: 'topup', product: '1200' },
    });
    expect(co.parseWebhook(raw, header)).toMatchObject({
      type: 'paid',
      session: { id: 'cs_test_abc', amountCents: 1000, customerId: 'cus_1', paymentIntentId: 'pi_1' },
    });
    expect(() => co.parseWebhook(raw, 't=1,v1=bad')).toThrow();
  });

  it('reads refunds, disputes and late failures', () => {
    expect(
      co.parseWebhook(
        ...signed('charge.refunded', {
          id: 'ch_1',
          object: 'charge',
          payment_intent: 'pi_1',
          amount: 2000,
          amount_refunded: 2000,
        }),
      ),
    ).toEqual({
      type: 'refunded',
      refund: { paymentIntentId: 'pi_1', amountCents: 2000, refundedCents: 2000 },
    });
    expect(
      co.parseWebhook(
        ...signed('charge.dispute.created', {
          id: 'dp_1',
          object: 'dispute',
          payment_intent: 'pi_1',
          status: 'needs_response',
        }),
      ),
    ).toMatchObject({
      dispute: { state: 'open', disputeId: 'dp_1' },
    });
    expect(
      co.parseWebhook(
        ...signed('charge.dispute.closed', {
          id: 'dp_1',
          object: 'dispute',
          payment_intent: 'pi_1',
          status: 'lost',
        }),
      ),
    ).toMatchObject({
      dispute: { state: 'lost' },
    });
    expect(
      co.parseWebhook(
        ...signed('checkout.session.async_payment_failed', { id: 'cs_test_x', object: 'checkout.session' }),
      ),
    ).toEqual({
      type: 'failed',
      sessionId: 'cs_test_x',
    });
  });
});
