import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { baseSchemaOptions } from '../schema-options.js';

/** Free, Jack Personal (`pro`) and Jack Plus (`plus`). Paid plans are bought by the month or the year. */
export const PLANS = ['free', 'pro', 'plus'] as const;
/** How a paid plan was last bought: a month or a year at a time (one payment each, nothing automatic). */
export const PLAN_INTERVALS = ['month', 'year'] as const;
export type PlanInterval = (typeof PLAN_INTERVALS)[number];
export type Plan = (typeof PLANS)[number];

/** Spaces: everyone has a Personal space; a Business space is added when they set one up. */
export const SPACE_KINDS = ['personal', 'business'] as const;
export type SpaceKind = (typeof SPACE_KINDS)[number];

/** What the person told Jack about the business at set-up. */
export class BusinessProfile {
  website?: string;
  about?: string;
  /** What Jack should help with first, e.g. "leads", "social". */
  helpWith?: string[];
}

export interface WorkspaceSubscription {
  id: string;
  status: 'incomplete' | 'active' | 'past_due' | 'cancelled' | 'ended';
  planKey: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
  pastDueSince: Date | null;
  provider: string | null;
  /** When indexx Pay sent the message this came from (older messages don't overwrite it). */
  eventAt?: Date | null;
  /** When Jack started the sign-up. */
  startedAt?: Date | null;
  /** Set once Jack has applied this subscription's end (back to Free), so it's done only once. */
  endApplied?: boolean;
}

/**
 * The owner of all data. Each person has a Personal workspace (their plan and credits live
 * here) and can add one Business workspace. Every record belongs to one workspace, so the two
 * spaces never see each other's chats, docs, images, team or memory. The Business workspace
 * spends credits from its parent's plan.
 */
@Schema({ ...baseSchemaOptions, collection: 'workspaces' })
export class Workspace {
  @Prop({ type: String, required: true, trim: true, maxlength: 120 }) name!: string;
  /** Better Auth user id of the owner. */
  @Prop({ type: String, required: true, index: true }) ownerUserId!: string;
  @Prop({ type: String, required: true, enum: PLANS, default: 'free' }) plan!: Plan;
  /** Start of the current plan period; plan credits reset at the next period. */
  @Prop({ type: Date, required: true, default: () => new Date() }) periodStart!: Date;
  @Prop({ type: Date, required: true }) periodEnd!: Date;
  /** Plan periods are counted in whole months from here (the day a paid plan started). */
  @Prop({ type: Date }) planAnchor?: Date;
  /** The paid plan is paid up to this moment (null: given by hand, doesn't end). */
  @Prop({ type: Date, default: null }) proUntil?: Date | null;
  /** How the paid plan was last bought: by the month or the year. */
  @Prop({ type: String, enum: PLAN_INTERVALS, default: null }) planInterval?: PlanInterval | null;
  /** When the current paid term started being paid for (null on Free or a plan given by hand). */
  @Prop({ type: Date, default: null }) planBoughtAt?: Date | null;
  /** When a paid plan last ran out, and which (for "Your plan ended" reminders). */
  @Prop({ type: Date, default: null }) planEndedAt?: Date | null;
  @Prop({ type: String, default: null }) lastPlan?: string | null;
  /** Checkout sessions already applied to this plan, so a payment never counts twice. */
  @Prop({ type: [String], default: [] }) appliedPayments!: string[];
  @Prop({ type: String }) stripeCustomerId?: string;
  /** The plan that renews through indexx Pay, as its last message left it (null: none). */
  @Prop({ type: Object, default: null }) subscription?: WorkspaceSubscription | null;
  @Prop({ type: String, enum: SPACE_KINDS, default: 'personal' }) kind!: SpaceKind;
  /** Business only: the owner's Personal workspace, which pays for it. */
  @Prop({ type: Types.ObjectId, ref: 'Workspace' }) parentWorkspaceId?: Types.ObjectId;
  @Prop({ type: Object }) business?: BusinessProfile;
  /** "Let Jack remember new things" for this space. Saved memories are used either way. */
  @Prop({ type: Boolean, default: true }) memoryEnabled!: boolean;
  /** Personal only: the name the person gave their assistant (null: "Jack"). */
  @Prop({ type: String, default: null, maxlength: 40 }) assistantName?: string | null;
  @Prop({ type: Date, default: null }) deletedAt?: Date | null;
}

export type WorkspaceDocument = HydratedDocument<Workspace>;
export const WorkspaceSchema = SchemaFactory.createForClass(Workspace);
WorkspaceSchema.index({ stripeCustomerId: 1 }, { unique: true, sparse: true });
// One Business space per person for now.
WorkspaceSchema.index(
  { parentWorkspaceId: 1 },
  { unique: true, partialFilterExpression: { kind: 'business' } },
);
