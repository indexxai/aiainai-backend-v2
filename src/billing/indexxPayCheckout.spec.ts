import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { IndexxPayCheckout, IndexxPayError, IndexxPaySignatureError } from './indexxPayCheckout.js';

const SECRET = 'whsec_test_secret';

type Call = { url: string; method: string; body?: any; auth?: string | null };

/** A stand-in for indexx Pay: answers each call from `routes` and records what was sent. */
function gateway(routes: Record<string, (c: Call) => { status?: number; data: unknown }>) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v1/inex/indexxpay/v2', '');
    const headers = init.headers as Record<string, string>;
    const call: Call = {
      url: path,
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.Authorization ?? null,
    };
    calls.push(call);
    const route = routes[`${call.method} ${path}`];
    if (!route)
      return new Response(JSON.stringify({ data: { code: 'not_found', message: 'Not found' } }), {
        status: 404,
      });
    const { status = 200, data } = route(call);
    return new Response(JSON.stringify({ status, data }), { status });
  }) as unknown as typeof fetch;
  return { calls, checkout: new IndexxPayCheckout('ipk_test_key', SECRET, 'https://pay.example/', fetcher) };
}

const order = (over: Record<string, unknown> = {}) => ({
  orderId: 'ipo_abc',
  merchantOrderRef: 'ipgw_ref1',
  status: 'open',
  amountCents: 2000,
  currency: 'usd',
  checkoutUrl: 'https://test.pay.indexx.ai/checkout/ipo_abc',
  processing: null,
  refundedCents: 0,
  metadata: { workspaceId: 'w1', kind: 'plan', product: 'pro' },
  ...over,
});

function signed(body: unknown, at = Math.floor(Date.now() / 1000), secret = SECRET) {
  const raw = Buffer.from(JSON.stringify(body));
  const v1 = createHmac('sha256', secret).update(`${at}.`).update(raw).digest('hex');
  return { raw, signature: `t=${at},v1=${v1}` };
}

