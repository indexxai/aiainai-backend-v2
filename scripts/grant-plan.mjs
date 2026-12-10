/**
 * Give an account a paid plan by hand (no payment), the way a paid purchase starts one:
 * the plan, its first month of credits, and an end date.
 *
 * Run from the project root, after `pnpm build` (it uses the built app in dist/):
 *
 *   # See what would change (changes nothing)
 *   node scripts/grant-plan.mjs --email=someone@example.com --plan=plus --days=30
 *
 *   # Do it
 *   node scripts/grant-plan.mjs --email=someone@example.com --plan=plus --days=30 --apply
 *
 * Plans: plus = "Jack Power" on the site (7,500 credits a month), pro = "Jack Plus" on the
 * site (2,000 credits a month). The site's names differ from the code's keys.
 *
 * After the end date the app moves the account back to Free by itself at its next monthly
 * reset (plan months count from today), like a paid plan that wasn't renewed. Each new month while the plan lasts brings that
 * month's credits, as for a paying account.
 *
 * Refused for accounts that are already on a paid plan that hasn't ended, so nobody who paid
 * is overwritten. Every write is keyed, so running it twice by accident can't grant twice.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { CreditsService } from '../dist/credits/credits.service.js';
import { Workspace } from '../dist/database/schemas/workspace.schema.js';
import { PLAN_LIMITS, monthsAfter } from '../dist/plans/plans.config.js';
import { WorkerModule } from '../dist/worker.module.js';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const email = arg('email')?.trim().toLowerCase();
const plan = arg('plan') ?? 'plus';
const days = Number(arg('days') ?? 0);
const apply = process.argv.includes('--apply');
const SITE_NAME = { plus: 'Jack Power', pro: 'Jack Plus' };

if (!email) throw new Error('Usage: node scripts/grant-plan.mjs --email=<email> --plan=plus|pro --days=<1-366> [--apply]');
if (!SITE_NAME[plan]) throw new Error('--plan must be plus (Jack Power) or pro (Jack Plus).');
if (!(Number.isInteger(days) && days >= 1 && days <= 366)) throw new Error('--days must be a whole number from 1 to 366.');

const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error', 'warn'] });
try {
  const workspaces = ctx.get(getModelToken(Workspace.name));
  const credits = ctx.get(CreditsService);

  const user = await workspaces.db.collection('user').findOne({ email });
  if (!user) throw new Error(`No account with the email ${email}. They need to sign up on jackai.si first.`);
  const ws = await workspaces
    .findOne({ ownerUserId: String(user._id), kind: 'personal', deletedAt: null })
    .lean();
  if (!ws) throw new Error(`${email} has no Personal workspace yet. Ask them to open jackai.si once, then run this again.`);

  const now = new Date();
  const paidUp = ws.plan !== 'free' && (!ws.proUntil || new Date(ws.proUntil) > now);
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const name = SITE_NAME[plan];
  const monthly = PLAN_LIMITS[plan].monthlyCredits;

  console.log(`${email}`);
  console.log(`  now:   ${ws.plan}${ws.proUntil ? ` until ${new Date(ws.proUntil).toISOString().slice(0, 10)}` : ''}`);
  console.log(`  after: ${plan} (${name} on the site) until ${until.toISOString().slice(0, 10)}, ${monthly.toLocaleString('en-US')} credits now and each new month until then`);

  if (paidUp) {
    throw new Error(`${email} is already on a paid plan (${ws.plan}) that hasn't ended. Nothing changed.`);
  }
  if (!apply) {
    console.log('Preview only. Add --apply to make the change.');
  } else {
    const key = `manual:${ws._id.toHexString()}:${now.toISOString()}`;
    const res = await workspaces.updateOne(
      { _id: ws._id, plan: ws.plan, periodEnd: ws.periodEnd },
      {
        $set: {
          plan,
          proUntil: until,
          planInterval: 'month',
          planBoughtAt: now,
          planAnchor: now,
          periodStart: now,
          periodEnd: monthsAfter(now, 1),
        },
        $push: { appliedPayments: `${key}|grant` },
      },
    );
    if (!res.matchedCount) throw new Error('The account changed while this ran. Nothing changed; run it again.');
    await workspaces.updateMany({ parentWorkspaceId: ws._id }, { $set: { plan } });
    // As when a paid plan starts: the old month's plan credits end, the new month's start. Top-ups stay.
    await credits.expirePlanCredits({
      workspaceId: ws._id,
      key: `expire:${key}`,
      reason: `Last month's unused credits ended: ${name} started`,
    });
    await credits.grant({
      workspaceId: ws._id,
      bucket: 'plan',
      amount: monthly,
      key,
      reason: `${name} plan monthly credits (given by Jacks AI)`,
    });
    console.log(`Done. ${email} is on ${name} until ${until.toISOString().slice(0, 10)}. It shows on their next page load.`);
  }
} finally {
  await ctx.close();
}
process.exit(0);
