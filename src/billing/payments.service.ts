import { HttpStatus, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AppError } from '../common/api-error.js';
import { CreditsService } from '../credits/credits.service.js';
import { Payment, type PaymentKind, type PaymentStatus } from '../database/schemas/payment.schema.js';
import { Workspace, type Plan, type WorkspaceDocument } from '../database/schemas/workspace.schema.js';
import { PLAN_LIMITS, PLAN_RANK } from '../plans/plans.config.js';
import {
  CHECKOUT,
  type Checkout,
  type CheckoutSession,
  type DisputeEvent,
  type RefundEvent,
} from './checkout.js';
import {
  PLAN_PRICES,
  monthlyPaidUntil,
  ownedPlan,
  TOPUP_PACKS,
  expectedPlanCents,
  quotePlan,
  type PackId,
  type PaidPlan,
} from './payments.logic.js';

export type CheckoutRequest = { kind: 'topup'; pack: PackId } | { kind: 'plan'; plan: PaidPlan };

export interface CheckoutResult {
  status: 'paid' | 'pending' | 'unpaid' | 'refunded' | 'failed';
  kind: PaymentKind;
  /** Pack id or plan key. */
  product: string;
  /** Credits this payment added (0 when it was refunded straight away). */
  credits: number;
  amountCents: number;
  /** The plan the account is on now. */
  plan: Plan;
  receiptUrl: string | null;
  note: string | null;
}

export type PaymentRowStatus = 'paid' | 'refunded' | 'partly_refunded' | 'failed' | 'disputed';

type PaymentRow = Payment & { _id: Types.ObjectId; createdAt?: Date };

const n = (x: number) => x.toLocaleString('en-US');
const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const day = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** A checkout left open this long is not offered again (Stripe closes them after 24 hours). */
const REUSE_MS = 23 * 3_600_000;
const label = (p: string) => PLAN_LIMITS[p as Plan]?.label ?? 'Plan';

/**
 * One-time payments through Stripe Checkout: credit top-ups, and plans that are bought once and
 * kept for life (an upgrade pays the difference). Refunds and bank disputes come back through
 * Stripe's webhook and undo what the payment gave.
 */
