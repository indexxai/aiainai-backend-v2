import Stripe from 'stripe';
import { Types, type Model } from 'mongoose';
import { describe, expect, it } from 'vitest';
import type { CreditsService } from '../credits/credits.service.js';
import { PaymentSchema, type Payment } from '../database/schemas/payment.schema.js';
import { WorkspaceSchema, type Workspace } from '../database/schemas/workspace.schema.js';
import { FakeCredits } from '../testing/fake-credits.js';
import { MemoryModel } from '../testing/memory-model.js';
import { SampleCheckout, StripeCheckout } from './checkout.js';
import { monthlyPaidUntil, planForPeriod, planOffers, quotePlan } from './payments.logic.js';
import { monthsAfter } from '../plans/plans.config.js';
import { PaymentsService } from './payments.service.js';

const DAY = 86_400_000;
const NOW = new Date('2026-12-08T12:00:00Z');
const free = {
  plan: 'free' as const,
  proUntil: null,
  periodStart: NOW,
  periodEnd: new Date(NOW.getTime() + 30 * DAY),
};
/** On a paid plan with `left` days of a 30-day month (and of the term) to go. */
const on = (plan: 'pro' | 'plus', left: number, interval: 'month' | 'year' = 'month', termLeft = left) => ({
  plan,
  planInterval: interval,
  proUntil: new Date(NOW.getTime() + termLeft * DAY),
  periodStart: new Date(NOW.getTime() - (30 - left) * DAY),
  periodEnd: new Date(NOW.getTime() + left * DAY),
});

