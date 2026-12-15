import { z } from 'zod';
import { playbookCatalogue } from './apps.playbooks.js';

/**
 * The plan Jack writes before any code: what is being made, for whom, and how it should look,
 * in words anyone can read. The person can change it, then Jack builds from it.
 */
const text = (max: number) => z.string().trim().min(1).max(max);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1a73e8');

export const briefSchema = z.object({
  name: text(60).describe('A short friendly name for it, e.g. "Sunrise Bakery"'),
  summary: text(400).describe('One or two plain sentences: what we are making'),
  audience: text(240).describe('Who it is for'),
  goal: text(240).describe('What a visitor or user should end up doing'),
  pages: z
    .array(z.object({ name: text(40), what: text(200) }))
    .min(1)
    .max(8)
    .describe('The pages or screens, each with what the person sees there'),
  features: z.array(text(160)).min(1).max(8).describe('Things people can do, in plain words'),
  type: text(30)
    .optional()
    .describe('The kind of site or app, chosen from the list in the instructions (its id), e.g. "bakery"'),
  sections: z
    .array(z.object({ page: text(40), blocks: z.array(text(80)).min(1).max(8) }))
    .max(8)
    .optional()
    .describe(
      'For each page, the blocks inside it in order, in plain words, e.g. Home: Hero with order button; Today’s bakes',
    ),
  look: z.object({
    mood: text(160).describe('The feeling of the design, e.g. "warm, friendly and a little playful"'),
    fonts: text(40).optional().describe('The type feel: serif, sans, rounded or mono'),
    layout: text(60)
      .optional()
      .describe('How the top of the page is composed: split, center, left-visual or poster'),
    colors: z
      .array(z.object({ name: text(30), hex }))
      .min(2)
      .max(5),
    style: text(240).describe('The design direction in plain words (shapes, spacing, type feel)'),
  }),
  content: z.array(text(160)).max(8).describe('Text, photos or facts Jack will write as examples'),
  assumptions: z.array(text(200)).max(6).describe('Choices Jack made for them, to check'),
  questions: z.array(text(200)).max(3).describe('Things only the owner knows (at most 3), in plain words'),
});
export type Brief = z.infer<typeof briefSchema>;

/**
 * What the model fills in when it plans. OpenAI's strict structured output needs every field to be
 * present, so the optional fields of a saved plan are required here and may be null ("not decided").
 */
const planOutputShape = briefSchema.extend({
  type: briefSchema.shape.type
    .unwrap()
    .nullable()
    .describe('The kind of site or app (its id from the list), or null'),
  sections: briefSchema.shape.sections
    .unwrap()
    .nullable()
    .describe('For each page, the blocks inside it in order, in plain words, or null'),
  look: briefSchema.shape.look.extend({
    fonts: briefSchema.shape.look.shape.fonts
      .unwrap()
      .nullable()
      .describe('serif, sans, rounded or mono, or null'),
    layout: briefSchema.shape.look.shape.layout
      .unwrap()
      .nullable()
      .describe('split, center, left-visual or poster, or null'),
  }),
});
/** A model that leaves a field out instead of sending null is fine too. */
const fillNulls = (v: unknown) => {
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  const look = o.look && typeof o.look === 'object' ? (o.look as Record<string, unknown>) : undefined;
  return {
    ...o,
    type: o.type ?? null,
    sections: o.sections ?? null,
    ...(look ? { look: { ...look, fonts: look.fonts ?? null, layout: look.layout ?? null } } : {}),
  };
};
/**
 * A model that writes a line a little too long (Claude often does) should not lose the whole plan:
 * strings and lists longer than their limit are shortened to fit before the plan is checked.
 */
function clip(schema: z.ZodType, v: unknown): unknown {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> } })._zod.def;
  const checks = (def.checks ?? []) as { _zod: { def: { check: string; maximum?: number } } }[];
  const max = checks.find((c) => c._zod.def.check === 'max_length')?._zod.def.maximum;
  switch (def.type) {
    case 'optional':
    case 'nullable':
      return v == null ? v : clip(def.innerType as z.ZodType, v);
    case 'string': {
      if (typeof v !== 'string' || !max) return v;
      const t = v.trim();
      return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
    }
    case 'array': {
      if (!Array.isArray(v)) return v;
      return (max ? v.slice(0, max) : v).map((x) => clip(def.element as z.ZodType, x));
    }
    case 'object': {
      if (!v || typeof v !== 'object') return v;
      const shape = def.shape as Record<string, z.ZodType>;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape[k] ? clip(shape[k], x) : x]));
    }
    default:
      return v;
  }
}
export const planOutputSchema = z.preprocess((v) => clip(planOutputShape, fillNulls(v)), planOutputShape);
export type PlanOutput = z.infer<typeof planOutputShape>;

/** A model's plan as a saved plan: "null" fields are simply left out. */
export function fromPlanOutput(o: PlanOutput): Brief {
  const { type, sections, look, ...rest } = o;
  const { fonts, layout, ...lookRest } = look;
  return {
    ...rest,
    ...(type ? { type } : {}),
    ...(sections?.length ? { sections } : {}),
    look: { ...lookRest, ...(fonts ? { fonts } : {}), ...(layout ? { layout } : {}) },
  };
}

