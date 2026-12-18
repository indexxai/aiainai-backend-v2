import { HttpStatus, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AppError } from '../common/api-error.js';
import { CreditsService } from '../credits/credits.service.js';
import { Payment, type PaymentKind, type PaymentStatus } from '../database/schemas/payment.schema.js';
import {
  Workspace,
  type Plan,
  type PlanInterval,
  type WorkspaceDocument,
} from '../database/schemas/workspace.schema.js';
import { PLAN_LIMITS, PLAN_RANK, monthsAfter } from '../plans/plans.config.js';
import {
  CHECKOUT,
  type Checkout,
  type CheckoutEvent,
  type CheckoutSession,
  type DisputeEvent,
  type RefundEvent,
} from './checkout.js';
import { CheckoutSwitch, indexxPayOf, offersIndexxPay, type WebhookSource } from './checkoutSwitch.js';
import { IndexxPayError, planFromKey, planKeyFor } from './indexxPayCheckout.js';
import {
  PLAN_PRICES,
  TERM_MONTHS,
  TOPUP_PACKS,
  isPaidUp,
  monthlyPaidUntil,
  monthsBefore,
  quotePlan,
  type PackId,
  type PaidPlan,
  type PlanBuy,
} from './payments.logic.js';

export type CheckoutRequest =
  { kind: 'topup'; pack: PackId } | { kind: 'plan'; plan: PaidPlan; interval: PlanInterval };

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
  /** …and until when it is paid up (null: Free, or given by hand). */
  paidUntil: string | null;
  receiptUrl: string | null;
  note: string | null;
}

export type PaymentRowStatus = 'paid' | 'refunded' | 'partly_refunded' | 'failed' | 'disputed';

type PaymentRow = Payment & { _id: Types.ObjectId; createdAt?: Date };

const n = (x: number) => x.toLocaleString('en-US');
/** Paid up a little past a renewing plan's period end: the card is charged an hour or so after it. */
const SUBSCRIPTION_MARGIN_MS = 12 * 3_600_000;
/** A sign-up awaiting its first payment (bank, Zelle…) still blocks paying by hand for a day. */
const SIGNUP_HOLD_MS = 86_400_000;
const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const day = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** A checkout left open this long is not offered again (Stripe closes them after 24 hours). */
const REUSE_MS = 23 * 3_600_000;
/** An upgrade's price goes down as its term runs out: an open one is offered again for this long only. */
const REUSE_UPGRADE_MS = 3_600_000;
const label = (p: string) => PLAN_LIMITS[p as Plan]?.label ?? 'Plan';
const term = (i: string | undefined) => (i === 'year' ? '1 year' : '1 month');
/** How a plan payment was applied: a new term from that day, one more term, or Personal → Plus. */
type Applied = 'start' | 'extend' | 'upgrade';