describe('plan prices (logic)', () => {
  it('a month or a year from Free, starting today', () => {
    expect(quotePlan(free, 'pro', 'month', NOW)).toMatchObject({
      kind: 'buy',
      cents: 2000,
      credits: 2000,
      until: new Date('2027-01-08T12:00:00Z'),
    });
    expect(quotePlan(free, 'pro', 'year', NOW)).toMatchObject({ kind: 'buy', cents: 20000, credits: 2000 });
    expect(quotePlan(free, 'plus', 'month', NOW)).toMatchObject({ cents: 5000, credits: 7500 });
    expect(quotePlan(free, 'plus', 'year', NOW)).toMatchObject({
      cents: 50000,
      until: new Date('2027-12-08T12:00:00Z'),
    });
    // A plan that ran out counts as Free.
    expect(quotePlan(on('pro', -1), 'pro', 'month', NOW)).toMatchObject({ kind: 'buy', cents: 2000 });
  });

  it('paying again on the same plan adds a term after the one paid for', () => {
    expect(quotePlan(on('pro', 10), 'pro', 'month', NOW)).toMatchObject({
      kind: 'renew',
      cents: 2000,
      credits: 0,
      until: new Date('2027-01-18T12:00:00Z'),
    });
    expect(quotePlan(on('pro', 10), 'pro', 'year', NOW)).toMatchObject({ kind: 'renew', cents: 20000 });
  });

  it('Personal → Plus pays the difference for the time left, on the same term', () => {
    // Half a month left: half of the $30 a month difference, half of the 5,500 extra credits.
    expect(quotePlan(on('pro', 15), 'plus', 'month', NOW)).toMatchObject({
      kind: 'upgrade',
      interval: 'month',
      cents: 1500,
      credits: 2750,
      until: new Date(NOW.getTime() + 15 * DAY),
    });
    // A year of Personal with 73 days left: $300 a year difference × 73/365 = $60.
    expect(quotePlan(on('pro', 15, 'year', 73), 'plus', 'year', NOW)).toMatchObject({
      kind: 'upgrade',
      interval: 'year',
      cents: 6000,
    });
    // Almost nothing left still costs $1 (the least Stripe takes).
    expect(quotePlan(on('pro', 0.01), 'plus', 'month', NOW)!.cents).toBe(100);
  });

  it('can’t buy less than they have, or pay for a plan given by hand', () => {
    expect(quotePlan(on('plus', 10), 'pro', 'month', NOW)).toBeNull();
    expect(quotePlan({ ...on('plus', 10), proUntil: null }, 'plus', 'month', NOW)).toBeNull();
    expect(planOffers(on('plus', 10), NOW).map((o) => `${o.plan}/${o.interval}/${o.kind}`)).toEqual([
      'plus/month/renew',
      'plus/year/renew',
    ]);
    expect(planOffers(on('pro', 10), NOW).map((o) => `${o.plan}/${o.interval}/${o.kind}`)).toEqual([
      'pro/month/renew',
      'pro/year/renew',
      'plus/month/upgrade',
    ]);
    expect(planOffers(free, NOW)).toHaveLength(4);
  });

  it('works out when an old monthly plan ends from its payments', () => {
    expect(monthlyPaidUntil([])).toBeNull();
    expect(monthlyPaidUntil([new Date('2026-01-31T00:00:00Z')])).toEqual(new Date('2026-02-28T00:00:00Z'));
    // A second payment after the first month ended starts a new month from its own date.
    expect(monthlyPaidUntil([new Date('2026-01-10T00:00:00Z'), new Date('2026-03-05T00:00:00Z')])).toEqual(
      new Date('2026-04-05T00:00:00Z'),
    );
  });

  it('a paid plan ends when what was paid for ends; one given by hand stays', () => {
    const later = new Date('2030-01-01T00:00:00Z');
    expect(planForPeriod({ plan: 'plus', proUntil: null }, later)).toBe('plus');
    expect(planForPeriod({ plan: 'pro', proUntil: new Date('2026-01-01T00:00:00Z') }, later)).toBe('free');
    expect(planForPeriod({ plan: 'pro', proUntil: new Date('2031-01-01T00:00:00Z') }, later)).toBe('pro');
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

  it('Free → a month of Personal: 2,000 credits now, and it ends a month later', async () => {
    const { svc, pay, doc, plain, balance, open } = await setup();
    const before = Date.now();
    const r = await svc.confirm(await doc(), await pay({ kind: 'plan', plan: 'pro', interval: 'month' }));
    expect(r).toMatchObject({ status: 'paid', plan: 'pro', credits: 2000, amountCents: 2000 });
    const ws = await plain();
    expect(ws).toMatchObject({ plan: 'pro', planInterval: 'month' });
    const until = ws.proUntil!.getTime();
    expect(until).toBeGreaterThanOrEqual(monthsAfter(new Date(before), 1).getTime());
    expect(until).toBeLessThan(monthsAfter(new Date(before + 60_000), 1).getTime());
    // The month of credits starts today too.
    expect(ws.periodEnd.getTime()).toBe(until);
    // Free's leftovers end with Free's month, as at every reset.
    expect(await balance()).toBe(2000);
    // Personal can't be bought while on Plus; Personal again is one more month.
    const again = await open({ kind: 'plan', plan: 'pro', interval: 'month' });
    expect(again.reused).toBe(false);
  });

  it('paying again adds a month or a year after the one paid for, with no credits now', async () => {
    const { svc, pay, doc, plain, balance, checkout } = await setup();
    await svc.confirm(await doc(), await pay({ kind: 'plan', plan: 'pro', interval: 'month' }));
    const first = (await plain()).proUntil!;
    const month = await pay({ kind: 'plan', plan: 'pro', interval: 'month' });
    expect((await svc.confirm(await doc(), month)).credits).toBe(0);
    expect((await plain()).proUntil).toEqual(monthsAfter(first, 1));
    const year = await pay({ kind: 'plan', plan: 'pro', interval: 'year' });
    expect((await checkout.retrieve(year)).amountCents).toBe(20000);
    await svc.confirm(await doc(), year);
    expect(await plain()).toMatchObject({
      plan: 'pro',
      planInterval: 'year',
      proUntil: monthsAfter(first, 13),
    });
    expect(await balance()).toBe(2000);
    const listed = await svc.list(await doc());
    expect(listed.items.map((i) => i.item)).toEqual([
      'Jack Personal, 1 year more',
      'Jack Personal, 1 month more',
      'Jack Personal, 1 month',
    ]);
    // Each says until when it paid, and the credits each month.
    expect(listed.items[0]).toMatchObject({
      until: monthsAfter(first, 13).toISOString(),
      monthlyCredits: 2000,
    });
    expect(listed.items[2]!.until).toBe(first.toISOString());
  });

  it('Free → a year of Plus for $500, with 7,500 credits each month', async () => {
    const { svc, pay, doc, plain, balance, checkout } = await setup();
    const id = await pay({ kind: 'plan', plan: 'plus', interval: 'year' });
    const s = checkout.sessions.get(id)!;
    expect(s.amountCents).toBe(50000);
    expect(s.description).toContain('7,500 credits now and every month, until');
    await svc.confirm(await doc(), id);
    const ws = await plain();
    expect(ws).toMatchObject({ plan: 'plus', planInterval: 'year' });
    expect(ws.proUntil).toEqual(monthsAfter(ws.planBoughtAt!, 12));
    expect(await balance()).toBe(7500);
    // Personal is part of Plus: not for sale now.
    await expect(
      svc.start(await doc(), { id: 'u1' }, { kind: 'plan', plan: 'pro', interval: 'month' }, 'http://app'),
    ).rejects.toMatchObject({ code: 'conflict', details: { reason: 'already_owned' } });
  });

  it('Personal → Plus pays the difference for the time left and adds that part of the credits', async () => {
    const { svc, pay, doc, plain, balance, row, checkout, workspaces, ws } = await setup();
    await svc.confirm(await doc(), await pay({ kind: 'plan', plan: 'pro', interval: 'month' }));
    // Half the month (and the plan) left.
    const now = Date.now();
    const end = new Date(now + 15 * DAY);
    await workspaces.updateOne(
      { _id: ws._id },
      { $set: { proUntil: end, periodStart: new Date(now - 15 * DAY), periodEnd: end } },
    );
    const id = await pay({ kind: 'plan', plan: 'plus', interval: 'month' });
    expect((await checkout.retrieve(id)).amountCents).toBe(1500);
    const r = await svc.confirm(await doc(), id);
    expect(r).toMatchObject({ status: 'paid', plan: 'plus', credits: 2750 });
    // Same end date: Plus until Personal would have ended.
    expect(await plain()).toMatchObject({ plan: 'plus', proUntil: end, planInterval: 'month' });
    expect(await balance()).toBe(2000 + 2750);
    expect(await row(id)).toMatchObject({ fromPlan: 'pro', planKind: 'upgrade', appliedAs: 'upgrade' });
    expect((await svc.list(await doc())).items[0]!.item).toBe('Upgrade to Jack Plus');
  });

  it('a second click goes back to the open checkout; “start over” closes it', async () => {
    const { open, row, checkout } = await setup();
    const body = { kind: 'plan', plan: 'plus', interval: 'month' } as const;
    const a = await open(body);
    const b = await open(body);
    expect([a.reused, b.reused]).toEqual([false, true]);
    expect(b.id).toBe(a.id);
    // A year is a different thing to pay for.
    expect((await open({ ...body, interval: 'year' })).reused).toBe(false);
    const c = await open(body, true);
    expect(c.reused).toBe(false);
    expect(c.id).not.toBe(a.id);
    expect((await row(a.id)).status).toBe('expired');
    expect((await checkout.retrieve(a.id)).open).toBe(false);
  });

  it('two tabs paying for a month each: the second adds a month; a stale upgrade is refunded', async () => {
    const { svc, open, doc, balance, row, checkout, plain, pay } = await setup();
    const body = { kind: 'plan', plan: 'pro', interval: 'month' } as const;
    const first = await open(body);
    const second = await open(body, true);
    checkout.sessions.get(first.id)!.open = true; // the first tab is still on Stripe's page
    checkout.act(first.id, 'pay');
    checkout.act(second.id, 'pay');
    await svc.confirm(await doc(), first.id);
    const until = (await plain()).proUntil!;
    expect((await svc.confirm(await doc(), second.id)).status).toBe('paid');
    expect((await plain()).proUntil).toEqual(monthsAfter(until, 1));
    expect(await balance()).toBe(2000);

    // An upgrade quoted for a term that has since been extended: refunded at once.
    const up = await open({ kind: 'plan', plan: 'plus', interval: 'month' });
    await svc.confirm(await doc(), await pay(body));
    checkout.act(up.id, 'pay');
    const r = await svc.confirm(await doc(), up.id);
    expect(r.status).toBe('refunded');
    expect(r.note).toBe('Your plan changed while you were paying, so we refunded this payment.');
    expect(checkout.refunds).toEqual([checkout.sessions.get(up.id)!.paymentIntentId]);
    expect((await row(up.id)).applied).toBe(false);
    expect((await plain()).plan).toBe('pro');
  });

  it('leaving Stripe without paying changes nothing and isn’t listed', async () => {
    const { svc, open, doc, plain, checkout } = await setup();
    const { id } = await open({ kind: 'plan', plan: 'pro', interval: 'month' });
    expect(checkout.act(id, 'cancel')).toBe('http://app/settings/billing/plans?checkout=cancelled');
    expect(checkout.act(id, 'decline')).toBeNull();
    expect((await svc.confirm(await doc(), id)).status).toBe('pending');
    await checkout.expire(id);
    expect((await svc.confirm(await doc(), id)).status).toBe('unpaid');
    expect((await plain()).plan).toBe('free');
    expect((await svc.list(await doc())).items).toEqual([]);
  });

  it('refunds take back what each payment gave', async () => {
    const { svc, pay, doc, plain, balance, row, credits, ws } = await setup();
    const pro = await pay({ kind: 'plan', plan: 'pro', interval: 'month' });
    await svc.confirm(await doc(), pro);
    const first = (await plain()).proUntil!;
    const more = await pay({ kind: 'plan', plan: 'pro', interval: 'year' });
    await svc.confirm(await doc(), more);
    const plus = await pay({ kind: 'plan', plan: 'plus', interval: 'year' });
    const plusCents = (await row(plus)).amountCents;
    await svc.confirm(await doc(), plus);
    const upgraded = await balance();
    expect(upgraded).toBeGreaterThan(2000);
    const refund = async (id: string) => {
      const p = await row(id);
      await svc.refunded({
        paymentIntentId: p.paymentIntentId!,
        amountCents: p.amountCents,
        refundedCents: p.amountCents,
      });
    };
    // The upgrade: back to Personal, its extra credits taken back.
    await refund(plus);
    expect(await plain()).toMatchObject({ plan: 'pro', proUntil: monthsAfter(first, 12) });
    expect(await balance()).toBe(2000);
    expect((await row(plus)).status).toBe('refunded');
    expect(plusCents).toBeGreaterThan(0);
    // The extra year comes off the end.
    await refund(more);
    expect(await plain()).toMatchObject({ plan: 'pro', proUntil: first });
    // The first month: nothing paid left, back to Free; this month's plan credits end.
    const h = await credits.hold({ workspaceId: ws._id, amount: 500 });
    await credits.settle({ holdId: h.holdId, actual: 500 });
    await refund(pro);
    expect((await plain()).plan).toBe('free');
    expect(await balance()).toBe(0);
    // The same webhook again changes nothing.
    await refund(pro);
    expect((await plain()).plan).toBe('free');
    expect((await svc.list(await doc())).items.map((i) => i.status)).toEqual([
      'refunded',
      'refunded',
      'refunded',
    ]);
  });

  it('a partial refund only notes it', async () => {
    const { svc, pay, doc, plain, balance, row } = await setup();
    const id = await pay({ kind: 'plan', plan: 'pro', interval: 'month' });
    await svc.confirm(await doc(), id);
    await svc.refunded({
      paymentIntentId: (await row(id)).paymentIntentId!,
      amountCents: 2000,
      refundedCents: 500,
    });
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(2000);
    expect((await svc.list(await doc())).items[0]).toMatchObject({
      status: 'partly_refunded',
      note: '$5 of this payment was refunded.',
    });
  });

  it('a bank dispute pauses the plan; won gives it back, lost keeps it off', async () => {
    const { svc, pay, doc, plain, balance, row } = await setup();
    const id = await pay({ kind: 'plan', plan: 'pro', interval: 'month' });
    await svc.confirm(await doc(), id);
    const pi = (await row(id)).paymentIntentId!;
    await svc.disputed({ paymentIntentId: pi, disputeId: 'dp_1', state: 'open' });
    expect((await plain()).plan).toBe('free');
    expect(await balance()).toBe(0);
    expect((await svc.list(await doc())).items[0]!.status).toBe('disputed');
    // A late copy of the "paid" webhook doesn't undo the pause.
    await svc.fulfill(await (svc as unknown as { checkout: SampleCheckout }).checkout.retrieve(id));
    expect((await plain()).plan).toBe('free');
    await svc.disputed({ paymentIntentId: pi, disputeId: 'dp_1', state: 'won' });
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(2000);

    const id2 = await pay({ kind: 'plan', plan: 'plus', interval: 'month' });
    await svc.confirm(await doc(), id2);
    expect((await plain()).plan).toBe('plus');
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

  it('plans bought for life (sold briefly) become a month from the day they were bought', async () => {
    const { svc, workspaces } = await setup();
    const bought = new Date('2026-12-01T10:00:00Z');
    const a = (await workspaces.create({
      name: 'a',
      ownerUserId: 'a',
      plan: 'plus',
      proUntil: null,
      planBoughtAt: bought,
    })) as { _id: Types.ObjectId };
    // Given by hand (no purchase date): left alone.
    const b = (await workspaces.create({ name: 'b', ownerUserId: 'b', plan: 'pro', proUntil: null })) as {
      _id: Types.ObjectId;
    };
    expect(await svc.endLifetimePlans()).toBe(1);
    const get = async (id: Types.ObjectId) => (await workspaces.findById(id).lean()) as unknown as Workspace;
    expect(await get(a._id)).toMatchObject({
      plan: 'plus',
      planInterval: 'month',
      proUntil: new Date('2027-01-01T10:00:00Z'),
    });
    expect(await get(b._id)).toMatchObject({ plan: 'pro', proUntil: null });
    expect(await svc.endLifetimePlans()).toBe(0);
  });

  it('someone on a Personal month paid the old way can pay for another month', async () => {
    const { svc, workspaces, ws, pay, doc, plain, checkout, balance } = await setup();
    const until = new Date(Date.now() + 10 * 86_400_000);
    await workspaces.updateOne({ _id: ws._id }, { $set: { plan: 'pro', proUntil: until } });
    const id = await pay({ kind: 'plan', plan: 'pro', interval: 'month' });
    expect((await checkout.retrieve(id)).amountCents).toBe(2000);
    const r = await svc.confirm(await doc(), id);
    expect(r).toMatchObject({ status: 'paid', plan: 'pro', credits: 0 });
    expect(await plain()).toMatchObject({ plan: 'pro', proUntil: monthsAfter(until, 1) });
    expect(await balance()).toBe(100);
  });

  it('ignores a session whose amount does not match the price', async () => {
    const { svc, ws, balance, workspaces } = await setup();
    await svc.fulfill({
      id: 'sample_x1234',
      paid: true,
      open: false,
      amountCents: 1,
      currency: 'usd',
      metadata: {
        workspaceId: ws._id.toHexString(),
        kind: 'plan',
        product: 'plus',
        fromPlan: 'free',
        interval: 'month',
        planKind: 'buy',
        cents: '1',
      },
    });
    expect(await balance()).toBe(100);
    expect((await workspaces.findById(ws._id).lean())?.plan).toBe('free');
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