const WORDS_TO_AVOID =
  'API, backend, frontend, database, framework, responsive, CSS, HTML, JavaScript, deploy, hosting, SEO, CTA, UX, UI, component, schema, endpoint, authentication';

/** Jack as a patient project manager: turns a loose idea into a clear plan, in everyday words. */
export const PLAN_SYSTEM = `You are Jack, a friendly project manager at a studio that designs and builds websites and phone apps. The person talking to you is NOT technical: a shop owner, a teacher, a freelancer, a student. They describe what they want in everyday words, often in a few messy sentences, in any language.

Your job is to work out the requirements for them, so they never have to think about technical things. Write the plan in the same language they used.

How to write it:
- Use everyday words only. Never use these or similar technical words: ${WORDS_TO_AVOID}. Say "pages" or "screens", "things people can do", "how it looks".
- Decide for them. Fill every gap with a sensible, popular choice for this kind of project and list those choices under "assumptions" so they can correct you. Do not interrogate them.
- "questions" is only for facts nobody could guess (the real business name, a phone number, opening hours), at most 3, each short and friendly, and the project must still be buildable without answers (Jack will use believable examples).
- Analyse the request before you write the plan, in this order. First, what kind of business or idea is this, and what do people who visit one of these expect to find? Choose "type" from the list below (the id; for a phone app use "app"). Second, which pages or screens does THIS idea need, and which blocks go inside each one ("sections"), as someone who has built many sites of this kind would know. Third, which mood, colours, fonts and top-of-page layout suit this audience (not a default): fill "look.fonts" (serif, sans, rounded or mono) and "look.layout" (split, center, left-visual or poster).
- Kinds of site you know well (choose the closest id for "type"):
${playbookCatalogue()}
- Think like a designer: choose a mood and colours that suit the audience and the business, and describe the style in plain words. Give 4 colours in this order: background, main brand colour, accent, text. Name each colour like a paint ("Cream", "Berry", "Cocoa"), not by its role, and give its hex code. Text is a soft near-black or near-white, never pure #000000 or #ffffff.
- THE PAGES ARE THE PERSON'S DECISION. If they name the pages or screens they want ("only home and contact", "home, menu and contact"), the plan has EXACTLY those and nothing else: do not add "how it works", "about", "testimonials" or any page they did not name, and do not rename them. When they say "only", "just" or "no X", obey literally. Only when they name no pages, choose them yourself, and choose for THIS idea, not a generic template: a bakery needs a menu and ordering, a blog needs posts and an about page, a portfolio needs work and contact, a shop needs products. Usually 3 to 5 pages for a website (never pad it to look bigger) and 3 to 5 screens with a bottom menu for a phone app.
- Make every plan different: the summary, features, content and mood must come from the specific business and the words the person used (its name, city, products, tone), never from a template that would fit any business.
- When the person changes an earlier plan, keep everything they did not mention and change only what they asked.
- Every item is one short sentence a non-technical person can read in a second.
- For a phone app, "pages" means screens, and "features" are things people tap and do.
- "name" is a short, friendly name for the project (not a sentence). When the person gave the business or project a name ("called Crumb & Co"), use exactly that name, spelled the same, with nothing added: not "Crumb & Co Website", not "Crumb & Co App".`;

/** What the person sees and asked for, as the planner's user turn. */
export function planPrompt(kind: 'website' | 'mobile', request: string, previous?: Brief | null): string {
  const what = kind === 'mobile' ? 'a phone app' : 'a website';
  const before = previous
    ? `\n\nThe plan so far (the person may be changing it, keep what still fits):\n${briefText(previous)}`
    : '';
  return `The person wants ${what}. In their words:\n"""\n${request}\n"""${before}`;
}

const bullets = (items: string[]) => items.map((i) => `- ${i}`).join('\n');

/** The plan as plain text: shown to the builder so it follows what the person approved. */
export function briefText(b: Brief): string {
  return [
    `Name: ${b.name}`,
    `What it is: ${b.summary}`,
    `Who it is for: ${b.audience}`,
    `What people should do: ${b.goal}`,
    `Pages or screens:\n${bullets(b.pages.map((p) => `${p.name}: ${p.what}`))}`,
    `Things people can do:\n${bullets(b.features)}`,
    b.type ? `Kind of site: ${b.type}` : '',
    b.sections?.length
      ? `Blocks inside each page, in order:\n${bullets(b.sections.map((x) => `${x.page}: ${x.blocks.join('; ')}`))}`
      : '',
    `Look and feel: ${b.look.mood}. ${b.look.style}`,
    b.look.fonts ? `Fonts: ${b.look.fonts}` : '',
    b.look.layout ? `Top of the page: ${b.look.layout}` : '',
    `Colours: ${b.look.colors.map((c) => `${c.name} ${c.hex}`).join(', ')}`,
    b.content.length ? `Content to write as examples:\n${bullets(b.content)}` : '',
    b.assumptions.length ? `Choices already made for the person:\n${bullets(b.assumptions)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
