import type { Plan } from '../database/schemas/workspace.schema.js';
import { PLAN_RANK } from '../plans/plans.config.js';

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
