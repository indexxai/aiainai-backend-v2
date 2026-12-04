import { z } from 'zod';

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
  look: z.object({
    mood: text(160).describe('The feeling of the design, e.g. "warm, friendly and a little playful"'),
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

const WORDS_TO_AVOID =
  'API, backend, frontend, database, framework, responsive, CSS, HTML, JavaScript, deploy, hosting, SEO, CTA, UX, UI, component, schema, endpoint, authentication';

/** Jack as a patient project manager: turns a loose idea into a clear plan, in everyday words. */
export const PLAN_SYSTEM = `You are Jack, a friendly project manager at a studio that designs and builds websites and phone apps. The person talking to you is NOT technical: a shop owner, a teacher, a freelancer, a student. They describe what they want in everyday words, often in a few messy sentences, in any language.

Your job is to work out the requirements for them, so they never have to think about technical things. Write the plan in the same language they used.

How to write it:
- Use everyday words only. Never use these or similar technical words: ${WORDS_TO_AVOID}. Say "pages" or "screens", "things people can do", "how it looks".
- Decide for them. Fill every gap with a sensible, popular choice for this kind of project and list those choices under "assumptions" so they can correct you. Do not interrogate them.
- "questions" is only for facts nobody could guess (the real business name, a phone number, opening hours), at most 3, each short and friendly, and the project must still be buildable without answers (Jack will use believable examples).
- Think like a designer: choose a mood and 3 to 5 colours that suit the audience and the business (give each a simple name and a hex code), and describe the style in plain words.
- THE PAGES ARE THE PERSON'S DECISION. If they name the pages or screens they want ("only home and contact", "home, menu and contact"), the plan has EXACTLY those and nothing else: do not add "how it works", "about", "testimonials" or any page they did not name, and do not rename them. When they say "only", "just" or "no X", obey literally. Only when they name no pages, choose them yourself, and choose for THIS idea, not a generic template: a bakery needs a menu and ordering, a blog needs posts and an about page, a portfolio needs work and contact, a shop needs products. Usually 3 to 5 pages for a website (never pad it to look bigger) and 3 to 5 screens with a bottom menu for a phone app.
- Make every plan different: the summary, features, content and mood must come from the specific business and the words the person used (its name, city, products, tone), never from a template that would fit any business.
- When the person changes an earlier plan, keep everything they did not mention and change only what they asked.
- Every item is one short sentence a non-technical person can read in a second.
- For a phone app, "pages" means screens, and "features" are things people tap and do.
- "name" is a short, friendly name for the project (not a sentence).`;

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
    `Look and feel: ${b.look.mood}. ${b.look.style}`,
    `Colours: ${b.look.colors.map((c) => `${c.name} ${c.hex}`).join(', ')}`,
    b.content.length ? `Content to write as examples:\n${bullets(b.content)}` : '',
    b.assumptions.length ? `Choices already made for the person:\n${bullets(b.assumptions)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
