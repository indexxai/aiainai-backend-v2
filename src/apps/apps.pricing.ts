import type { Brief } from './apps.brief.js';

/**
 * Websites & apps are charged by size: what Jack reads and writes, not a flat price per step.
 * At Claude Sonnet's list price ($2 per million tokens read, $10 per million written) and a
 * credit worth about a cent ($20 for 2,000), this covers the model with a margin:
 * 1.5 credits per 1,000 tokens written and 0.3 per 1,000 read. Models priced above or below
 * Sonnet (their credit price, Sonnet = 2) scale it.
 */
export const PER_1K_OUT = 1.5;
export const PER_1K_IN = 0.3;
const SONNET_CREDITS = 2;

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** About four characters to a token for code and English. */
export const tokensOf = (chars: number) => Math.ceil(chars / 4);

/** Credits for one builder pass of this size on this model. Never less than the model's own price. */
export function passCredits(model: { credits: number }, usage: Usage): number {
  const factor = Math.max(0.25, model.credits / SONNET_CREDITS);
  const raw = (usage.outputTokens * PER_1K_OUT + usage.inputTokens * PER_1K_IN) / 1000;
  return Math.max(model.credits, Math.ceil(factor * raw));
}

/** What a first build of this plan should write: about 6,000 tokens plus 2,500 a page, at most 30,000. */
export function expectedBuildOut(
  brief: Brief | null | undefined,
  kind: 'website' | 'mobile' = 'website',
): number {
  const pages = Math.max(1, brief?.pages.length ?? 4);
  return Math.min(30_000, (kind === 'mobile' ? 7_000 : 6_000) + pages * 2_500);
}

/** A change rewrites the files it touches in full: usually the page, sometimes the styles too. */
export function expectedChangeOut(files: Array<{ path: string; content: string }>): number {
  const size = (p: RegExp) => files.filter((f) => p.test(f.path)).reduce((s, f) => s + f.content.length, 0);
  const page = size(/\.html?$/i);
  const rest = size(/\.(css|js)$/i);
  // Changes are sent as edits (only the changed parts), so a change writes a fraction of the files.
  return Math.min(24_000, Math.max(2_000, tokensOf(page * 0.35 + rest * 0.15)));
}

/** What the prompt for a pass reads: the instructions plus the current files. */
export function expectedIn(files: Array<{ content: string }>): number {
  return 6_000 + tokensOf(files.reduce((s, f) => s + f.content.length, 0));
}

/**
 * Estimates shown before building. A first build gets a quarter more for the checks that may
 * follow (a missing page, a file that was cut off).
 */
export function estimates(
  model: { credits: number },
  app: { kind?: 'website' | 'mobile'; brief?: Brief | null; files: Array<{ path: string; content: string }> },
) {
  const first = passCredits(model, {
    outputTokens: expectedBuildOut(app.brief, app.kind),
    inputTokens: expectedIn([]),
  });
  const change = passCredits(model, {
    outputTokens: expectedChangeOut(app.files),
    inputTokens: expectedIn(app.files),
  });
  return { build: Math.ceil(first * 1.25), change, pass: first };
}
