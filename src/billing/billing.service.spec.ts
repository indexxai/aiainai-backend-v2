import { Types, type Model } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { CreditEntrySchema, type CreditEntry } from '../credits/credit.schema.js';
import type { CreditsService } from '../credits/credits.service.js';
import { UsageEventSchema, type UsageEvent } from '../database/schemas/usage-event.schema.js';
import { FakeCredits } from '../testing/fake-credits.js';
import { modelsService, seedRows } from '../testing/fake-models.js';
import { MemoryModel } from '../testing/memory-model.js';
import { BillingService } from './billing.service.js';
import { SampleCheckout, type Checkout } from './checkout.js';
import { IndexxPayCheckout } from './indexxPayCheckout.js';

async function setup(checkout: Checkout = new SampleCheckout()) {
  const usage = new MemoryModel('UsageEvent', UsageEventSchema);
  const ledger = new MemoryModel('CreditEntry', CreditEntrySchema);
  const credits = new FakeCredits(0, ledger);
  const svc = new BillingService(
    credits as unknown as CreditsService,
    modelsService(seedRows(), {}),
    usage as unknown as Model<UsageEvent>,
    ledger as unknown as Model<CreditEntry>,
    checkout,
  );
  const ws = {
    _id: new Types.ObjectId(),
    plan: 'free' as const,
    periodStart: new Date(Date.now() - 86_400_000),
    periodEnd: new Date(Date.now() + 29 * 86_400_000),
  };
  await credits.grant({ workspaceId: ws._id, amount: 100, key: 'g', reason: 'Jack Free monthly credits' });
  await new Promise((r) => setTimeout(r, 2));
  const use = (tool: string, credits: number, outcome = 'ok', at = new Date()) =>
    usage.create({
      workspaceId: ws._id,
      userId: 'u',
      tool,
      modelKey: 'claude-sonnet',
      provider: 'Anthropic',
      credits,
      outcome,
      createdAt: at,
    });
  return { svc, ws, use };
}

describe('BillingService', () => {
  it('sums credits by tool for this period only', async () => {
    const { svc, ws, use } = await setup();
    await use('chat', 2);
    await use('chat', 1, 'stopped');
    await use('docs', 6);
    await use('chat', 0, 'failed');
    await use('chat', 50, 'ok', new Date(Date.now() - 40 * 86_400_000)); // last period
    const s = await svc.summary(ws);
    expect(s.byTool).toEqual([
      { tool: 'docs', label: 'AI Docs', credits: 6 },
      { tool: 'chat', label: 'AI Chat', credits: 3 },
    ]);
    expect(s.usedThisPeriod).toBe(9);
    expect(s.plan).toMatchObject({ key: 'free', label: 'Jack Free', monthlyCredits: 100 });
    expect(s.storage.limitBytes).toBeGreaterThan(0);
    expect(s.checkoutProvider).toBe('stripe');
  });

  it('says indexx Pay takes the payment when its checkout is in use', async () => {
    const { svc, ws } = await setup(new IndexxPayCheckout('ipk_test', 'whsec_test', 'https://pay.example'));
    expect((await svc.summary(ws)).checkoutProvider).toBe('indexx_pay');
  });

  it('lists usage and credits added, newest first, with plain statuses', async () => {
    const { svc, ws, use } = await setup();
    await use('chat', 2, 'ok', new Date(Date.now() + 1000));
    await use('docs', 0, 'failed', new Date(Date.now() + 2000));
    const h = await svc.history(ws);
    expect(h.items.map((i) => [i.activity, i.status, i.credits])).toEqual([
      ['AI Docs · Claude Sonnet', 'failed', 0],
      ['AI Chat · Claude Sonnet', 'charged', -2],
      ['Jack Free monthly credits', 'added', 100],
    ]);
    expect(h.nextCursor).toBeNull();
  });
});

describe('BillingService: plans that renew', () => {
  const gw = () =>
    new IndexxPayCheckout(
      'ipk',
      'whsec',
      'https://test.api.v1.indexx.ai',
      (async () => new Response('{}')) as unknown as typeof fetch,
    );

  it('offers subscriptions only when indexx Pay takes the payments', async () => {
    expect((await (await setup()).svc.summary((await setup()).ws)).subscriptions).toBe(false);
    const { svc, ws } = await setup(gw());
    expect((await svc.summary(ws)).subscriptions).toBe(true);
  });

  it('shows the live subscription: renews on, ends on, or payment due', async () => {
    const { svc, ws } = await setup(gw());
    const end = new Date('2027-01-16T09:00:00Z');
    const base = {
      id: 'ipsub_a',
      planKey: 'plus-year',
      provider: 'stripe',
      currentPeriodEnd: end,
      pastDueSince: null,
    };
    const show = async (s: Record<string, unknown>) =>
      (await svc.summary({ ...ws, subscription: { ...base, ...s } } as never)).subscription;
    expect(await show({ status: 'active', cancelAtPeriodEnd: false })).toEqual({
      status: 'active',
      plan: 'plus',
      interval: 'year',
      renewsOn: end.toISOString(),
      endsOn: null,
      paymentDue: false,
    });
    expect(await show({ status: 'cancelled', cancelAtPeriodEnd: true })).toMatchObject({
      renewsOn: null,
      endsOn: end.toISOString(),
    });
    expect(await show({ status: 'past_due', cancelAtPeriodEnd: false })).toMatchObject({ paymentDue: true });
    expect(await show({ status: 'incomplete', cancelAtPeriodEnd: false })).toBeNull();
    expect(await show({ status: 'ended', cancelAtPeriodEnd: false })).toBeNull();
  });
});
