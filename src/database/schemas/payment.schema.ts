import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { baseSchemaOptions } from '../schema-options.js';

export const PAYMENT_KINDS = ['topup', 'plan'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
/**
 * pending: Stripe's page is open (or the bank hasn't cleared it) · paid · expired: left without
 * paying · failed: the bank turned it down after Stripe said OK · refunded: all the money went back.
 */
export const PAYMENT_STATUSES = ['pending', 'paid', 'expired', 'failed', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const DISPUTE_STATES = ['open', 'won', 'lost'] as const;
export type DisputeState = (typeof DISPUTE_STATES)[number];

/**
 * One checkout: a credit top-up or a month or year of a plan, paid once through Stripe
 * Checkout. Created when the person starts paying; marked paid by the webhook (or when they come
 * back), and later refunded or disputed through Stripe's webhooks.
 */
@Schema({ ...baseSchemaOptions, collection: 'payments' })
export class Payment {
  /** The Personal workspace that pays (plan and credits live there). */
  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true, index: true })
  workspaceId!: Types.ObjectId;
  @Prop({ type: String }) userId?: string;
  /** Stripe Checkout Session id (cs_…), or sample_… for the local stand-in. */
  @Prop({ type: String, required: true, unique: true }) sessionId!: string;
  /** Stripe's page for this checkout, so a second click goes back to it instead of paying twice. */
  @Prop({ type: String }) url?: string;
  @Prop({ type: String, required: true, enum: PAYMENT_KINDS }) kind!: PaymentKind;
  /** Pack id ("500", "1200", "3000") or plan key ("pro", "plus"). */
  @Prop({ type: String, required: true }) product!: string;
  /** Plans: the plan they were on when they started paying (an upgrade pays the difference). */
  @Prop({ type: String }) fromPlan?: string;
  /** Plans: a month or a year. */
  @Prop({ type: String }) interval?: string;
  /** Plans: a new term (buy), one more term (renew), or Personal → Plus for the time left (upgrade). */
  @Prop({ type: String }) planKind?: string;
  /** Plans: paid up to here, as quoted (upgrades: the term it upgrades); once applied, as applied. */
  @Prop({ type: Date }) until?: Date;
  /** Plans: what applying it did (a new term, one more term, or an upgrade), for refunds. */
  @Prop({ type: String }) appliedAs?: string;
  /** Credits this payment adds. */
  @Prop({ type: Number, default: 0 }) credits!: number;
  @Prop({ type: Number, required: true }) amountCents!: number;
  @Prop({ type: String, default: 'usd' }) currency!: string;
  @Prop({ type: String, enum: PAYMENT_STATUSES, default: 'pending' }) status!: PaymentStatus;
  @Prop({ type: Date, default: null }) paidAt?: Date | null;
  /** Whether the plan or credits were actually given (false when it was refunded straight away). */
  @Prop({ type: Boolean, default: false }) applied!: boolean;
  @Prop({ type: String, index: true, sparse: true }) paymentIntentId?: string;
  /** Stripe's receipt page. */
  @Prop({ type: String }) receiptUrl?: string;
  @Prop({ type: Number, default: 0 }) refundedCents!: number;
  @Prop({ type: Date, default: null }) refundedAt?: Date | null;
  @Prop({ type: String, enum: DISPUTE_STATES, default: null }) dispute?: DisputeState | null;
  /** A short line for the person, e.g. why it was refunded. */
  @Prop({ type: String, maxlength: 200 }) note?: string;
  /** A charge of a plan that renews through indexx Pay: its subscription. */
  @Prop({ type: String, index: true, sparse: true }) subscriptionId?: string;
}

export type PaymentDocument = HydratedDocument<Payment>;
export const PaymentSchema = SchemaFactory.createForClass(Payment);
PaymentSchema.index({ workspaceId: 1, status: 1, kind: 1, product: 1 });
