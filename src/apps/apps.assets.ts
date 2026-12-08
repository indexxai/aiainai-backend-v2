import { randomBytes } from 'node:crypto';
import type { AssetType } from '../database/schemas/app-asset.schema.js';

/** Limits for pictures people upload to an app (the page shrinks big photos before sending). */
export const ASSET_MAX_BYTES = 3 * 1024 * 1024;
export const ASSET_MAX_COUNT = 30;
export const ASSET_MAX_TOTAL = 30 * 1024 * 1024;
/** Pictures shown to the AI with one request (each costs about 1,600 tokens to read). */
export const ASSETS_SHOWN = 6;
export const IMAGE_TOKENS = 1_600;

export interface AssetInfo {
  path: string;
  name: string;
  type: AssetType;
  size: number;
  width: number;
  height: number;
}

const EXT: Record<AssetType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** What a file really is, from its first bytes (a name or a claimed type proves nothing). */
export function sniffImage(b: Uint8Array): AssetType | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, j) => b[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  return null;
}

/** Where a new upload goes in the project: images/<its name>-<4 random letters>.<type>. */
export function assetPath(name: string, type: AssetType): string {
  const base =
    name
      .replace(/\.[a-z0-9]{1,5}$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'image';
  return `images/${base}-${randomBytes(2).toString('hex')}.${EXT[type]}`;
}

export const isAssetPath = (p: string) => /^images\/[a-z0-9-]+\.(?:png|jpg|webp|gif)$/.test(p);

/** The pictures, for the builder's prompt: what is in the project and what came with this request. */
export function assetsText(assets: AssetInfo[], attached: string[]): string {
  if (!assets.length) return '';
  const line = (a: AssetInfo) =>
    `- ${a.path}: "${a.name.slice(0, 80)}"${a.width && a.height ? `, ${a.width}×${a.height}` : ''}`;
  const now = assets.filter((a) => attached.includes(a.path));
  return (
    `Pictures the person uploaded (already in the project; use them with exactly these paths, for example <img src="images/…" alt="what it shows" width height> or url(images/…) in CSS, and never write, rename or remove them):\n${assets.map(line).join('\n')}\n\n` +
    (now.length
      ? `Attached to this request (shown below): ${now.map((a) => a.path).join(', ')}. Use ${now.length === 1 ? 'it' : 'them'} where the request says; if it doesn't say where, use ${now.length === 1 ? 'it' : 'them'} where ${now.length === 1 ? 'it fits' : 'they fit'} best (a photo of the place or product in the hero or its section, a logo in the header). Replace the drawn art or placeholder that was there, keep the layout, and write a short, specific alt text from what you see.\n\n`
      : '')
  );
}

/** Raw bytes of a stored picture, whichever form the database gave back. */
export function bytesOf(data: unknown): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  // A copy that went through JSON: { type: 'Buffer', data: [...] }
  const json = data as { type?: string; data?: unknown };
  if (json?.type === 'Buffer' && Array.isArray(json.data)) return Buffer.from(json.data as number[]);
  const inner = (data as { buffer?: unknown })?.buffer;
  if (inner instanceof Uint8Array) return Buffer.from(inner);
  if (inner instanceof ArrayBuffer) return Buffer.from(inner);
  return Buffer.alloc(0);
}
