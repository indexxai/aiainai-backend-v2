import { HttpStatus, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types, type ClientSession, type Connection, type Model } from 'mongoose';
import { AppError } from '../common/api-error.js';
import { CreditAccount, CreditEntry, type Bucket, type EntryType } from './credit.schema.js';
import { allocate, assertCredits, settle, type Allocation, type Balances } from './ledger.logic.js';

type Id = Types.ObjectId | string;
const oid = (id: Id) => (typeof id === 'string' ? new Types.ObjectId(id) : id);

export interface Ref {
  kind: string;
  id: string;
}

export interface HoldResult {
  holdId: string;
  allocation: Allocation[];
}

export interface SettleResult {
  charged: number;
  released: number;
  /** Cost above the hold that could not be covered (absorbed by us, logged for review). */
  shortfall: number;
}

/**
 * Credits: grant, hold before an AI call, settle (charge actual + release the rest), expire.
 *
 * Guarantees:
 * - Every movement is a ledger entry written in the same transaction as the balance change.
 * - Spending uses a conditional update, so concurrent requests can't overspend.
 * - Every operation takes an idempotency key; repeating it never moves credits twice.
 */
@Injectable()
export class CreditsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CreditsService.name);
  private sweeper?: ReturnType<typeof setInterval>;

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(CreditAccount.name) private readonly accounts: Model<CreditAccount>,
    @InjectModel(CreditEntry.name) private readonly entries: Model<CreditEntry>,
  ) {}

  onModuleInit() {
    const sweep = () =>
      void this.releaseStaleHolds({ olderThanMs: STALE_HOLD_MS })
        .then((n) => n && this.logger.warn({ released: n }, 'Gave back credit holds that were never settled'))
        .catch((err) => this.logger.error({ err }, 'Giving back stale credit holds failed'));
    this.sweeper = setInterval(sweep, STALE_HOLD_SWEEP_MS);
    this.sweeper.unref?.();
    // Once soon after start as well, so a deploy clears what an earlier version left behind.
    setTimeout(sweep, 60_000).unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  async balance(workspaceId: Id): Promise<Balances & { spendable: number }> {
    const acc = await this.accounts.findOne({ workspaceId: oid(workspaceId) }).lean();
    const b = { plan: acc?.plan ?? 0, topup: acc?.topup ?? 0, held: acc?.held ?? 0 };
    return { ...b, spendable: b.plan + b.topup };
  }

  /** Add credits: monthly plan grant (`plan`) or a purchase (`topup`). */
  async grant(input: {
    workspaceId: Id;
    bucket: Bucket;
    amount: number;
    key: string;
    reason: string;
    ref?: Ref;
    actor?: string;
  }): Promise<void> {
    assertCredits(input.amount);
    const ws = oid(input.workspaceId);
    await this.tx(async (session) => {
      if (await this.seen(ws, input.key, session)) return;
      await this.accounts.updateOne(
        { workspaceId: ws },
        { $inc: { [input.bucket]: input.amount } },
        { upsert: true, session },
      );
      await this.write(session, [
        {
          workspaceId: ws,
          type: input.bucket === 'plan' ? 'grant' : 'topup',
          bucket: input.bucket,
          amount: input.amount,
          idempotencyKey: input.key,
          reason: input.reason,
          ref: input.ref,
          actor: input.actor,
        },
      ]);
    });
  }

  /**
   * Reserve credits before starting paid work. Throws `insufficient_credits` (402) when
   * there aren't enough. Call `settle` when the work finishes, or `release` if it fails.
   */
  async hold(input: {
    workspaceId: Id;
    amount: number;
    key: string;
    reason: string;
    ref?: Ref;
  }): Promise<HoldResult> {
    assertCredits(input.amount);
    const ws = oid(input.workspaceId);
    return this.tx(async (session) => {
      const prior = await this.entries
        .find({ workspaceId: ws, idempotencyKey: input.key, type: 'hold' }, null, { session })
        .lean();
      if (prior.length) {
        return {
          holdId: prior[0]!.holdId!,
          allocation: prior.map((e) => ({ bucket: e.bucket, amount: -e.amount })),
        };
      }
      const holdId = new Types.ObjectId().toHexString();
      let available = 0;
      // Two attempts: the second covers a balance changed by a concurrent request between read and write.
      for (let attempt = 0; attempt < 2; attempt++) {
        const acc = await this.accounts.findOne({ workspaceId: ws }, null, { session }).lean();
        available = (acc?.plan ?? 0) + (acc?.topup ?? 0);
        const allocation = allocate(input.amount, { plan: acc?.plan ?? 0, topup: acc?.topup ?? 0 });
        if (!allocation) break;
        const plan = allocation.find((a) => a.bucket === 'plan')?.amount ?? 0;
        const topup = allocation.find((a) => a.bucket === 'topup')?.amount ?? 0;
        const updated = await this.accounts.findOneAndUpdate(
          { workspaceId: ws, plan: { $gte: plan }, topup: { $gte: topup } },
          { $inc: { plan: -plan, topup: -topup, held: input.amount } },
          { session, new: true },
        );
        if (!updated) continue;
        await this.write(
          session,
          allocation.map((a) => ({
            workspaceId: ws,
            type: 'hold' as const,
            bucket: a.bucket,
            amount: -a.amount,
            heldDelta: a.amount,
            holdId,
            idempotencyKey: input.key,
            reason: input.reason,
            ref: input.ref,
          })),
        );
        return { holdId, allocation };
      }
      throw new AppError(
        'insufficient_credits',
        'You don’t have enough credits for this.',
        HttpStatus.PAYMENT_REQUIRED,
        { needed: input.amount, available },
      );
    });
  }

  /**
   * Finish paid work: charge the actual cost from the hold and return the rest.
   * Cost above the hold is charged from the remaining balance if possible.
   */
  async settle(input: {
    workspaceId: Id;
    holdId: string;
    actual: number;
    reason: string;
    ref?: Ref;
  }): Promise<SettleResult> {
    assertCredits(input.actual);
    const ws = oid(input.workspaceId);
    // One key per kind of row: the ledger allows one row per key and bucket, and a settle that
    // charges part of a hold and returns the rest writes a charge and a release in the same bucket.
    const key = settleKey(input.holdId);
    const keys = [key, `${key}:release`, `${key}:extra`];
    return this.tx(async (session) => {
      const done = await this.entries
        .find({ workspaceId: ws, idempotencyKey: { $in: keys } }, null, { session })
        .lean();
      if (done.length) return summarize(done);

      const holdEntries = await this.entries
        .find({ workspaceId: ws, holdId: input.holdId, type: 'hold' }, null, { session })
        .lean();
      if (!holdEntries.length)
        throw new AppError('not_found', 'That credit hold does not exist.', HttpStatus.NOT_FOUND);
      const hold = holdEntries.map((e) => ({ bucket: e.bucket, amount: -e.amount }));
      const { charge, release, extra } = settle(hold, input.actual);
      const reserved = hold.reduce((s, a) => s + a.amount, 0);

      const inc: Record<string, number> = { held: -reserved };
      for (const r of release) inc[r.bucket] = (inc[r.bucket] ?? 0) + r.amount;

      const rows: Array<Pick<CreditEntry, 'type' | 'bucket' | 'amount' | 'heldDelta' | 'idempotencyKey'>> = [
        ...charge.map((c) => ({
          type: 'charge' as const,
          bucket: c.bucket,
          amount: 0,
          heldDelta: -c.amount,
          idempotencyKey: key,
        })),
        ...release.map((r) => ({
          type: 'release' as const,
          bucket: r.bucket,
          amount: r.amount,
          heldDelta: -r.amount,
          idempotencyKey: `${key}:release`,
        })),
      ];

      let shortfall = 0;
      if (extra > 0) {
        const acc = await this.accounts.findOne({ workspaceId: ws }, null, { session }).lean();
        const free = {
          plan: (acc?.plan ?? 0) + (inc.plan ?? 0),
          topup: (acc?.topup ?? 0) + (inc.topup ?? 0),
        };
        const coverable = Math.min(extra, free.plan + free.topup);
        shortfall = extra - coverable;
        for (const a of allocate(coverable, free) ?? []) {
          inc[a.bucket] = (inc[a.bucket] ?? 0) - a.amount;
          rows.push({
            type: 'charge',
            bucket: a.bucket,
            amount: -a.amount,
            heldDelta: 0,
            idempotencyKey: `${key}:extra`,
          });
        }
      }

      await this.accounts.updateOne({ workspaceId: ws }, { $inc: inc }, { session });
      await this.write(
        session,
        rows.map((r) => ({
          ...r,
          workspaceId: ws,
          holdId: input.holdId,
          reason: shortfall ? `${input.reason} (shortfall ${shortfall})` : input.reason,
          ref: input.ref,
        })) as CreditEntry[],
      );
      return { ...summarize(rows), shortfall };
    });
  }

  /** The work failed or was cancelled before any cost: return the whole hold. */
  release(input: { workspaceId: Id; holdId: string; reason: string; ref?: Ref }): Promise<SettleResult> {
    return this.settle({ ...input, actual: 0 });
  }

  /**
   * Holds that were never settled (the server stopped mid-call, or settling failed) are given
   * back once they are older than any piece of work can run, so credits are never stuck "held".
   * Returns how many holds were given back.
   */
  async releaseStaleHolds(input: { olderThanMs: number; now?: Date; limit?: number }): Promise<number> {
    const now = input.now ?? new Date();
    const before = new Date(now.getTime() - input.olderThanMs);
    const since = new Date(before.getTime() - STALE_HOLD_LOOKBACK_MS);
    const holds = await this.entries
      .aggregate<{ _id: { ws: Types.ObjectId; holdId: string }; reason?: string; ref?: Ref }>([
        { $match: { type: 'hold', createdAt: { $lt: before, $gte: since } } },
        {
          $group: {
            _id: { ws: '$workspaceId', holdId: '$holdId' },
            reason: { $first: '$reason' },
            ref: { $first: '$ref' },
          },
        },
        {
          $lookup: {
            from: this.entries.collection.collectionName,
            let: { ws: '$_id.ws', holdId: '$_id.holdId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$workspaceId', '$$ws'] },
                      { $eq: ['$holdId', '$$holdId'] },
                      { $ne: ['$type', 'hold'] },
                    ],
                  },
                },
              },
              { $limit: 1 },
            ],
            as: 'settled',
          },
        },
        { $match: { settled: { $size: 0 } } },
        { $limit: input.limit ?? 500 },
      ])
      .exec();
    let released = 0;
    for (const h of holds) {
      await this.release({
        workspaceId: h._id.ws,
        holdId: h._id.holdId,
        reason: `Returned: ${h.reason ?? 'unfinished work'} was never settled`,
        ref: h.ref,
      });
      released++;
    }
    return released;
  }

  /** At the end of a plan period, unused plan credits expire (top-up credits never do). */
  async expirePlanCredits(input: { workspaceId: Id; key: string; reason?: string }): Promise<number> {
    const ws = oid(input.workspaceId);
    return this.tx(async (session) => {
      if (await this.seen(ws, input.key, session)) return 0;
      const acc = await this.accounts.findOne({ workspaceId: ws }, null, { session }).lean();
      const left = acc?.plan ?? 0;
      if (left === 0) return 0;
      const updated = await this.accounts.findOneAndUpdate(
        { workspaceId: ws, plan: left },
        { $inc: { plan: -left } },
        { session },
      );
      if (!updated)
        throw new AppError('conflict', 'Credits changed while expiring; try again.', HttpStatus.CONFLICT);
      await this.write(session, [
        {
          workspaceId: ws,
          type: 'expire',
          bucket: 'plan',
          amount: -left,
          idempotencyKey: input.key,
          reason: input.reason ?? 'Unused plan credits expired at period end',
        },
      ]);
      return left;
    });
  }

  /**
   * Take back credits after a refund or a bank dispute: up to `amount`, from one bucket (bought
   * credits by default), and never below zero (credits already used are not charged back).
   * Returns how many were taken.
   */
  async revoke(input: {
    workspaceId: Id;
    amount: number;
    key: string;
    reason: string;
    /** Bought credits (default), or this month's plan credits. */
    bucket?: 'topup' | 'plan';
  }): Promise<number> {
    const bucket = input.bucket ?? 'topup';
    assertCredits(input.amount);
    const ws = oid(input.workspaceId);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.tx(async (session) => {
          if (await this.seen(ws, input.key, session)) return 0;
          const acc = await this.accounts.findOne({ workspaceId: ws }, null, { session }).lean();
          const take = Math.min(input.amount, acc?.[bucket] ?? 0);
          if (take > 0) {
            const updated = await this.accounts.findOneAndUpdate(
              { workspaceId: ws, [bucket]: { $gte: take } },
              { $inc: { [bucket]: -take } },
              { session },
            );
            if (!updated)
              throw new AppError('conflict', 'Credits changed while taking them back.', HttpStatus.CONFLICT);
          }
          // Written even when nothing was left, so the history explains it and a retry is a no-op.
          await this.write(session, [
            {
              workspaceId: ws,
              type: 'adjustment',
              bucket,
              amount: -take,
              idempotencyKey: input.key,
              reason: input.reason,
            },
          ]);
          return take;
        });
      } catch (err) {
        if (attempt >= 2 || !(err instanceof AppError) || err.code !== 'conflict') throw err;
      }
    }
  }

  private async seen(ws: Types.ObjectId, key: string, session: ClientSession): Promise<boolean> {
    return !!(await this.entries.exists({ workspaceId: ws, idempotencyKey: key }).session(session));
  }

  private async write(
    session: ClientSession,
    rows: Array<Partial<CreditEntry> & { type: EntryType }>,
  ): Promise<void> {
    if (rows.length) await this.entries.insertMany(rows, { session, ordered: true });
  }

  /**
   * Run in a transaction; Mongoose retries transient errors (e.g. write conflicts).
   * A duplicate idempotency key means a concurrent identical request won the race: run once
   * more, which then finds the existing entries and returns the same result.
   */
  private async tx<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
    try {
      return await this.connection.transaction(fn);
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return this.connection.transaction(fn);
      throw err;
    }
  }
}

/** No piece of paid work (a build pass, a browser task, an image batch) runs anywhere near this long. */
const STALE_HOLD_MS = 6 * 60 * 60 * 1000;
const STALE_HOLD_SWEEP_MS = 30 * 60 * 1000;
const settleKey = (holdId: string) => `settle:${holdId}`;
/** Holds older than this many days are left as they are (the sweep only looks back so far). */
const STALE_HOLD_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

function summarize(rows: Array<Pick<CreditEntry, 'type' | 'amount' | 'heldDelta'>>): SettleResult {
  let charged = 0;
  let released = 0;
  for (const r of rows) {
    if (r.type === 'charge') charged += -(r.heldDelta ?? 0) + -(r.amount ?? 0);
    if (r.type === 'release') released += r.amount;
  }
  return { charged, released, shortfall: 0 };
}
