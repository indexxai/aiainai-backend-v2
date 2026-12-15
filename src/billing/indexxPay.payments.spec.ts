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
import { PACK_IDS, PLAN_PRICES, TOPUP_PACKS } from './payments.logic.js';
import { PaymentsService } from './payments.service.js';

const SECRET = 'whsec_jack_test';

interface Order {
  orderId: string;
  merchantOrderRef: string;
  status: string;
  amountCents: number;
  currency: string;
  checkoutUrl: string;
  processing: { method: string; since: string } | null;
  refundedCents: number;
  metadata: Record<string, string>;
}

/** indexx Pay in memory: orders by our reference, a shopper paying, signed messages. */
function fakeIndexxPay() {
  const orders = new Map<string, Order>();
  let n = 0;
  const reply = (status: number, data: unknown) => new Response(JSON.stringify({ status, data }), { status });
  const fetcher = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v1/inex/indexxpay/v2', '');
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (init.method === 'POST' && path === '/orders') {
      const orderId = `ipo_${++n}`;
      const o: Order = {
        orderId,
        merchantOrderRef: body.merchantOrderRef,
        status: 'open',
        amountCents: body.amountCents,
        currency: 'usd',
        checkoutUrl: `https://test.pay.indexx.ai/checkout/${orderId}`,
        processing: null,
        refundedCents: 0,
        metadata: body.metadata,
      };
      orders.set(o.merchantOrderRef, o);
      return reply(200, o);
    }
    const get = /^\/orders\/([^/]+)$/.exec(path);
    if (get) return orders.has(get[1]) ? reply(200, orders.get(get[1])) : reply(404, { code: 'not_found' });
    const cancel = /^\/checkout\/([^/]+)\/cancel$/.exec(path);
    if (cancel) {
      const o = [...orders.values()].find((x) => x.orderId === cancel[1])!;
      if (o.processing) return reply(409, { code: 'payment_processing' });
      if (o.status === 'open') o.status = 'cancelled';
      return reply(200, {});
    }
    const refund = /^\/orders\/([^/]+)\/refunds$/.exec(path);
    if (refund) {
      const o = orders.get(refund[1])!;
      if (o.status !== 'paid') return reply(409, { code: 'order_not_paid' });
      o.status = 'refunded';
      o.refundedCents = o.amountCents;
      return reply(200, { refund: {}, order: o });
    }
    return reply(404, { code: 'not_found' });
  }) as unknown as typeof fetch;

  const message = (type: string, o: Order) => {
    const raw = Buffer.from(JSON.stringify({ id: 'evt', type, data: { order: o } }));
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', SECRET).update(`${t}.`).update(raw).digest('hex');
    return { raw, signature: `t=${t},v1=${v1}` };
  };
  return {
    orders,
    checkout: new IndexxPayCheckout('ipk_jack_test', SECRET, 'https://test.api.v1.indexx.ai', fetcher),
    /** The shopper pays: the order is paid and the signed "paid" message is returned. */
    pay(ref: string) {
      const o = orders.get(ref)!;
      o.status = 'paid';
      o.processing = null;
      return message('order.paid', o);
    },
    startBank(ref: string) {
      orders.get(ref)!.processing = { method: 'bank', since: new Date().toISOString() };
    },
    message,
  };
}

async function setup() {
  const workspaces = new MemoryModel('Workspace', WorkspaceSchema);
  const payments = new MemoryModel('Payment', PaymentSchema);
  const credits = new FakeCredits(0);
  const gw = fakeIndexxPay();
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
    periodEnd: new Date(now.getTime() + 30 * 86_400_000),
  })) as { _id: Types.ObjectId };
  const doc = async () => (await workspaces.findById(ws._id).lean()) as never;
  const plain = async () => (await workspaces.findById(ws._id).lean()) as unknown as Workspace;
  const start = async (body: Parameters<PaymentsService['start']>[2], fresh = false) => {
    const r = await svc.start(await doc(), { id: 'u1', email: 'a@b.co' }, body, 'https://jack.app', {
      fresh,
    });
    const row = (await payments.findOne({ url: r.url }).lean()) as unknown as Payment;
    return { ...r, ref: row.sessionId };
  };
  const balance = async () => (await credits.balance(ws._id)).spendable;
  return { svc, gw, ws, doc, plain, start, balance, payments };
}

