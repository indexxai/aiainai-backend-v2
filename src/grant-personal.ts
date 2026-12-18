import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { quotePlan } from './billing/payments.logic.js';
import { CreditsService } from './credits/credits.service.js';
import { Workspace } from './database/schemas/workspace.schema.js';
import { PLAN_LIMITS, monthsAfter } from './plans/plans.config.js';
import { WorkerModule } from './worker.module.js';

/**
 * Gives one person a month of Jack Personal by hand, exactly as a paid month would.
 * Usage: `nest build && node dist/grant-personal.js <email> [--apply]` (dry run without --apply).
 */
const [email, flag] = process.argv.slice(2);
if (!email) throw new Error('Usage: grant-personal <email> [--apply]');
const apply = flag === '--apply';

const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn'] });
const workspaces = ctx.get<Model<Workspace>>(getModelToken(Workspace.name));
const credits = ctx.get(CreditsService);

const user = await workspaces.db.collection('user').findOne({ email: email.toLowerCase() });
if (!user) throw new Error(`No user with email ${email}`);
const ws = await workspaces
  .findOne({ ownerUserId: String(user._id), kind: 'personal', deletedAt: null })
  .lean();
if (!ws) throw new Error(`No Personal workspace for ${email}`);

const now = new Date();
const key = `manual:${ws._id.toHexString()}:${now.toISOString()}`;
// Same rules as a paid month (billing/payments.service applyPlan): on Free or after a plan
// ended, a new month starts today with its credits; on Personal, one more month is added
// after the one already paid for. A plan given by hand, or Plus, is left alone.
const quote = quotePlan(ws, 'pro', 'month', now);
if (!quote || quote.kind === 'upgrade')
  throw new Error(`Can't add a month of Jack Personal: the account is on ${ws.plan}${ws.proUntil ? '' : ' (given by hand, no end date)'}.`);
const start = quote.kind === 'buy';
const set = start
  ? { plan: 'pro', proUntil: quote.until, planInterval: 'month', planBoughtAt: now, planAnchor: now, periodStart: now, periodEnd: monthsAfter(now, 1) }
  : { proUntil: quote.until, planInterval: 'month' };
console.log({ userId: String(user._id), workspaceId: ws._id.toHexString(), current: ws.plan, paidUntil: ws.proUntil, action: start ? 'start' : 'extend', set });

if (apply) {
  const marker = `${key}|plan`;
  const res = await workspaces.updateOne(
    { _id: ws._id, plan: ws.plan, proUntil: ws.proUntil ?? null, appliedPayments: { $ne: marker } },
    { $set: set, $push: { appliedPayments: marker } },
  );
  if (!res.matchedCount) throw new Error('Workspace changed while updating; run again.');
  if (start) {
    await workspaces.updateMany({ parentWorkspaceId: ws._id }, { $set: { plan: 'pro' } });
    await credits.expirePlanCredits({
      workspaceId: ws._id,
      key: `expire:start:${key}`,
      reason: `Last month’s unused credits ended: ${PLAN_LIMITS.pro.label} started`,
    });
    await credits.grant({
      workspaceId: ws._id,
      bucket: 'plan',
      amount: PLAN_LIMITS.pro.monthlyCredits,
      key,
      reason: `${PLAN_LIMITS.pro.label} · 1 month given by hand`,
    });
  }
  console.log('Applied.', await workspaces.findById(ws._id).lean());
} else {
  console.log('Dry run. Add --apply to make the change.');
}

await ctx.close();
process.exit(0);
