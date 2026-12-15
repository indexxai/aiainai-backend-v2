import type { Plan, PlanInterval } from '../database/schemas/workspace.schema.js';
import { PLAN_LIMITS, PLAN_RANK, monthsAfter } from '../plans/plans.config.js';

/** Credit packs sold as one-time top-ups (US cents). Bigger packs carry a bonus. */
export const TOPUP_PACKS = {
  '500': { credits: 500, cents: 500 },
  '1200': { credits: 1200, cents: 1000 },
  '3000': { credits: 3000, cents: 2500 },
} as const;
export type PackId = keyof typeof TOPUP_PACKS;
export const PACK_IDS = Object.keys(TOPUP_PACKS) as PackId[];

/**
 * Paid plans, by the month or the year. Each term is one payment (no automatic charges); the
 * plan's credits refill every month while it is paid up. A year costs ten months.
 */
export const PLAN_PRICES = {
  pro: { label: 'Jack Personal', month: 2000, year: 20000 },
  plus: { label: 'Jack Plus', month: 5000, year: 50000 },
} as const;
export type PaidPlan = keyof typeof PLAN_PRICES;
export const PAID_PLANS = Object.keys(PLAN_PRICES) as PaidPlan[];
export const INTERVALS: PlanInterval[] = ['month', 'year'];
export const TERM_MONTHS: Record<PlanInterval, number> = { month: 1, year: 12 };
/** Days in a term, for charging the part of a term that is left. */
const TERM_DAYS: Record<PlanInterval, number> = { month: 30, year: 365 };
const DAY = 86_400_000;
/** Stripe won't take less than this; an upgrade with almost nothing left costs at least $1. */
const MIN_CENTS = 100;

export interface PlanState {
  plan: Plan;
  /** Paid up to here (null: a plan given by hand, which doesn't end). */
  proUntil?: Date | null;
  planInterval?: PlanInterval | null;
  periodStart: Date;
  periodEnd: Date;
}

export type PlanBuy = 'buy' | 'renew' | 'upgrade';

export interface PlanQuote {
  plan: PaidPlan;
  interval: PlanInterval;
  kind: PlanBuy;
  cents: number;
  /** Credits added now: a month's worth when starting, the difference for the rest of this month on an upgrade. */
  credits: number;
  /** Paid up to here afterwards. */
  until: Date;
  from: Plan;
}

/** Paid up and running now (a plan given by hand always is). */
export const isPaidUp = (ws: Pick<PlanState, 'plan' | 'proUntil'>, now = new Date()) =>
  ws.plan !== 'free' && (!ws.proUntil || ws.proUntil > now);

/**
 * What buying `target` for a month or a year costs now:
 * - on Free (or after a plan ended): the full price, a new term from today;
 * - on the same plan: the full price, one more term after the one paid for;
 * - Personal → Plus: the difference for the time that is left (the term doesn't change).
 * Null when it can't be bought: Plus includes Personal, and a plan given by hand doesn't end.
 */
export function quotePlan(
  ws: PlanState,
  target: PaidPlan,
  interval: PlanInterval,
  now = new Date(),
): PlanQuote | null {
  const monthly = PLAN_LIMITS[target].monthlyCredits;
  if (!isPaidUp(ws, now))
    return {
      plan: target,
      interval,
      kind: 'buy',
      cents: PLAN_PRICES[target][interval],
      credits: monthly,
      until: monthsAfter(now, TERM_MONTHS[interval]),
      from: 'free',
    };
  if (!ws.proUntil) return null;
  if (ws.plan === target)
    return {
      plan: target,
      interval,
      kind: 'renew',
      cents: PLAN_PRICES[target][interval],
      credits: 0,
      until: monthsAfter(ws.proUntil, TERM_MONTHS[interval]),
      from: ws.plan,
    };
  if (PLAN_RANK[target] < PLAN_RANK[ws.plan] || ws.plan === 'free') return null;
  const term = ws.planInterval ?? 'month';
  const perDay = (PLAN_PRICES[target][term] - PLAN_PRICES[ws.plan as PaidPlan][term]) / TERM_DAYS[term];
  const daysLeft = Math.max(0, (ws.proUntil.getTime() - now.getTime()) / DAY);
  const monthLeft = Math.min(
    1,
    Math.max(
      0,
      (ws.periodEnd.getTime() - now.getTime()) /
        Math.max(DAY, ws.periodEnd.getTime() - ws.periodStart.getTime()),
    ),
  );
  return {
    plan: target,
    interval: term,
    kind: 'upgrade',
    cents: Math.max(MIN_CENTS, Math.round(perDay * daysLeft)),
    credits: Math.round((monthly - PLAN_LIMITS[ws.plan].monthlyCredits) * monthLeft),
    until: ws.proUntil,
    from: ws.plan,
  };
}

/** Everything this account can buy now, Personal then Plus, month then year. */
export function planOffers(ws: PlanState, now = new Date()): PlanQuote[] {
  const out: PlanQuote[] = [];
  for (const plan of PAID_PLANS)
    for (const interval of INTERVALS) {
      const q = quotePlan(ws, plan, interval, now);
      // An upgrade is for the rest of the current term only: one offer, not two.
      if (q && !(q.kind === 'upgrade' && out.some((o) => o.plan === plan && o.kind === 'upgrade')))
        out.push(q);
    }
  return out;
}

/** The same date `months` months earlier (a refunded term comes off the end). */
export function monthsBefore(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * The plan for the period starting at `start`: it ends when what was paid for ends. A plan
 * without an end date was given by hand and stays.
 */
export function planForPeriod(ws: { plan: Plan; proUntil?: Date | null }, start: Date): Plan {
  if (ws.plan === 'free') return ws.plan;
  return !ws.proUntil || ws.proUntil > start ? ws.plan : 'free';
}

/** Whole months from `anchor` to `date` (the first month boundary at or after it). */
export function monthsFrom(anchor: Date, date: Date): number {
  let n = Math.max(
    0,
    (date.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + date.getUTCMonth() - anchor.getUTCMonth() - 1,
  );
  while (monthsAfter(anchor, n) < date) n++;
  return n;
}

/**
 * When an old month-at-a-time Personal plan (before plans could be bought by the year) ends,
 * worked out again from its payments as they were applied then: a payment while not on Personal
 * starts a month from that day; one while on it adds a month on the same monthly date.
 */
export function monthlyPaidUntil(paidAt: Date[]): Date | null {
  let anchor: Date | null = null;
  let until: Date | null = null;
  for (const at of [...paidAt].sort((a, b) => a.getTime() - b.getTime())) {
    if (!until || until <= at) {
      anchor = at;
      until = monthsAfter(at, 1);
    } else until = monthsAfter(anchor!, monthsFrom(anchor!, until) + 1);
  }
  return until;
}
