import { describe, expect, it } from 'vitest';
import { estimates, expectedBuildOut, expectedChangeOut, passCredits } from './apps.pricing.js';

describe('builder pricing (by size)', () => {
  const sonnet = { credits: 2 };
  it('charges 1.5 credits per 1,000 tokens written and 0.3 per 1,000 read, scaled by the model', () => {
    expect(passCredits(sonnet, { inputTokens: 10_000, outputTokens: 16_000 })).toBe(27);
    expect(passCredits({ credits: 5 }, { inputTokens: 10_000, outputTokens: 16_000 })).toBe(68);
    expect(passCredits({ credits: 1 }, { inputTokens: 0, outputTokens: 100 })).toBe(1);
  });

  it('expects bigger plans to write more, up to the 24,000-token limit', () => {
    const brief = (n: number) =>
      ({ pages: Array.from({ length: n }, (_, i) => ({ name: `P${i}`, what: '' })) }) as never;
    expect(expectedBuildOut(brief(1))).toBe(8_500);
    expect(expectedBuildOut(brief(4))).toBe(16_000);
    expect(expectedBuildOut(brief(12))).toBe(24_000);
    // Changes are sent as edits: about a third of the page, at least 2,000 tokens.
    expect(expectedChangeOut([])).toBe(2_000);
    expect(expectedChangeOut([{ path: 'index.html', content: 'x'.repeat(40_000) }])).toBe(3_500);
  });

  it('estimates a four-page site at about 30–35 credits and a change by the size of its files', () => {
    const e = estimates(sonnet, {
      brief: { pages: ['Home', 'Menu', 'About', 'Contact'].map((name) => ({ name, what: '' })) } as never,
      files: [],
    });
    expect(e.build).toBeGreaterThanOrEqual(30);
    expect(e.build).toBeLessThanOrEqual(35);
    expect(e.change).toBe(passCredits(sonnet, { outputTokens: 2_000, inputTokens: 6_000 }));
  });
});
