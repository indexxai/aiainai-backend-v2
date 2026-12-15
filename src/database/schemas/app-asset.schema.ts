import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, type HydratedDocument } from 'mongoose';
import { baseSchemaOptions } from '../schema-options.js';

/** Pictures people may upload for an app (checked by their first bytes, not by their name). */
export const ASSET_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

/**
 * A picture the person uploaded for a website or app ("use this photo in the hero"). It lives in
 * the project under `path` (images/…), next to the files Jack writes, and is never changed: a new
 * upload gets a new path, so a site that is online keeps working.
 */
@Schema({ ...baseSchemaOptions, collection: 'app_assets' })
export class AppAsset {
  @Prop({ type: Types.ObjectId, ref: 'AppBuild', required: true, index: true }) appId!: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Workspace', required: true }) workspaceId!: Types.ObjectId;
  /** Where it sits in the project, e.g. images/shop-front-3f9a.webp */
  @Prop({ type: String, required: true }) path!: string;
  /** The file name it had on the person's device. */
  @Prop({ type: String, required: true }) name!: string;
  @Prop({ type: String, enum: ASSET_TYPES, required: true }) type!: AssetType;
  @Prop({ type: Number, required: true }) size!: number;
  @Prop({ type: Number, default: 0 }) width!: number;
  @Prop({ type: Number, default: 0 }) height!: number;
  @Prop({ type: Buffer, required: true }) data!: Buffer;
}

export type AppAssetDocument = HydratedDocument<AppAsset>;
export const AppAssetSchema = SchemaFactory.createForClass(AppAsset);
AppAssetSchema.index({ appId: 1, path: 1 }, { unique: true });
