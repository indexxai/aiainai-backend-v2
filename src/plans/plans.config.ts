import type { Plan } from '../database/schemas/workspace.schema.js';

/**
 * Plan limits from the Billing designs. These are defaults for a new database; once the
 * Admin plan editor exists, the stored values win.
 */
/** Credits every account gets each month, whatever its plan (they expire at the month's end). */
export const FREE_MONTHLY = 100;

export const PLAN_LIMITS: Record<
  Plan,
  { monthlyCredits: number; storageBytes: number; label: string; historyDays: number }
> = {
  free: { monthlyCredits: FREE_MONTHLY, storageBytes: 1 * 1024 ** 3, label: 'Jack Free', historyDays: 7 },
  // Paid plans are bought once: their credits come with the purchase (see PLAN_PRICES) and never
  // expire. Every plan keeps Free's monthly allowance on top.
  pro: {
    monthlyCredits: FREE_MONTHLY,
    storageBytes: 20 * 1024 ** 3,
    label: 'Jack Personal',
    historyDays: 90,
  },
  plus: { monthlyCredits: FREE_MONTHLY, storageBytes: 20 * 1024 ** 3, label: 'Jack Plus', historyDays: 90 },
};

/** Higher plans include everything in lower ones. */
export const PLAN_RANK: Record<Plan, number> = { free: 0, pro: 1, plus: 2 };

/** Whether `have` includes everything in `need` (Plus includes Personal, Personal includes Free). */
export const planIncludes = (have: Plan, need: Plan): boolean => PLAN_RANK[have] >= PLAN_RANK[need];

/** One calendar month from `start` (same day next month, clamped to month end). */
export function periodEndFrom(start: Date): Date {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

/** `anchor` plus `months` calendar months, keeping the anchor's day (clamped to month end). */
export function monthsAfter(anchor: Date, months: number): Date {
  const d = new Date(anchor);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/**
 * The plan period containing `now`, counted in whole months from `anchor` (when the plan
 * started), so a plan started on the 31st renews on the last day of short months and goes
 * back to the 31st after them. Missed months (an account unused for a while) are skipped.
 */
export function periodAt(anchor: Date, now: Date): { start: Date; end: Date } {
  let n = Math.max(
    0,
    (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + now.getUTCMonth() - anchor.getUTCMonth() - 1,
  );
  while (monthsAfter(anchor, n + 1) <= now) n++;
  return { start: monthsAfter(anchor, n), end: monthsAfter(anchor, n + 1) };
}
