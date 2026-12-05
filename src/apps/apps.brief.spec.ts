import { zodSchema } from 'ai';
import { describe, expect, it } from 'vitest';
import { fromPlanOutput, planOutputSchema } from './apps.brief.js';

/** Every property of every object must be required: OpenAI's strict structured output refuses the schema otherwise. */
function notRequired(node: unknown, path = ''): string[] {
  if (!node || typeof node !== 'object') return [];
  const n = node as Record<string, unknown>;
  const out: string[] = [];
  if (n.type === 'object' && n.properties) {
    const req = new Set((n.required as string[]) ?? []);
    for (const [k, v] of Object.entries(n.properties as Record<string, unknown>)) {
      if (!req.has(k)) out.push(`${path}.${k}`);
      out.push(...notRequired(v, `${path}.${k}`));
    }
  }
  for (const k of ['items', 'anyOf', 'oneOf']) {
    const v = n[k];
    if (Array.isArray(v)) v.forEach((x) => out.push(...notRequired(x, path)));
    else if (v) out.push(...notRequired(v, `${path}[]`));
  }
  return out;
}

describe('the plan schema sent to the model', () => {
  it('works with strict structured output (no optional fields)', () => {
    expect(notRequired(zodSchema(planOutputSchema).jsonSchema)).toEqual([]);
  });

  it('turns "not decided" (null) into a saved plan without those fields', () => {
    const b = fromPlanOutput({
      name: 'Crumb',
      summary: 's',
      audience: 'a',
      goal: 'g',
      pages: [{ name: 'Home', what: 'w' }],
      features: ['f'],
      type: null,
      sections: null,
      look: {
        mood: 'm',
        colors: [
          { name: 'A', hex: '#ffffff' },
          { name: 'B', hex: '#000000' },
        ],
        style: 's',
        fonts: null,
        layout: 'split',
      },
      content: [],
      assumptions: [],
      questions: [],
    });
    expect(b).not.toHaveProperty('type');
    expect(b).not.toHaveProperty('sections');
    expect(b.look).not.toHaveProperty('fonts');
    expect(b.look.layout).toBe('split');
  });
});