@Injectable()
export class PaymentsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(CHECKOUT) private readonly checkout: Checkout,
    private readonly credits: CreditsService,
    @InjectModel(Payment.name) private readonly payments: Model<Payment>,
    @InjectModel(Workspace.name) private readonly workspaces: Model<Workspace>,
  ) {}

  get mode() {
    return this.checkout.mode;
  }

  onApplicationBootstrap() {
    // Not when only describing the API (no database then). In the background: start-up doesn't wait.
    if (process.env.DB_LAZY_CONNECT === '1') return;
    void this.restoreMonthlyExpiry().catch((err: unknown) =>
      this.logger.error({ err }, 'Restoring the end dates of monthly plans failed'),
    );
  }

  /**
   * Plans paid a month at a time (before plans were sold for life) end after the month they paid
   * for. An earlier version of this server turned them into plans for life by clearing their end
   * date; this puts the end date back, worked out from their payments, and moves anyone whose
   * month is over back to Free. People who have since bought a plan for life are left alone.
   * Safe to run on every start: it only touches paid-monthly accounts with no end date.
   */
  async restoreMonthlyExpiry(now = new Date()): Promise<number> {
    const legacy = await this.payments
      .find(
        { kind: 'plan', status: 'paid', product: 'pro', fromPlan: { $exists: false } },
        { workspaceId: 1, paidAt: 1, createdAt: 1 },
      )
      .lean<Array<{ workspaceId: Types.ObjectId; paidAt?: Date | null; createdAt?: Date }>>();
    const byWs = new Map<string, { id: Types.ObjectId; at: Date[] }>();
    for (const p of legacy) {
      const at = p.paidAt ?? p.createdAt;
      if (!at) continue;
      const k = String(p.workspaceId);
      const e = byWs.get(k) ?? { id: p.workspaceId, at: [] };
      e.at.push(new Date(at));
      byWs.set(k, e);
    }
    let fixed = 0;
    for (const { id, at } of byWs.values()) {
      // Bought a plan for life since: nothing to restore.
      const lifetime = await this.payments.countDocuments({
        workspaceId: id,
        kind: 'plan',
        status: 'paid',
        fromPlan: { $exists: true },
      });
      if (lifetime) continue;
      const until = monthlyPaidUntil(at);
      if (!until) continue;
      const over = until <= now;
      const res = await this.workspaces.updateOne(
        { _id: id, plan: 'pro', proUntil: null, planBoughtAt: null },
        { $set: { proUntil: until, ...(over ? { plan: 'free' } : {}) } },
      );
      if (!res.modifiedCount) continue;
      fixed++;
      if (over) await this.workspaces.updateMany({ parentWorkspaceId: id }, { $set: { plan: 'free' } });
    }
    if (fixed) this.logger.log({ fixed }, 'Monthly plans have their end dates back');
    return fixed;
  }

  /**
   * Start paying: returns the Stripe page to send the person to. A second click while a checkout
   * for the same thing is still open returns that one (`reused`), so nobody starts two charges;
   * `fresh` closes it and starts again.
   */
  async start(
    ws: WorkspaceDocument,
    user: { id: string; email?: string },
    req: CheckoutRequest,
    appUrl: string,
    opts: { fresh?: boolean; returnTo?: string } = {},
  ): Promise<{ url: string; reused: boolean }> {
    if (this.checkout.mode === 'off')
      throw new AppError(
        'service_unavailable',
        'Payments are paused for a moment. Please try again later.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const item = this.item(ws, req);
    const [open] = await this.payments
      .find({
        workspaceId: ws._id,
        status: 'pending',
        kind: req.kind,
        product: item.product,
        ...(req.kind === 'plan' ? { fromPlan: ownedPlan(ws) } : {}),
        createdAt: { $gt: new Date(Date.now() - REUSE_MS) },
      })
      .sort({ createdAt: -1 })
      .limit(1)
      .lean<PaymentRow[]>();
    if (open?.url) {
      const session = await this.checkout.retrieve(open.sessionId).catch(() => null);
      if (session?.open && !session.paid && !opts.fresh) return { url: open.url, reused: true };
      if (session?.paid) await this.fulfill(session);
      else {
        await this.checkout
          .expire(open.sessionId)
          .catch((err: unknown) =>
            this.logger.warn({ err, sessionId: open.sessionId }, 'Closing an old checkout failed'),
          );
        await this.payments.updateOne({ _id: open._id, status: 'pending' }, { $set: { status: 'expired' } });
      }
      if (session?.paid) return this.start(await this.reload(ws), user, req, appUrl, opts);
    }

    const metadata: Record<string, string> = {
      workspaceId: ws._id.toHexString(),
      kind: req.kind,
      product: item.product,
      userId: user.id,
      ...(req.kind === 'plan' ? { fromPlan: ownedPlan(ws) } : {}),
    };
    let session: { id: string; url: string };
    try {
      session = await this.checkout.create({
        name: item.name,
        description: item.description,
        amountCents: item.cents,
        email: user.email,
        customerId: ws.stripeCustomerId,
        metadata,
        // From a project (Websites & apps): come back to it afterwards.
        successUrl: `${appUrl}/settings/billing/paid?checkout={CHECKOUT_SESSION_ID}${opts.returnTo ? `&return=${encodeURIComponent(opts.returnTo)}` : ''}`,
        cancelUrl: `${appUrl}${opts.returnTo ?? item.back}?checkout=cancelled`,
      });
    } catch (err) {
      this.logger.error({ err, workspaceId: metadata.workspaceId }, 'Starting checkout failed');
      throw new AppError(
        'service_unavailable',
        'We couldn’t open the payment page. Nothing was charged. Please try again in a minute.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    await this.payments.create({
      workspaceId: ws._id,
      userId: user.id,
      sessionId: session.id,
      url: session.url,
      kind: req.kind,
      product: item.product,
      fromPlan: req.kind === 'plan' ? ownedPlan(ws) : undefined,
      credits: item.credits,
      amountCents: item.cents,
    });
    return { url: session.url, reused: false };
  }

  private item(ws: WorkspaceDocument, req: CheckoutRequest) {
    if (req.kind === 'topup') {
      const pack = TOPUP_PACKS[req.pack];
      return {
        product: req.pack,
        credits: pack.credits,
        cents: pack.cents,
        name: `${n(pack.credits)} credits`,
        description: 'Jack’s AI credit top-up. Paid once; the credits never expire.',
        back: '/settings/billing',
      };
    }
    const owned = ownedPlan(ws);
    const quote = quotePlan(owned, req.plan);
    if (!quote)
      throw new AppError(
        'conflict',
        PLAN_RANK[owned] === PLAN_RANK[req.plan]
          ? `You already have ${label(req.plan)}.`
          : `You’re on ${label(ws.plan)}, which already includes ${label(req.plan)}.`,
        HttpStatus.CONFLICT,
        { reason: 'already_owned' },
      );
    return {
      product: req.plan,
      credits: quote.credits,
      cents: quote.cents,
      name: quote.upgrade ? `Upgrade to ${label(req.plan)}` : `${label(req.plan)}, plan for life`,
      description: quote.upgrade
        ? `From ${label(owned)} to ${label(req.plan)}, with ${n(quote.credits)} more credits. Paid once; never renews.`
        : `${n(quote.credits)} credits included. Paid once; never renews.`,
      back: '/settings/billing/plans',
    };
  }

  /**
   * The person is back from the payment page: check with Stripe and apply the payment if the
   * webhook hasn't yet (both are safe to run more than once).
   */
  async confirm(ws: WorkspaceDocument, sessionId: string): Promise<CheckoutResult> {
    let payment = await this.payments.findOne({ sessionId, workspaceId: ws._id }).lean<PaymentRow>();
    if (!payment) throw new AppError('not_found', 'We couldn’t find that payment.', HttpStatus.NOT_FOUND);
    let status: CheckoutResult['status'] | null = null;
    if (payment.status === 'pending' || payment.status === 'expired') {
      const session = await this.checkout.retrieve(sessionId).catch((err: unknown) => {
        this.logger.warn({ err, sessionId }, 'Checking a checkout failed');
        return null;
      });
      if (session?.paid) await this.fulfill(session);
      else status = session?.open ? 'pending' : 'unpaid';
      payment = (await this.payments.findOne({ sessionId }).lean<PaymentRow>())!;
    }
    const fresh = await this.reload(ws);
    const st: CheckoutResult['status'] =
      status ??
      (payment.status === 'refunded' ? 'refunded' : payment.status === 'failed' ? 'failed' : 'paid');
    return {
      status: st,
      kind: payment.kind,
      product: payment.product,
      credits: payment.applied ? payment.credits : 0,
      amountCents: payment.amountCents,
      plan: fresh.plan,
      receiptUrl: payment.receiptUrl ?? null,
      note: payment.note ?? null,
    };
  }

  /** Payments made, newest first, with their receipts (the Billing page). Unpaid checkouts are left out. */
  async list(ws: WorkspaceDocument) {
    const rows = await this.payments
      .find({ workspaceId: ws._id, status: { $in: ['paid', 'refunded', 'failed'] } })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean<PaymentRow[]>();
    return {
      mode: this.checkout.mode,
      items: rows.map((p) => ({
        id: String(p._id),
        at: new Date(p.paidAt ?? p.createdAt ?? Date.now()).toISOString(),
        item: this.title(p),
        kind: p.kind,
        product: p.product,
        credits: p.credits,
        amountCents: p.amountCents,
        currency: p.currency ?? 'usd',
        status: rowStatus(p),
        note: p.note ?? null,
        receiptUrl: p.receiptUrl ?? null,
        refundedCents: p.refundedCents ?? 0,
      })),
    };
  }

  private title(p: Pick<Payment, 'kind' | 'product' | 'fromPlan' | 'credits'>) {
    if (p.kind === 'topup')
      return `${n(p.credits || TOPUP_PACKS[p.product as PackId]?.credits || 0)} credits`;
    return p.fromPlan && p.fromPlan !== 'free'
      ? `Upgrade to ${label(p.product)}`
      : `${label(p.product)}, plan for life`;
  }

  /** Stripe webhook. Throws on a bad signature (answered 400 so Stripe shows it). */
  async webhook(raw: Buffer, signature: string): Promise<void> {
    const event = this.checkout.parseWebhook(raw, signature);
    if (event.type === 'paid') await this.fulfill(event.session);
    if (event.type === 'expired') await this.ended(event.sessionId, 'expired');
    if (event.type === 'failed') await this.ended(event.sessionId, 'failed');
    if (event.type === 'refunded') await this.refunded(event.refund);
    if (event.type === 'dispute') await this.disputed(event.dispute);
  }

  /** Left without paying (expired), or the bank turned it down after Stripe said OK (failed). */
  async ended(sessionId: string, status: Extract<PaymentStatus, 'expired' | 'failed'>) {
    await this.payments.updateOne(
      { sessionId, status: 'pending' },
      {
        $set: {
          status,
          ...(status === 'failed' ? { note: 'Your bank turned it down. Nothing was charged.' } : {}),
        },
      },
    );
  }

  /** Apply a paid checkout. Every step is idempotent, so retries and the webhook can't double-apply. */
  async fulfill(session: CheckoutSession): Promise<void> {
    const { workspaceId, kind, product, fromPlan } = session.metadata;
    const expected =
      kind === 'topup'
        ? TOPUP_PACKS[product as PackId]?.cents
        : kind === 'plan' && product in PLAN_PRICES
          ? expectedPlanCents((fromPlan ?? 'free') as Plan, product as PaidPlan)
          : undefined;
    if (!workspaceId || !Types.ObjectId.isValid(workspaceId) || !expected) {
      this.logger.warn({ sessionId: session.id, metadata: session.metadata }, 'Checkout without our details');
      return;
    }
    if (session.amountCents !== expected) {
      this.logger.error(
        { sessionId: session.id, paid: session.amountCents, expected },
        'Checkout amount does not match the price; not applied',
      );
      return;
    }
    const credits =
      kind === 'topup'
        ? TOPUP_PACKS[product as PackId].credits
        : quotePlan((fromPlan ?? 'free') as Plan, product as PaidPlan)!.credits;
    const wsId = new Types.ObjectId(workspaceId);
    // Receipts aren't in the webhook's copy of the session; ask Stripe once.
    if (!session.receiptUrl && this.checkout.mode === 'live')
      session = await this.checkout.retrieve(session.id).catch(() => session);
    const known = await this.payments.findOne({ sessionId: session.id }).lean<PaymentRow>();
    // Already done, refunded straight away, or paused by a bank dispute: nothing to apply.
    if (known && (known.applied || known.status === 'refunded' || known.dispute)) return;
    if (!known)
      await this.payments.updateOne(
        { sessionId: session.id },
        {
          $setOnInsert: {
            workspaceId: wsId,
            kind,
            product,
            fromPlan: kind === 'plan' ? (fromPlan ?? 'free') : undefined,
            credits,
            amountCents: session.amountCents,
          },
        },
        { upsert: true },
      );
    await this.payments.updateOne(
      { sessionId: session.id },
      {
        $set: {
          currency: session.currency,
          ...(session.paymentIntentId ? { paymentIntentId: session.paymentIntentId } : {}),
          ...(session.receiptUrl ? { receiptUrl: session.receiptUrl } : {}),
        },
      },
    );
    await this.payments.updateOne(
      { sessionId: session.id, status: { $in: ['pending', 'expired', 'failed'] } },
      { $set: { status: 'paid', paidAt: new Date() }, $unset: { note: '' } },
    );
    if (session.customerId)
      await this.workspaces.updateOne(
        { _id: wsId, stripeCustomerId: { $exists: false } },
        { $set: { stripeCustomerId: session.customerId } },
      );

    if (kind === 'topup') {
      await this.credits.grant({
        workspaceId: wsId,
        bucket: 'topup',
        amount: credits,
        key: `stripe:${session.id}`,
        reason: `Bought ${n(credits)} credits`,
        actor: session.metadata.userId,
      });
      await this.payments.updateOne({ sessionId: session.id }, { $set: { applied: true } });
      return;
    }
    await this.applyPlan(wsId, product as PaidPlan, (fromPlan ?? 'free') as Plan, credits, session);
  }

  private async applyPlan(
    wsId: Types.ObjectId,
    plan: PaidPlan,
    from: Plan,
    credits: number,
    session: CheckoutSession,
  ) {
    const marker = `${session.id}|plan`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const ws = await this.workspaces.findById(wsId).lean();
      if (!ws) return;
      const applied = (ws.appliedPayments ?? []).includes(marker);
      const owned = ownedPlan(ws);
      if (!applied && owned !== from) {
        // They own this (or more) already, or their plan changed while they were paying:
        // give the money back at once instead of charging for nothing.
        const note =
          PLAN_RANK[owned] >= PLAN_RANK[plan]
            ? `You already had ${label(ws.plan)}, so we refunded this payment.`
            : 'Your plan changed while you were paying, so we refunded this payment.';
        await this.autoRefund(session, note);
        return;
      }
      if (!applied) {
        const res = await this.workspaces.updateOne(
          // From Free also covers a Personal month paid the old way (it becomes Personal for life).
          {
            _id: wsId,
            ...(from === 'free'
              ? { $or: [{ plan: 'free' }, { plan: 'pro', proUntil: { $ne: null } }] }
              : { plan: from, proUntil: null }),
            appliedPayments: { $ne: marker },
          },
          {
            $set: { plan, proUntil: null, planBoughtAt: new Date() },
            $push: { appliedPayments: marker },
          },
        );
        if (!res.matchedCount) continue; // changed since we read it: look again
        await this.workspaces.updateMany({ parentWorkspaceId: wsId }, { $set: { plan } });
      }
      await this.credits.grant({
        workspaceId: wsId,
        bucket: 'topup',
        amount: credits,
        key: `stripe:${session.id}`,
        reason: `${label(plan)}: ${n(credits)} credits included`,
        actor: session.metadata.userId,
      });
      await this.payments.updateOne({ sessionId: session.id }, { $set: { applied: true } });
      return;
    }
    throw new Error(`Could not apply plan payment ${session.id}`);
  }

  private async autoRefund(session: CheckoutSession, note: string) {
    if (session.paymentIntentId) await this.checkout.refund(session.paymentIntentId, session.id);
    else
      this.logger.error(
        { sessionId: session.id },
        'Duplicate plan payment without a payment intent; refund it by hand',
      );
    await this.payments.updateOne(
      { sessionId: session.id },
      {
        $set: {
          status: 'refunded',
          applied: false,
          refundedCents: session.amountCents,
          refundedAt: new Date(),
          note,
        },
      },
    );
    this.logger.warn({ sessionId: session.id }, 'Refunded a plan payment that could not be applied');
  }

  /** A refund from Stripe (ours or from the dashboard). A full refund undoes what the payment gave. */
  async refunded(ev: RefundEvent): Promise<void> {
    const p = await this.payments.findOne({ paymentIntentId: ev.paymentIntentId }).lean<PaymentRow>();
    if (!p) return void this.logger.warn({ ev }, 'Refund for a payment we don’t know');
    await this.payments.updateOne({ _id: p._id }, { $set: { refundedCents: ev.refundedCents } });
    if (ev.refundedCents < ev.amountCents) {
      await this.payments.updateOne(
        { _id: p._id },
        { $set: { note: `${usd(ev.refundedCents)} of this payment was refunded.` } },
      );
      this.logger.warn({ ev }, 'Partial refund: plan and credits left as they are');
      return;
    }
    if (p.applied) await this.reverse(p, `refund:${p.sessionId}`);
    if (p.status !== 'refunded')
      await this.payments.updateOne(
        { _id: p._id },
        {
          $set: {
            status: 'refunded',
            refundedAt: new Date(),
            note:
              p.kind === 'plan'
                ? `Refunded on ${day(new Date())}. Unused credits from this payment were removed.`
                : `Refunded on ${day(new Date())}. Unused credits from it were removed.`,
          },
        },
      );
  }

  /** A bank dispute: paid features and credits from the payment pause until it's settled. */
  async disputed(ev: DisputeEvent): Promise<void> {
    const p = await this.payments.findOne({ paymentIntentId: ev.paymentIntentId }).lean<PaymentRow>();
    if (!p) return void this.logger.warn({ ev }, 'Dispute for a payment we don’t know');
    if (ev.state === 'open') {
      if (p.dispute === 'open') return;
      if (p.applied) await this.reverse(p, `dispute:${ev.disputeId}`);
      await this.payments.updateOne(
        { _id: p._id },
        {
          $set: {
            dispute: 'open',
            note: 'Your bank is reviewing this payment. What it gave is paused until it’s settled.',
          },
        },
      );
      return;
    }
    if (ev.state === 'won') {
      if (p.dispute === 'won') return;
      await this.payments.updateOne(
        { _id: p._id },
        { $set: { dispute: 'won', note: 'Your bank’s review is settled.' } },
      );
      if (!p.applied && p.status === 'paid') await this.reapply(p, ev.disputeId);
      return;
    }
    await this.payments.updateOne(
      { _id: p._id },
      {
        $set: {
          dispute: 'lost',
          status: 'refunded',
          refundedAt: new Date(),
          note: 'Your bank returned this payment to you.',
        },
      },
    );
  }

  /** Take back what a payment gave: its unused credits, and the plan if it's still the one it bought. */
  private async reverse(p: PaymentRow, key: string) {
    await this.credits.revoke({
      workspaceId: p.workspaceId,
      amount: p.credits,
      key,
      reason: p.kind === 'plan' ? `${label(p.product)} refunded or disputed` : 'Credits refunded or disputed',
    });
    if (p.kind === 'plan') {
      const back = (p.fromPlan ?? 'free') as Plan;
      const res = await this.workspaces.updateOne(
        { _id: p.workspaceId, plan: p.product as Plan },
        { $set: { plan: back, planBoughtAt: null }, $pull: { appliedPayments: `${p.sessionId}|plan` } },
      );
      if (res.matchedCount)
        await this.workspaces.updateMany({ parentWorkspaceId: p.workspaceId }, { $set: { plan: back } });
      else
        this.logger.warn(
          { paymentId: String(p._id) },
          'Refunded plan is no longer the current one; plan left as is',
        );
    }
    await this.payments.updateOne({ _id: p._id }, { $set: { applied: false } });
  }

  /** A dispute was won: give back what was paused. */
  private async reapply(p: PaymentRow, disputeId: string) {
    if (p.kind === 'plan') {
      const from = (p.fromPlan ?? 'free') as Plan;
      const res = await this.workspaces.updateOne(
        { _id: p.workspaceId, plan: from },
        {
          $set: { plan: p.product as Plan, proUntil: null },
          $addToSet: { appliedPayments: `${p.sessionId}|plan` },
        },
      );
      if (res.matchedCount)
        await this.workspaces.updateMany(
          { parentWorkspaceId: p.workspaceId },
          { $set: { plan: p.product as Plan } },
        );
    }
    await this.credits.grant({
      workspaceId: p.workspaceId,
      bucket: 'topup',
      amount: p.credits,
      key: `dispute-won:${disputeId}`,
      reason: 'Credits back after your bank’s review',
    });
    await this.payments.updateOne({ _id: p._id }, { $set: { applied: true } });
  }

  /** Local testing only: what Stripe's webhook would report for this payment. */
  async simulate(
    ws: WorkspaceDocument,
    paymentId: string,
    event: 'refund' | 'dispute-open' | 'dispute-won' | 'dispute-lost' | 'fail',
  ) {
    if (this.checkout.mode !== 'sample') throw new AppError('not_found', 'Not found.', HttpStatus.NOT_FOUND);
    if (!Types.ObjectId.isValid(paymentId))
      throw new AppError('not_found', 'No such payment.', HttpStatus.NOT_FOUND);
    const p = await this.payments
      .findOne({ _id: new Types.ObjectId(paymentId), workspaceId: ws._id })
      .lean<PaymentRow>();
    if (!p) throw new AppError('not_found', 'No such payment.', HttpStatus.NOT_FOUND);
    if (event === 'fail') return this.ended(p.sessionId, 'failed');
    if (!p.paymentIntentId) throw new AppError('conflict', 'That payment wasn’t paid.', HttpStatus.CONFLICT);
    if (event === 'refund')
      return this.refunded({
        paymentIntentId: p.paymentIntentId,
        amountCents: p.amountCents,
        refundedCents: p.amountCents,
      });
    return this.disputed({
      paymentIntentId: p.paymentIntentId,
      disputeId: `dp_sample_${String(p._id).slice(-8)}`,
      state: event === 'dispute-open' ? 'open' : event === 'dispute-won' ? 'won' : 'lost',
    });
  }

  private async reload(ws: WorkspaceDocument): Promise<WorkspaceDocument> {
    return ((await this.workspaces.findById(ws._id).lean()) ?? ws) as WorkspaceDocument;
  }
}

function rowStatus(p: PaymentRow): PaymentRowStatus {
  if (p.dispute === 'open') return 'disputed';
  if (p.status === 'refunded') return 'refunded';
  if (p.status === 'failed') return 'failed';
  if ((p.refundedCents ?? 0) > 0) return 'partly_refunded';
  return 'paid';
}