describe('IndexxPayCheckout', () => {
  it('creates an order with our own reference, also put in the return address', async () => {
    const { calls, checkout } = gateway({ 'POST /orders': () => ({ data: order() }) });
    const out = await checkout.create({
      name: 'Jack Personal, 1 month',
      description: 'A month of Jack Personal.',
      amountCents: 2000,
      email: 'buyer@example.test',
      metadata: { workspaceId: 'w1' },
      successUrl: 'https://jack.example/settings/billing/paid?checkout={CHECKOUT_SESSION_ID}',
      cancelUrl: 'https://jack.example/settings/billing?checkout=cancelled',
    });
    expect(out.id).toMatch(/^ipgw_[a-f0-9]{32}$/);
    expect(out.url).toBe('https://test.pay.indexx.ai/checkout/ipo_abc');
    const sent = calls[0];
    expect(sent.auth).toBe('Bearer ipk_test_key');
    expect(sent.body.merchantOrderRef).toBe(out.id);
    expect(sent.body.successUrl).toBe(`https://jack.example/settings/billing/paid?checkout=${out.id}`);
    expect(sent.body.amountCents).toBe(2000);
    expect(sent.body.lineItems).toEqual([
      { name: 'Jack Personal, 1 month', quantity: 1, unitAmountCents: 2000 },
    ]);
    expect(sent.body.metadata).toEqual({ workspaceId: 'w1' });
  });

  it('reads an order as a checkout: paid, open, or a bank payment still clearing (open)', async () => {
    const { checkout } = gateway({
      'GET /orders/ipgw_paid': () => ({ data: order({ merchantOrderRef: 'ipgw_paid', status: 'paid' }) }),
      'GET /orders/ipgw_bank': () => ({
        data: order({
          merchantOrderRef: 'ipgw_bank',
          processing: { method: 'bank', since: '2026-12-15T12:00:00Z' },
        }),
      }),
      'GET /orders/ipgw_gone': () => ({ data: order({ merchantOrderRef: 'ipgw_gone', status: 'expired' }) }),
    });
    const paid = await checkout.retrieve('ipgw_paid');
    expect(paid).toMatchObject({
      id: 'ipgw_paid',
      paid: true,
      open: false,
      amountCents: 2000,
      paymentIntentId: 'ipgw_paid',
    });
    expect(paid.metadata.workspaceId).toBe('w1');
    expect(await checkout.retrieve('ipgw_bank')).toMatchObject({ paid: false, open: true });
    expect(await checkout.retrieve('ipgw_gone')).toMatchObject({ paid: false, open: false });
  });

  it('closes an unpaid checkout, but leaves one with a bank payment on its way', async () => {
    const open = gateway({
      'GET /orders/ipgw_ref1': () => ({ data: order() }),
      'POST /checkout/ipo_abc/cancel': () => ({ data: {} }),
    });
    await open.checkout.expire('ipgw_ref1');
    expect(open.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /orders/ipgw_ref1',
      'POST /checkout/ipo_abc/cancel',
    ]);
    expect(open.calls[1].auth).toBeNull();

    const bank = gateway({
      'GET /orders/ipgw_ref1': () => ({ data: order({ processing: { method: 'bank', since: 'x' } }) }),
    });
    await bank.checkout.expire('ipgw_ref1');
    expect(bank.calls).toHaveLength(1);
  });

  it('treats a payment started while closing as nothing to close', async () => {
    const { checkout } = gateway({
      'GET /orders/ipgw_ref1': () => ({ data: order() }),
      'POST /checkout/ipo_abc/cancel': () => ({
        status: 409,
        data: { code: 'payment_processing', message: 'on its way' },
      }),
    });
    await expect(checkout.expire('ipgw_ref1')).resolves.toBeUndefined();
  });

  it('refunds once: a second refund of a refunded order does nothing', async () => {
    let refunded = false;
    const { calls, checkout } = gateway({
      'POST /orders/ipgw_ref1/refunds': () => {
        if (refunded) return { status: 409, data: { code: 'order_not_paid', message: 'refunded' } };
        refunded = true;
        return { data: { refund: {}, order: order({ status: 'refunded' }) } };
      },
      'GET /orders/ipgw_ref1': () => ({ data: order({ status: refunded ? 'refunded' : 'paid' }) }),
    });
    await checkout.refund('ipgw_ref1', 'k1');
    await checkout.refund('ipgw_ref1', 'k1');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('passes on a refund that indexx Pay refuses for another reason', async () => {
    const { checkout } = gateway({
      'POST /orders/ipgw_ref1/refunds': () => ({
        status: 409,
        data: { code: 'order_not_paid', message: 'open' },
      }),
      'GET /orders/ipgw_ref1': () => ({ data: order({ status: 'open' }) }),
    });
    await expect(checkout.refund('ipgw_ref1', 'k1')).rejects.toBeInstanceOf(IndexxPayError);
  });

  it('reads signed messages: paid, refunded, cancelled; a bank payment starting is ignored', () => {
    const { checkout } = gateway({});
    const paid = signed({ type: 'order.paid', data: { order: order({ status: 'paid' }) } });
    expect(checkout.parseWebhook(paid.raw, paid.signature)).toMatchObject({
      type: 'paid',
      session: { id: 'ipgw_ref1', paid: true, amountCents: 2000 },
    });
    const refunded = signed({
      type: 'order.refunded',
      data: { order: order({ status: 'refunded', refundedCents: 2000 }) },
    });
    expect(checkout.parseWebhook(refunded.raw, refunded.signature)).toEqual({
      type: 'refunded',
      refund: { paymentIntentId: 'ipgw_ref1', amountCents: 2000, refundedCents: 2000 },
    });
    const cancelled = signed({ type: 'order.cancelled', data: { order: order({ status: 'cancelled' }) } });
    expect(checkout.parseWebhook(cancelled.raw, cancelled.signature)).toEqual({
      type: 'expired',
      sessionId: 'ipgw_ref1',
    });
    const processing = signed({ type: 'order.processing', data: { order: order() } });
    expect(checkout.parseWebhook(processing.raw, processing.signature)).toEqual({ type: 'ignored' });
  });

  it('ignores orders that are not ours', () => {
    const { checkout } = gateway({});
    const other = signed({ type: 'order.paid', data: { order: order({ merchantOrderRef: 'cmx123' }) } });
    expect(checkout.parseWebhook(other.raw, other.signature)).toEqual({ type: 'ignored' });
  });

  it('refuses a wrong, old or missing signature', () => {
    const { checkout } = gateway({});
    const body = { type: 'order.paid', data: { order: order({ status: 'paid' }) } };
    const wrong = signed(body, undefined, 'another_secret');
    expect(() => checkout.parseWebhook(wrong.raw, wrong.signature)).toThrow(IndexxPaySignatureError);
    const old = signed(body, Math.floor(Date.now() / 1000) - 600);
    expect(() => checkout.parseWebhook(old.raw, old.signature)).toThrow(IndexxPaySignatureError);
    const good = signed(body);
    expect(() => checkout.parseWebhook(good.raw, 'nonsense')).toThrow(IndexxPaySignatureError);
    const tampered = Buffer.from(good.raw.toString().replace('2000', '1'));
    expect(() => checkout.parseWebhook(tampered, good.signature)).toThrow(IndexxPaySignatureError);
  });

  it('refuses every message when no webhook secret is set', () => {
    const noSecret = new IndexxPayCheckout(
      'ipk',
      undefined,
      'https://pay.example',
      (async () => new Response('{}')) as any,
    );
    const m = signed({ type: 'order.paid', data: { order: order() } });
    expect(() => noSecret.parseWebhook(m.raw, m.signature)).toThrow(IndexxPaySignatureError);
  });
});