/**
 * One-time payments through Stripe Checkout: credit top-ups, and a month or a year of a plan
 * (nothing renews by itself; people pay again for another term, and an upgrade pays the difference
 * for the time left). Refunds and bank disputes come back through Stripe's webhook and undo what
 * the payment gave.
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
    void this.restoreMonthlyExpiry()
      .then(() => this.endLifetimePlans())
      .catch((err: unknown) => this.logger.error({ err }, 'Restoring the end dates of paid plans failed'));
  }

  /**
   * For a short while plans were sold for life. There are no plans for life any more: each of
   * those purchases becomes one month from the day it was bought (those whose month is over go
   * back to Free at their next monthly reset). Credits they were given stay theirs. Safe to run
   * on every start: it only touches paid plans with a purchase date and no end date.
   */
  async endLifetimePlans(): Promise<number> {
    const rows = await this.workspaces
      .find(
        { plan: { $in: ['pro', 'plus'] }, proUntil: null, planBoughtAt: { $ne: null } },
        { planBoughtAt: 1 },
      )
      .lean<Array<{ _id: Types.ObjectId; planBoughtAt: Date }>>();
    let fixed = 0;
    for (const ws of rows) {
      const res = await this.workspaces.updateOne(
        { _id: ws._id, proUntil: null, planBoughtAt: ws.planBoughtAt },
        { $set: { proUntil: monthsAfter(new Date(ws.planBoughtAt), 1), planInterval: 'month' } },
      );
      fixed += res.modifiedCount;
    }
    if (fixed) this.logger.log({ fixed }, 'Plans sold for life now end a month after they were bought');
    return fixed;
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
        { $set: { proUntil: until, planInterval: 'month', ...(over ? { plan: 'free' } : {}) } },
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
    if (req.kind === 'plan' && renewsAutomatically(ws))
      throw new AppError(
        'conflict',
        'Your plan renews automatically. Change or cancel it on Manage plan.',
        HttpStatus.CONFLICT,
        { reason: 'subscription_live' },
      );
    const item = this.item(ws, req);
    const [open] = await this.payments
      .find({
        workspaceId: ws._id,
        status: 'pending',
        kind: req.kind,
        product: item.product,
        // An upgrade quoted before the plan changed (or more time was paid) costs something else now.
        amountCents: item.cents,
        ...(item.quote
          ? { fromPlan: item.quote.from, interval: item.quote.interval, planKind: item.quote.kind }
          : {}),
        createdAt: {
          $gt: new Date(Date.now() - (item.quote?.kind === 'upgrade' ? REUSE_UPGRADE_MS : REUSE_MS)),
        },
      })
      .sort({ createdAt: -1 })
      .limit(1)
      .lean<PaymentRow[]>();
    if (open?.url) {
      const session = await this.checkout.retrieve(open.sessionId).catch(() => null);
      // Started before payments moved to the other provider: close it and start there.
      const here = !(this.checkout instanceof CheckoutSwitch) || this.checkout.isOffered(open.sessionId);
      if (session?.open && !session.paid && !opts.fresh && here) return { url: open.url, reused: true };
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

    const q = item.quote;
    const metadata: Record<string, string> = {
      workspaceId: ws._id.toHexString(),
      kind: req.kind,
      product: item.product,
      userId: user.id,
      cents: String(item.cents),
      ...(q
        ? { fromPlan: q.from, interval: q.interval, planKind: q.kind, until: q.until.toISOString() }
        : {}),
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
      fromPlan: q?.from,
      interval: q?.interval,
      planKind: q?.kind,
      until: q?.until,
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
    const quote = quotePlan(ws, req.plan, req.interval);
    if (!quote)
      throw new AppError(
        'conflict',
        !ws.proUntil && ws.plan !== 'free'
          ? `Your ${label(ws.plan)} plan was set up by our team, so there’s nothing to pay.`
          : `You’re on ${label(ws.plan)}, which already includes ${label(req.plan)}.`,
        HttpStatus.CONFLICT,
        { reason: 'already_owned' },
      );
    const monthly = n(PLAN_LIMITS[req.plan].monthlyCredits);
    const until = day(quote.until);
    const once = 'Paid once; it doesn’t renew by itself.';
    return {
      quote,
      product: req.plan,
      credits: quote.credits,
      cents: quote.cents,
      name:
        quote.kind === 'upgrade'
          ? `Upgrade to ${label(req.plan)} until ${until}`
          : `${label(req.plan)}, ${quote.kind === 'renew' ? `${term(req.interval)} more` : term(req.interval)}`,
      description:
        quote.kind === 'upgrade'
          ? `The difference for the time left on ${label(quote.from)}. ${n(quote.credits)} more credits now, then ${monthly} every month. ${once}`
          : quote.kind === 'renew'
            ? `Your plan now runs until ${until}, with ${monthly} credits every month. ${once}`
            : `${monthly} credits now and every month, until ${until}. ${once}`,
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
      paidUntil: fresh.plan !== 'free' && fresh.proUntil ? new Date(fresh.proUntil).toISOString() : null,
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
        // Plans: paid up to here (as applied), for the "until 8 Jan 2027" note.
        until: p.kind === 'plan' && p.until ? new Date(p.until).toISOString() : null,
        monthlyCredits: p.kind === 'plan' ? (PLAN_LIMITS[p.product as Plan]?.monthlyCredits ?? null) : null,
      })),
    };
  }

  private title(p: Pick<Payment, 'kind' | 'product' | 'fromPlan' | 'credits' | 'interval' | 'planKind'>) {
    if (p.kind === 'topup')
      return `${n(p.credits || TOPUP_PACKS[p.product as PackId]?.credits || 0)} credits`;
    if (p.planKind === 'upgrade' || (!p.planKind && p.fromPlan && p.fromPlan !== 'free'))
      return `Upgrade to ${label(p.product)}`;
    // Before plans were sold by the month or the year: a month of Personal, or (briefly) a plan bought once.
    if (!p.interval) return p.fromPlan ? label(p.product) : `${label(p.product)}, 1 month`;
    return `${label(p.product)}, ${p.planKind === 'renew' ? `${term(p.interval)} more` : term(p.interval)}`;
  }

  /** Stripe webhook. Throws on a bad signature (answered 400 so Stripe shows it). */
  async webhook(raw: Buffer, signature: string, from?: WebhookSource): Promise<void> {
    const event = this.checkout.parseWebhook(raw, signature, from);
    if (event.type === 'paid') await this.fulfill(event.session);
    if (event.type === 'expired') await this.ended(event.sessionId, 'expired');
    if (event.type === 'failed') await this.ended(event.sessionId, 'failed');
    if (event.type === 'refunded') await this.refunded(event.refund);
    if (event.type === 'dispute') await this.disputed(event.dispute);
    if (event.type === 'subscription') await this.subscriptionEvent(event);
  }

  /**
   * Start a plan that renews (indexx Pay only). Paid up on prepaid: the first charge waits until
   * the paid days end, so nobody pays twice for the same days. One live subscription at a time.
   */
  async subscribe(
    ws: WorkspaceDocument,
    user: { id: string; email: string },
    body: { plan: PaidPlan; interval: PlanInterval },
    appUrl: string,
  ): Promise<{ url: string }> {
    const indexxPay = indexxPayOf(this.checkout);
    if (!indexxPay || !offersIndexxPay(this.checkout))
      throw new AppError('bad_request', 'Plans that renew are not available here.', HttpStatus.BAD_REQUEST);
    const live = ws.subscription && ['active', 'past_due', 'cancelled'].includes(ws.subscription.status);
    if (live)
      throw new AppError(
        'conflict',
        'You already have a plan that renews. Manage it instead.',
        HttpStatus.CONFLICT,
        { reason: 'already_subscribed' },
      );
    const now = new Date();
    if (isPaidUp(ws, now) && !ws.proUntil)
      throw new AppError(
        'conflict',
        'Your plan doesn’t end, so there is nothing to renew.',
        HttpStatus.CONFLICT,
      );
    await indexxPay.ensurePlans();
    const planKey = planKeyFor(body.plan, body.interval);
    const base = `${appUrl.replace(/\/+$/, '')}/settings/billing/plans`;
    let out: { id: string; url: string };
    try {
      out = await indexxPay.subscribe({
        planKey,
        customerRef: String(ws._id),
        email: user.email,
        successUrl: `${base}?subscribed=1`,
        cancelUrl: base,
        ...(isPaidUp(ws, now) && ws.proUntil ? { startAt: new Date(ws.proUntil) } : {}),
      });
    } catch (err) {
      if (err instanceof IndexxPayError && err.httpStatus === 409)
        throw new AppError(
          'conflict',
          'You already have a plan that renews. Manage it instead.',
          HttpStatus.CONFLICT,
          { reason: 'already_subscribed' },
        );
      throw err;
    }
    await this.workspaces.updateOne(
      { _id: ws._id },
      {
        $set: {
          subscription: {
            id: out.id,
            status: 'incomplete',
            planKey,
            cancelAtPeriodEnd: false,
            currentPeriodEnd: null,
            pastDueSince: null,
            provider: null,
            eventAt: null,
            startedAt: new Date(),
          },
        },
      },
    );
    return { url: out.url };
  }

  /** indexx Pay's manage page for the workspace's plan that renews. */
  async manageUrl(ws: WorkspaceDocument): Promise<string> {
    const indexxPay = indexxPayOf(this.checkout);
    if (!indexxPay || !ws.subscription || ws.subscription.status === 'ended')
      throw new AppError('not_found', 'You have no plan that renews.', HttpStatus.NOT_FOUND);
    return indexxPay.manageUrl(ws.subscription.id);
  }

  /**
   * A plan that renews through indexx Pay changed. Charges apply like a prepaid term (paid up to
   * indexx Pay's period end); the rest moves access. Only the workspace's current subscription
   * counts: a message about an old or replaced sign-up changes nothing.
   */
  async subscriptionEvent(ev: Extract<CheckoutEvent, { type: 'subscription' }>): Promise<void> {
    const s = ev.subscription;
    const ref = s.merchantCustomerRef;
    const named = planFromKey(s.planKey);
    if (!Types.ObjectId.isValid(ref) || !named) {
      this.logger.warn(
        { subscriptionId: s.subscriptionId, ref, planKey: s.planKey },
        'Plan message without our details',
      );
      return;
    }
    const wsId = new Types.ObjectId(ref);
    const ws = await this.workspaces.findById(wsId).lean();
    if (!ws) return;
    const stored = ws.subscription ?? null;
    const same = stored?.id === s.subscriptionId;
    // Ended is final: a late or retried message for it must not bring the plan back. The one
    // exception is the "ended" message itself, when the end hasn't been applied yet: staff ending
    // a plan right away sends "cancelled" with status ended first, then "ended".
    if (same && stored!.status === 'ended' && (ev.name !== 'subscription.ended' || stored!.endApplied))
      return;
    const isCurrent =
      !stored ||
      same ||
      (ev.name === 'subscription.activated' && ['ended', 'incomplete'].includes(stored.status));
    if (!isCurrent) {
      this.logger.warn(
        { subscriptionId: s.subscriptionId, current: stored?.id },
        'Plan message for another subscription; ignored',
      );
      return;
    }
    const at = ev.at ? new Date(ev.at) : new Date();
    const periodEnd = s.currentPeriodEnd ? new Date(s.currentPeriodEnd) : null;
    // An older message arriving late (a retry) doesn't overwrite what a newer one said.
    const newer = !same || !stored?.eventAt || at >= new Date(stored.eventAt);
    if (newer)
      await this.workspaces.updateOne(
        { _id: wsId },
        {
          $set: {
            subscription: {
              id: s.subscriptionId,
              status: s.status,
              planKey: s.planKey,
              cancelAtPeriodEnd: !!s.cancelAtPeriodEnd,
              currentPeriodEnd: periodEnd,
              pastDueSince: s.pastDueSince ? new Date(s.pastDueSince) : null,
              provider: s.provider ?? null,
              eventAt: at,
              startedAt: (same && stored?.startedAt) || null,
              endApplied: (same && stored?.endApplied) || false,
            },
          },
        },
      );

    if ((ev.name === 'subscription.activated' || ev.name === 'subscription.renewed') && ev.order) {
      // After a downgrade the renewal charge is for the new plan while the message may still name
      // the old one: the plan is the one whose price was charged.
      const order = ev.order;
      const target =
        [s.pendingPlanKey, s.planKey]
          .map((k) => planFromKey(k ?? null))
          .find((p) => p && PLAN_PRICES[p.plan][p.interval] === order.amountCents) ?? named;
      const paidUp = isPaidUp(ws);
      await this.fulfill(
        {
          id: order.merchantOrderRef,
          paid: true,
          open: false,
          amountCents: order.amountCents,
          currency: order.currency,
          paymentIntentId: order.merchantOrderRef,
          metadata: {
            workspaceId: ref,
            kind: 'plan',
            product: target.plan,
            interval: target.interval,
            planKind: paidUp && ws.plan === target.plan ? 'renew' : 'buy',
            cents: String(PLAN_PRICES[target.plan][target.interval]),
            fromPlan: ws.plan,
            subscriptionId: s.subscriptionId,
          },
        },
        // A little past the period end: the card is charged an hour or so after it.
        { until: periodEnd ? new Date(periodEnd.getTime() + SUBSCRIPTION_MARGIN_MS) : undefined },
      );
      return;
    }
    if (ev.name === 'subscription.plan_changed') return this.subscriptionPlanChanged(ev, wsId, named.plan);
    if (ev.name === 'subscription.past_due' && s.pastDueSince) {
      // Fourteen days to pay before indexx Pay ends the plan: access stays (or comes back) meanwhile,
      // for a subscription that has paid before.
      if (!(await this.lastSubscriptionCharge(wsId, s.subscriptionId))) return;
      const grace = new Date(new Date(s.pastDueSince).getTime() + 14 * 86_400_000);
      if (ws.proUntil && ws.proUntil >= grace) return;
      const plan = ws.plan === 'free' ? named.plan : ws.plan;
      const res = await this.workspaces.updateOne(
        { _id: wsId, plan: ws.plan, proUntil: ws.proUntil ?? null },
        { $set: { plan, proUntil: grace } },
      );
      if (res.matchedCount && plan !== ws.plan)
        await this.workspaces.updateMany({ parentWorkspaceId: wsId }, { $set: { plan } });
      return;
    }
    if (ev.name === 'subscription.ended') {
      await this.subscriptionEnded(wsId, s.subscriptionId);
      await this.workspaces.updateOne(
        { _id: wsId, 'subscription.id': s.subscriptionId },
        { $set: { 'subscription.endApplied': true } },
      );
    }
  }

  /** The newest charge of this subscription that Jack applied. */
  private async lastSubscriptionCharge(wsId: Types.ObjectId, subscriptionId: string) {
    const rows = await this.payments.find({ workspaceId: wsId, subscriptionId }).lean<PaymentRow[]>();
    return (
      rows
        .filter((r) => r.appliedAs)
        .sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0))[0] ?? null
    );
  }

  /**
   * The subscription ended (not paid within the 14 days, refunded, or cancelled and run out).
   * Only what it paid for goes: a refunded charge is shown refunded, and prepaid time bought
   * beyond it stays.
   */
  private async subscriptionEnded(wsId: Types.ObjectId, subscriptionId: string) {
    const last = await this.lastSubscriptionCharge(wsId, subscriptionId);
    if (!last) return; // it never charged: nothing of it to take back
    const indexxPay = indexxPayOf(this.checkout);
    if (indexxPay) {
      const order = await indexxPay.orderState(last.sessionId).catch(() => null);
      if (order && order.refundedCents > 0) {
        const full = order.refundedCents >= last.amountCents;
        await this.payments.updateOne(
          { _id: last._id },
          {
            $set: full
              ? {
                  status: 'refunded',
                  refundedCents: order.refundedCents,
                  refundedAt: new Date(),
                  applied: false,
                  note: `Refunded on ${day(new Date())}. The plan ended.`,
                }
              : {
                  refundedCents: order.refundedCents,
                  note: `${usd(order.refundedCents)} of this payment was refunded.`,
                },
          },
        );
      }
    }
    const ws = await this.workspaces.findById(wsId).lean();
    if (!ws || ws.plan === 'free') return;
    // Prepaid time bought on top of the subscription stays theirs.
    if (ws.proUntil && last.until && ws.proUntil.getTime() > new Date(last.until).getTime() + 15 * 86_400_000)
      return;
    const now = new Date();
    const res = await this.workspaces.updateOne(
      { _id: wsId, plan: ws.plan },
      { $set: { plan: 'free', proUntil: now, planEndedAt: now, lastPlan: ws.plan } },
    );
    if (!res.matchedCount) return;
    await this.workspaces.updateMany({ parentWorkspaceId: wsId }, { $set: { plan: 'free' } });
    await this.credits.expirePlanCredits({
      workspaceId: wsId,
      key: `expire:ipsub:${subscriptionId}`,
      reason: `${label(ws.plan)} ended`,
    });
  }

  /**
   * A sign-up that starts later (after prepaid days) sends nothing until its first charge: ask
   * indexx Pay where it stands, so the billing page can show it and offer Manage plan.
   */
  async syncSubscription(ws: WorkspaceDocument): Promise<void> {
    const stored = ws.subscription;
    const indexxPay = indexxPayOf(this.checkout);
    if (!indexxPay || !stored || stored.status !== 'incomplete') return;
    const list = await indexxPay.subscriptionsFor(String(ws._id)).catch(() => []);
    const s = list.find((x) => x.subscriptionId === stored.id);
    if (!s || s.status === 'incomplete') return;
    await this.workspaces.updateOne(
      { _id: ws._id, 'subscription.id': stored.id, 'subscription.status': 'incomplete' },
      {
        $set: {
          subscription: {
            ...stored,
            status: s.status,
            planKey: s.planKey,
            cancelAtPeriodEnd: !!s.cancelAtPeriodEnd,
            currentPeriodEnd: s.currentPeriodEnd ? new Date(s.currentPeriodEnd) : null,
            pastDueSince: s.pastDueSince ? new Date(s.pastDueSince) : null,
            provider: s.provider ?? null,
          },
        },
      },
    );
  }

  /** Up: the higher plan now, with its extra credits for the rest of this month. Down: the lower plan. */
  private async subscriptionPlanChanged(
    ev: Extract<CheckoutEvent, { type: 'subscription' }>,
    wsId: Types.ObjectId,
    plan: PaidPlan,
  ) {
    const from = planFromKey(ev.previousPlanKey);
    const ws = await this.workspaces.findById(wsId).lean();
    if (!ws || !from || ws.plan === plan || !isPaidUp(ws)) return;
    const marker = `${ev.subscription.subscriptionId}|${ev.previousPlanKey}>${ev.subscription.planKey}|${ws.proUntil?.toISOString() ?? ''}`;
    if ((ws.appliedPayments ?? []).includes(marker)) return;
    const up = PLAN_RANK[plan] > PLAN_RANK[ws.plan];
    const credits = up ? (quotePlan(ws, plan, ws.planInterval ?? from.interval)?.credits ?? 0) : 0;
    const res = await this.workspaces.updateOne(
      { _id: wsId, plan: ws.plan, appliedPayments: { $ne: marker } },
      { $set: { plan }, $push: { appliedPayments: marker } },
    );
    if (!res.matchedCount) return;
    await this.workspaces.updateMany({ parentWorkspaceId: wsId }, { $set: { plan } });
    if (credits > 0)
      await this.credits.grant({
        workspaceId: wsId,
        bucket: 'plan',
        amount: credits,
        key: `ipsub:${marker}`,
        reason: `Upgrade to ${label(plan)}: ${n(credits)} more credits this month`,
      });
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
  async fulfill(session: CheckoutSession, opts: { until?: Date } = {}): Promise<void> {
    const { workspaceId, kind, product, fromPlan } = session.metadata;
    const known0 = await this.payments.findOne({ sessionId: session.id }).lean<PaymentRow>();
    const plan = kind === 'plan' ? planTerms(session.metadata, known0) : null;
    const expected = kind === 'topup' ? TOPUP_PACKS[product as PackId]?.cents : plan?.cents;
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
    const credits = kind === 'topup' ? TOPUP_PACKS[product as PackId].credits : (known0?.credits ?? 0);
    const wsId = new Types.ObjectId(workspaceId);
    // Receipts aren't in the webhook's copy of the session; ask Stripe once.
    if (!session.receiptUrl && this.checkout.mode === 'live' && !session.id.startsWith('sub:'))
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
            interval: plan?.interval,
            planKind: plan?.kind,
            until: plan?.until ?? undefined,
            credits,
            amountCents: session.amountCents,
            ...(session.metadata.subscriptionId ? { subscriptionId: session.metadata.subscriptionId } : {}),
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
    await this.applyPlan(wsId, product as PaidPlan, plan!, session, undefined, opts.until);
  }

  /**
   * Apply a month or a year of a plan, as things stand now (the plan may have changed while they
   * were paying):
   * - not paid up: a new term from today, with the first month's credits;
   * - paid up on the same plan: one more term after the one paid for;
   * - Personal → Plus, still on the same term: Plus until the same day, with the difference in
   *   credits for the rest of this month.
   * Anything else (their plan changed under an upgrade, or they're on more than they paid for)
   * is refunded at once instead of charging for nothing.
   */
  private async applyPlan(
    wsId: Types.ObjectId,
    plan: PaidPlan,
    terms: PlanTerms,
    session: CheckoutSession,
    /** Applying again after a bank dispute was won: its own keys, and never a refund. */
    again?: string,
    /** A plan that renews: paid up to the end of indexx Pay's period, not a term counted here. */
    untilOverride?: Date,
  ) {
    const marker = `${session.id}|plan`;
    const key = again ?? `stripe:${session.id}`;
    const months = TERM_MONTHS[terms.interval];
    for (let attempt = 0; attempt < 5; attempt++) {
      const ws = await this.workspaces.findById(wsId).lean();
      if (!ws) return;
      const now = new Date();
      if (!(ws.appliedPayments ?? []).includes(marker)) {
        const paidUp = isPaidUp(ws, now);
        let action: Applied | null = null;
        if (terms.kind === 'upgrade')
          action =
            paidUp && ws.plan === terms.from && ws.proUntil?.getTime() === terms.until?.getTime()
              ? 'upgrade'
              : null;
        else if (!paidUp) action = 'start';
        else if (ws.plan === plan && ws.proUntil) action = 'extend';
        // A subscription charge is never refunded here (that would end the plan): it takes over
        // from a plan about to run out, or waits for staff.
        if (!action && session.id.startsWith('sub:')) {
          const ending = !ws.proUntil || ws.proUntil.getTime() - now.getTime() <= 2 * 86_400_000;
          if (ending) action = 'start';
          else {
            this.logger.error(
              { sessionId: session.id },
              'Subscription charge overlaps paid time; left for staff',
            );
            await this.payments.updateOne(
              { sessionId: session.id },
              { $set: { note: 'Paid while another plan was still running; our team will sort it out.' } },
            );
            return;
          }
        }
        if (!action && again) {
          this.logger.warn({ sessionId: session.id }, 'Dispute won but the plan changed since; left as is');
          return;
        }
        if (!action) {
          const note =
            PLAN_RANK[ws.plan] >= PLAN_RANK[plan] && paidUp
              ? `You already had ${label(ws.plan)}, so we refunded this payment.`
              : 'Your plan changed while you were paying, so we refunded this payment.';
          await this.autoRefund(session, note);
          return;
        }
        const credits =
          action === 'start' ? PLAN_LIMITS[plan].monthlyCredits : action === 'upgrade' ? terms.credits : 0;
        const until =
          action !== 'upgrade' && untilOverride
            ? action === 'extend' && ws.proUntil && ws.proUntil > untilOverride
              ? ws.proUntil // never shorter than what was already paid for
              : untilOverride
            : action === 'start'
              ? monthsAfter(now, months)
              : action === 'extend'
                ? monthsAfter(ws.proUntil!, months)
                : ws.proUntil!;
        // Recorded first, so a retry after a crash knows what this payment did.
        await this.payments.updateOne(
          { sessionId: session.id },
          { $set: { appliedAs: action, credits, until } },
        );
        const res = await this.workspaces.updateOne(
          {
            _id: wsId,
            plan: ws.plan,
            proUntil: ws.proUntil ?? null,
            appliedPayments: { $ne: marker },
          },
          {
            $set: {
              plan,
              proUntil: until,
              planInterval: action === 'upgrade' ? (ws.planInterval ?? terms.interval) : terms.interval,
              ...(action === 'start'
                ? // A new term starts today: so does its first month of credits.
                  { planBoughtAt: now, planAnchor: now, periodStart: now, periodEnd: monthsAfter(now, 1) }
                : {}),
            },
            $push: { appliedPayments: marker },
          },
        );
        if (!res.matchedCount) continue; // changed since we read it: look again
        if (plan !== ws.plan)
          await this.workspaces.updateMany({ parentWorkspaceId: wsId }, { $set: { plan } });
      }
      const p = (await this.payments.findOne({ sessionId: session.id }).lean<PaymentRow>())!;
      if (p.appliedAs === 'start')
        // Last month's leftovers end with it, as at every monthly reset.
        await this.credits.expirePlanCredits({
          workspaceId: wsId,
          key: `expire:start:${key}`,
          reason: `Last month’s unused credits ended: ${label(plan)} started`,
        });
      if (p.credits > 0)
        await this.credits.grant({
          workspaceId: wsId,
          bucket: 'plan',
          amount: p.credits,
          key,
          reason:
            p.appliedAs === 'upgrade'
              ? `Upgrade to ${label(plan)}: ${n(p.credits)} more credits this month`
              : `${label(plan)} plan monthly credits`,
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

  /**
   * Take back what a payment gave: a top-up's unused credits; for a plan, the term it paid for
   * comes off the end (back to Free if nothing paid is left), and an upgrade goes back to Personal.
   */
  private async reverse(p: PaymentRow, key: string) {
    if (p.kind === 'topup')
      await this.credits.revoke({
        workspaceId: p.workspaceId,
        amount: p.credits,
        key,
        reason: 'Credits refunded or disputed',
      });
    else await this.reversePlan(p, key);
    await this.payments.updateOne({ _id: p._id }, { $set: { applied: false } });
  }

  private async reversePlan(p: PaymentRow, key: string) {
    const marker = `${p.sessionId}|plan`;
    const ws = await this.workspaces.findById(p.workspaceId).lean();
    const now = new Date();
    if (!ws || !(ws.appliedPayments ?? []).includes(marker)) {
      // Plans bought for life (briefly sold): no marker kept; their credits are bought credits.
      if (!p.appliedAs && ws && ws.plan === p.product) {
        await this.credits.revoke({
          workspaceId: p.workspaceId,
          amount: p.credits,
          key,
          reason: `${label(p.product)} refunded or disputed`,
        });
        await this.setPlan(p.workspaceId, ws, { plan: 'free', proUntil: null, planBoughtAt: null });
      }
      return;
    }
    let set: Record<string, unknown>;
    if (p.appliedAs === 'upgrade') set = { plan: (p.fromPlan ?? 'pro') as Plan };
    else {
      const until = ws.proUntil
        ? monthsBefore(new Date(ws.proUntil), TERM_MONTHS[(p.interval ?? 'month') as PlanInterval])
        : now;
      set =
        until > now
          ? { proUntil: until }
          : { plan: 'free', proUntil: until, planEndedAt: now, lastPlan: ws.plan };
    }
    const res = await this.workspaces.updateOne(
      { _id: p.workspaceId, plan: ws.plan, proUntil: ws.proUntil ?? null },
      { $set: set, $pull: { appliedPayments: marker } },
    );
    if (!res.matchedCount)
      return void this.logger.warn({ paymentId: String(p._id) }, 'Plan changed while reversing; left as is');
    if (set.plan && set.plan !== ws.plan)
      await this.workspaces.updateMany({ parentWorkspaceId: p.workspaceId }, { $set: { plan: set.plan } });
    const reason = `${label(p.product)} refunded or disputed`;
    if (set.plan === 'free')
      // Nothing paid is left: this month's plan credits end now.
      await this.credits.expirePlanCredits({ workspaceId: p.workspaceId, key: `expire:${key}`, reason });
    else if (p.credits > 0)
      await this.credits.revoke({
        workspaceId: p.workspaceId,
        amount: p.credits,
        key,
        reason,
        bucket: 'plan',
      });
  }

  private async setPlan(id: Types.ObjectId, ws: { plan: Plan }, set: Record<string, unknown>) {
    await this.workspaces.updateOne({ _id: id, plan: ws.plan }, { $set: set });
    if (set.plan && set.plan !== ws.plan)
      await this.workspaces.updateMany({ parentWorkspaceId: id }, { $set: { plan: set.plan } });
  }

  /** A dispute was won: give back what was paused. */
  private async reapply(p: PaymentRow, disputeId: string) {
    if (p.kind === 'plan') {
      // Applied again as things stand now (a term that ran out meanwhile starts again from today).
      await this.applyPlan(
        p.workspaceId,
        p.product as PaidPlan,
        {
          from: (p.fromPlan ?? 'free') as Plan,
          interval: (p.interval ?? 'month') as PlanInterval,
          kind: (p.planKind ?? 'buy') as PlanBuy,
          until: p.until ? new Date(p.until) : null,
          cents: p.amountCents,
          credits: p.credits,
        },
        {
          id: p.sessionId,
          paid: true,
          open: false,
          amountCents: p.amountCents,
          currency: p.currency ?? 'usd',
          metadata: { userId: String(p.userId ?? '') },
          paymentIntentId: null,
          receiptUrl: null,
          customerId: null,
        } as unknown as CheckoutSession,
        `dispute-won:${disputeId}`,
      );
      return;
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

/** What a plan payment was for, as quoted when it started. */
interface PlanTerms {
  from: Plan;
  interval: PlanInterval;
  kind: PlanBuy;
  /** Upgrades: the end of the term they upgrade (it must not have changed). */
  until: Date | null;
  cents: number;
  credits: number;
}

/**
 * A plan checkout's terms: from our record of it, or (if that is missing) from what we told
 * Stripe when it started. A new or extra term must cost the full price.
 */
function planTerms(meta: Record<string, string | undefined>, known: PaymentRow | null): PlanTerms | null {
  const plan = meta.product as PaidPlan;
  if (!(plan in PLAN_PRICES)) return null;
  const interval = (known?.interval ?? meta.interval) as PlanInterval | undefined;
  const kind = (known?.planKind ?? meta.planKind) as PlanBuy | undefined;
  if (!interval || !(interval in TERM_MONTHS) || !kind) return null;
  const full = PLAN_PRICES[plan][interval];
  const cents = known?.amountCents ?? Number(meta.cents);
  // An upgrade's price depends on how much paid time was left, which can be more than one term.
  if (kind === 'upgrade' ? !(Number.isInteger(cents) && cents >= 100) : cents !== full) return null;
  const until = known?.until ?? (meta.until ? new Date(meta.until) : null);
  return {
    from: (known?.fromPlan ?? meta.fromPlan ?? 'free') as Plan,
    interval,
    kind,
    until: until ? new Date(until) : null,
    cents,
    credits: known?.credits ?? 0,
  };
}

/** A plan renewing through indexx Pay, or a sign-up still awaiting its first payment. */
function renewsAutomatically(ws: { subscription?: { status: string; startedAt?: Date | null } | null }) {
  const sub = ws.subscription;
  if (!sub) return false;
  if (sub.status === 'active' || sub.status === 'past_due') return true;
  return (
    sub.status === 'incomplete' &&
    !!sub.startedAt &&
    Date.now() - new Date(sub.startedAt).getTime() < SIGNUP_HOLD_MS
  );
}
