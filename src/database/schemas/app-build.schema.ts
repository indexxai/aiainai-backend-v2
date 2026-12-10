import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import type { Brief } from '../../apps/apps.brief.js';
import { baseSchemaOptions } from '../schema-options.js';

/**
 * idle: nothing running · building: Jack is writing files · ready · stopped part-way · failed ·
 * paused: ran out of credits; carries on from `pending` after adding credits
 */
export const APP_STATUS = ['idle', 'building', 'ready', 'stopped', 'failed', 'paused'] as const;

/** A build that ran out of credits: the step to run again, and what's left, in plain words. */
export interface AppBuildPending {
  request: string;
  what: string[];
}

/** website: a site or web app · mobile: a phone-app prototype (phone-sized, touch-first) */
export const APP_KINDS = ['website', 'mobile'] as const;
export type AppKind = (typeof APP_KINDS)[number];

export interface AppBuildFile {
  path: string;
  content: string;
}

/** One request to Jack and what it changed: the step-by-step history of an app. */
export interface AppBuildStep {
  request: string;
  /** Pictures attached to the request (their paths). */
  images?: string[];
  note: string;
  changed: string[];
  removed: string[];
  at: Date;
}

/** The copy of an app that is online: frozen when the person puts it online, until they update it. */
export interface AppBuildLive {
  files: AppBuildFile[];
  version: number;
  at: Date;
}

/**
 * What a running build is doing right now, saved every couple of seconds so the page can follow
 * it with short requests (a long stream gets cut by proxies such as Netlify's).
 */
export interface AppBuildProgress {
  /** In plain words: "Building the whole website", "Checking every page…". */
  step: string;
  /** The file being written, and what is written of it so far. */
  path: string | null;
  text: string;
  /** What Jack said about this step. */
  note: string;
  /** What Jack is thinking before he writes (the end of it), so the page shows he is busy. */
  thinking?: string;
  startedAt: Date;
  at: Date;
}

/** A mini app Jack builds: its files, and the history of changes that made them. */
@Schema({ ...baseSchemaOptions, collection: 'apps' })
export class AppBuild {
  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true }) workspaceId!: Types.ObjectId;
  @Prop({ type: String, required: true }) createdBy!: string;
  @Prop({ type: String, required: true, trim: true, maxlength: 120 }) name!: string;
  @Prop({ type: String, enum: APP_KINDS, default: 'website' }) kind!: AppKind;
  @Prop({ type: [{ _id: false, path: String, content: String }], default: [] }) files!: AppBuildFile[];
  @Prop({
    type: [
      {
        _id: false,
        request: String,
        images: [String],
        note: String,
        changed: [String],
        removed: [String],
        at: Date,
      },
    ],
    default: [],
  })
  steps!: AppBuildStep[];
  /** The plain-language plan Jack wrote (and the person approved) before building. */
  @Prop({ type: Object, default: null }) brief?: Brief | null;
  @Prop({ type: String, enum: APP_STATUS, default: 'idle' }) status!: (typeof APP_STATUS)[number];
  /** Only while building: see AppBuildProgress. */
  @Prop({ type: Object, default: null }) progress?: AppBuildProgress | null;
  @Prop({ type: String, default: null }) error?: string | null;
  @Prop({ type: Number, default: 0 }) credits!: number;
  @Prop({ type: Object, default: null }) pending?: AppBuildPending | null;
  /** Address: `/<publishedOwner>/<publishedSlug>`. Kept for the app's life so the link never changes. */
  @Prop({ type: String }) publishedOwner?: string;
  @Prop({ type: String }) publishedSlug?: string;
  /** What visitors see. Null while the app is offline (the address stays reserved). */
  @Prop({ type: Object, default: null }) live?: AppBuildLive | null;
  @Prop({ type: Date, default: null }) deletedAt?: Date | null;
}

export type AppBuildDocument = HydratedDocument<AppBuild>;
export const AppBuildSchema = SchemaFactory.createForClass(AppBuild);
AppBuildSchema.index({ workspaceId: 1, deletedAt: 1, updatedAt: -1 });
AppBuildSchema.index(
  { publishedOwner: 1, publishedSlug: 1 },
  { unique: true, partialFilterExpression: { publishedSlug: { $type: 'string' } } },
);