describe('Jack payments through indexx Pay', () => {
  it('a month of Personal: checkout on indexx Pay, plan and credits applied once on "paid"', async () => {
    const { svc, gw, start, plain, balance, doc } = await setup();
    const r = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    expect(r.url).toMatch(/^https:\/\/test\.pay\.indexx\.ai\/checkout\/ipo_/);
    expect(r.ref).toMatch(/^ipgw_/);
    expect(gw.orders.get(r.ref)!.amountCents).toBe(PLAN_PRICES.pro.month);

    const paid = gw.pay(r.ref);
    await svc.webhook(paid.raw, paid.signature);
    await svc.webhook(paid.raw, paid.signature); // indexx Pay retries: applied once
    expect((await plain()).plan).toBe('pro');
    expect(await balance()).toBe(PLAN_LIMITS.pro.monthlyCredits);
    expect((await svc.confirm(await doc(), r.ref)).status).toBe('paid');
  });

  it('a credit top-up is added once, by the message or by the return page', async () => {
    const { svc, gw, start, balance, doc } = await setup();
    const pack = PACK_IDS[0];
    const r = await start({ kind: 'topup', pack });
    expect(gw.orders.get(r.ref)!.amountCents).toBe(TOPUP_PACKS[pack].cents);
    const paid = gw.pay(r.ref);
    expect((await svc.confirm(await doc(), r.ref)).status).toBe('paid'); // back before the message
    await svc.webhook(paid.raw, paid.signature);
    expect(await balance()).toBe(TOPUP_PACKS[pack].credits);
  });

  it('a bank payment still clearing shows as pending, then applies when paid', async () => {
    const { svc, gw, start, plain, doc } = await setup();
    const r = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    gw.startBank(r.ref);
    const processing = gw.message('order.processing', gw.orders.get(r.ref)!);
    await svc.webhook(processing.raw, processing.signature);
    expect((await svc.confirm(await doc(), r.ref)).status).toBe('pending');
    expect((await plain()).plan).toBe('free');
    const paid = gw.pay(r.ref);
    await svc.webhook(paid.raw, paid.signature);
    expect((await plain()).plan).toBe('pro');
  });

  it('starting again closes the old unpaid checkout on indexx Pay', async () => {
    const { gw, start } = await setup();
    const first = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    const second = await start({ kind: 'plan', plan: 'pro', interval: 'month' }, true);
    expect(second.ref).not.toBe(first.ref);
    expect(gw.orders.get(first.ref)!.status).toBe('cancelled');
  });

  it('the same checkout is reused while it is open', async () => {
    const { start } = await setup();
    const first = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    const again = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    expect(again).toMatchObject({ reused: true, url: first.url });
  });

  it('a "paid" message for a different amount is not applied', async () => {
    const { svc, gw, start, plain } = await setup();
    const r = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    const o = gw.orders.get(r.ref)!;
    o.amountCents = 1;
    const paid = gw.pay(r.ref);
    await svc.webhook(paid.raw, paid.signature);
    expect((await plain()).plan).toBe('free');
  });

  it('a message with a bad signature changes nothing', async () => {
    const { svc, gw, start, plain } = await setup();
    const r = await start({ kind: 'plan', plan: 'pro', interval: 'month' });
    const paid = gw.pay(r.ref);
    await expect(svc.webhook(paid.raw, paid.signature.replace(/v1=./, 'v1=0'))).rejects.toThrow();
    expect((await plain()).plan).toBe('free');
  });
});
