import type { Plan } from '../database/schemas/workspace.schema.js';
import { PLAN_RANK, monthsAfter } from '../plans/plans.config.js';

/** Credit packs sold as one-time top-ups (US cents). Bigger packs carry a bonus. */
export const TOPUP_PACKS = {
  '500': { credits: 500, cents: 500 },
  '1200': { credits: 1200, cents: 1000 },
  '3000': { credits: 3000, cents: 2500 },
} as const;
export type PackId = keyof typeof TOPUP_PACKS;
export const PACK_IDS = Object.keys(TOPUP_PACKS) as PackId[];

/**
 * Paid plans: paid once, kept for life (no renewals). The credits come once, with the purchase,
 * and never expire.
 */
export const PLAN_PRICES = {
  pro: { cents: 2000, credits: 2000, label: 'Jack Personal' },
  plus: { cents: 5000, credits: 7500, label: 'Jack Plus' },
} as const;
export type PaidPlan = keyof typeof PLAN_PRICES;
export const PAID_PLANS = Object.keys(PLAN_PRICES) as PaidPlan[];

/**
 * The plan someone owns for good. A Personal month paid the old way ends, so for buying it
 * counts as Free: Personal for life is the full $20, Plus the full $50.
 */
export const ownedPlan = (ws: { plan: Plan; proUntil?: Date | null }): Plan =>
  ws.plan === 'pro' && ws.proUntil ? 'free' : ws.plan;

const listCents = (p: Plan) => (p === 'free' ? 0 : PLAN_PRICES[p].cents);
const listCredits = (p: Plan) => (p === 'free' ? 0 : PLAN_PRICES[p].credits);

export interface PlanQuote {
  plan: PaidPlan;
  /** The plan the person is on now; an upgrade pays the difference from it. */
  from: Plan;
  cents: number;
  credits: number;
  upgrade: boolean;
}

/**
 * What buying `target` costs someone on `current`: the full price from Free, the difference from
 * a lower paid plan (and the difference in credits, so everyone ends up with the same credits
 * from plans). Null when they already have it or something better.
 */
export function quotePlan(current: Plan, target: PaidPlan): PlanQuote | null {
  if (PLAN_RANK[current] >= PLAN_RANK[target]) return null;
  return {
    plan: target,
    from: current,
    cents: PLAN_PRICES[target].cents - listCents(current),
    credits: PLAN_PRICES[target].credits - listCredits(current),
    upgrade: current !== 'free',
  };
}

/** What a checkout's product and starting plan should have cost (the webhook checks the amount). */
export function expectedPlanCents(from: Plan, target: PaidPlan): number | null {
  return quotePlan(from, target)?.cents ?? null;
}

/**
 * The plan for the period starting at `start`. Plans bought now are for life. Old one-month
 * payments ended at `proUntil` (cleared when the server starts, so this only matters for a
 * database that hasn't been through that yet).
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
 * When an old month-at-a-time Personal plan ends, worked out again from its payments as they
 * were applied then: a payment while not on Personal starts a month from that day; one while on
 * it adds a month on the same monthly date.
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
