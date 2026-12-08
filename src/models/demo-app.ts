/**
 * Stand-in answers for Websites & apps, so the whole flow (plan → build → preview) can be built and
 * tried without a provider key. The real model writes the plan and the files; this only has to be
 * believable and follow the same formats. Never used in production (demo mode is refused there).
 */

import { playbookById, playbookFor, type Playbook } from '../apps/apps.playbooks.js';

export interface SampleBrief {
  name: string;
  summary: string;
  audience: string;
  goal: string;
  pages: { name: string; what: string }[];
  features: string[];
  type?: string;
  sections?: { page: string; blocks: string[] }[];
  look: {
    mood: string;
    colors: { name: string; hex: string }[];
    style: string;
    fonts?: string;
    layout?: string;
  };
  content: string[];
  assumptions: string[];
  questions: string[];
}

const PALETTES: { match: RegExp; mood: string; style: string; colors: [string, string][] }[] = [
  {
    match: /bak|cake|cafe|coffee|restaurant|food|pizza|menu|kitchen|chocolate/i,
    mood: 'warm, friendly and a little playful',
    style: 'Soft cream background, big friendly headline, rounded cards and generous space',
    colors: [
      ['Cream', '#fff7ec'],
      ['Berry', '#c2255c'],
      ['Honey', '#f5a524'],
      ['Cocoa', '#3b2a24'],
    ],
  },
  {
    match: /health|yoga|wellness|spa|fitness|garden|plant|nature|organic/i,
    mood: 'calm, fresh and trustworthy',
    style: 'Airy layout, soft green tones, thin lines and gentle movement',
    colors: [
      ['Mist', '#f3f8f5'],
      ['Forest', '#2f7a5b'],
      ['Sage', '#9ccfb4'],
      ['Ink', '#16302a'],
    ],
  },
  {
    match: /photo|portfolio|design|art|studio|agency|creative|music|film/i,
    mood: 'bold, editorial and confident',
    style: 'Dark background, oversized type, crisp grid and subtle hover reveals',
    colors: [
      ['Night', '#111114'],
      ['Violet', '#7c5cff'],
      ['Coral', '#ff7a59'],
      ['Snow', '#f4f4f6'],
    ],
  },
  {
    match: /$^/,
    mood: 'cosy, bold and appetising',
    style: 'Deep espresso background, ember accents, big serif headlines and generous menu spacing',
    colors: [
      ['Espresso', '#1f1612'],
      ['Ember', '#e4572e'],
      ['Saffron', '#f2b134'],
      ['Cream', '#f6ece0'],
    ],
  },
  {
    match: /$^/,
    mood: 'thoughtful, warm and easy to read',
    style: 'Paper-toned background, serif headlines, narrow reading column and quiet accents',
    colors: [
      ['Paper', '#faf6ef'],
      ['Terracotta', '#c2410c'],
      ['Sage', '#7a9e7e'],
      ['Ink', '#1c1917'],
    ],
  },
  {
    match: /$^/,
    mood: 'fresh, clean and trustworthy',
    style: 'Bright background, clear product cards, one confident accent and easy-to-tap buttons',
    colors: [
      ['Snow', '#fafaf9'],
      ['Teal', '#0f766e'],
      ['Amber', '#f59e0b'],
      ['Ink', '#18181b'],
    ],
  },
];
const DEFAULT_PALETTE = {
  mood: 'modern, clear and friendly',
  style: 'Clean layout, one bright accent colour, rounded cards and plenty of space',
  colors: [
    ['Cloud', '#f6f7fb'],
    ['Indigo', '#4f46e5'],
    ['Sky', '#38bdf8'],
    ['Ink', '#161a2b'],
  ] as [string, string][],
};

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/** A plan from the person's words (sample): name, pages and colours picked from simple cues. */
const SHADES: [RegExp, string, string][] = [
  [/\bgreen\b/i, 'Green', '#16a34a'],
  [/\bblue\b/i, 'Blue', '#2563eb'],
  [/\b(?:red|crimson)\b/i, 'Red', '#dc2626'],
  [/\b(?:pink|rose)\b/i, 'Pink', '#ec4899'],
  [/\b(?:purple|violet)\b/i, 'Purple', '#7c3aed'],
  [/\b(?:orange|amber)\b/i, 'Orange', '#f97316'],
  [/\b(?:yellow|gold)\b/i, 'Gold', '#eab308'],
  [/\b(?:teal|turquoise)\b/i, 'Teal', '#0d9488'],
  [/\b(?:black|dark)\b/i, 'Night', '#111114'],
  [/\b(?:light|white|bright)\s+(?:theme|background|mode|look)\b/i, 'Snow', '#fbfbfa'],
];
const FONT_WORDS: [RegExp, string][] = [
  [/\b(?:serif|classic|elegant|traditional)\s+(?:font|type|typeface|text)|\bserif\b/i, 'serif'],
  [/\b(?:rounded|friendly|bubbly)\s+(?:font|type|typeface)/i, 'rounded'],
  [/\b(?:mono(?:space)?|code|techy|technical)\s+(?:font|type|typeface)/i, 'mono'],
  [/\b(?:sans|modern|clean|simple)(?:[- ]serif)?\s+(?:font|type|typeface)/i, 'sans'],
];
const LAYOUT_WORDS: [RegExp, string][] = [
  [
    /\b(?:cent(?:er|re|ered|red)|middle)\b.*\b(?:hero|header|top|intro|headline)|\b(?:hero|header|top|intro|headline)\b.*\bcent(?:er|re|ered|red)/i,
    'center',
  ],
  [/\bposter\b|\bbig(?:ger)?\s+headline|\bhuge\s+(?:headline|title)/i, 'poster'],
  [/\b(?:picture|image|visual|photo)s?\s+(?:on\s+)?(?:the\s+)?left|\bflip\b.*\bhero/i, 'left-visual'],
  [/\bsplit\b.*\b(?:hero|header|top)|\b(?:hero|header|top)\b.*\bsplit/i, 'split'],
];
const MOODS: [RegExp, string][] = [
  [/playful|fun|friendly/i, 'playful, bright and fun'],
  [/minimal|simple|clean/i, 'minimal, quiet and clean'],
  [/luxur|premium|elegant|classy/i, 'elegant, premium and calm'],
  [/bold|strong|energetic/i, 'bold, energetic and confident'],
  [/professional|serious|corporate/i, 'professional, clear and trustworthy'],
];

/** "change the name from A to B", "rename it to B", "call it B": the new name, or null. */
export function newName(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ');
  const m =
    /\b(?:change|rename|replace|update|set|make)\s+(?:the\s+)?(?:(?:site|website|app|brand|business|project)\s+)?(?:name|title|brand)(?:\s+of\s+(?:the\s+)?(?:site|website|app|page))?(?:\s+from\s+.+?)?\s+(?:to|as|into)\s+(.+)$/i.exec(
      t,
    ) ??
    /\b(?:rename(?:\s+(?:it|this|the\s+(?:site|website|app)))?|call\s+it|name\s+it)\s+(?:to\s+|as\s+)?(.+)$/i.exec(
      t,
    ) ??
    /\b(?:the\s+)?(?:name|title)\s+(?:should\s+be|is|will\s+be)\s+(.+)$/i.exec(t);
  const name = m?.[1]
    ?.trim()
    .replace(/^["'“‘]+|["'”’.!?]+$/g, '')
    .replace(/\s+(?:please|plz|pls)$/i, '')
    .trim()
    .slice(0, 60);
  return name && name.length >= 2 ? name : null;
}

/** Applies the person's "change wanted" notes (sample): colour, mood and pages added or removed. */
function applyChanges(b: SampleBrief, changes: string[]): SampleBrief {
  for (const c of changes) {
    const asked = /^What is the real name of your business or project\?\s*(.+)$/i.exec(c.trim())?.[1];
    if (asked) {
      b.name = asked.trim().slice(0, 60);
      b.questions = [];
      continue;
    }
    const renamed = newName(c);
    if (renamed) {
      b.name = renamed;
      b.questions = [];
    }
    const shade = SHADES.find(([re]) => re.test(c));
    if (shade) {
      const [, name, hex] = shade;
      const dark = name === 'Night' || name === 'Snow';
      const colors = b.look.colors.map((x) => ({ ...x }));
      if (dark) colors[0] = { name, hex };
      else colors[1] = { name, hex };
      b.look = { ...b.look, colors, style: `${b.look.style}. Main colour is now ${name.toLowerCase()}` };
    }
    if (!shade && !renamed && /\b(?:theme|colou?rs?|palette|look)\b/i.test(c)) {
      const own = b.type ? playbookById(b.type).palettes.map((x) => x.colors) : [];
      const all = [...own, ...PALETTES.map((p) => p.colors), DEFAULT_PALETTE.colors];
      const now = b.look.colors[1]?.hex;
      const at = all.findIndex((cols) => cols[1]?.[1] === now);
      const next = all[(at + 1) % all.length]!;
      b.look = { ...b.look, colors: next.map(([name, hex]) => ({ name, hex })) };
    }
    const font = FONT_WORDS.find(([re]) => re.test(c));
    if (font) b.look = { ...b.look, fonts: font[1] };
    const layout = LAYOUT_WORDS.find(([re]) => re.test(c));
    if (layout) b.look = { ...b.look, layout: layout[1] };
    const mood = MOODS.find(([re]) => re.test(c));
    if (mood) b.look = { ...b.look, mood: mood[1] };
    const only = onlyPages(c);
    if (only) {
      b.pages = only.map((name) => ({
        name,
        what: b.pages.find((p) => p.name.toLowerCase() === name.toLowerCase())?.what ?? whatFor(name),
      }));
      b.assumptions = [...b.assumptions, `Updated as you asked: ${c.replace(/\s+/g, ' ').slice(0, 120)}`];
      continue;
    }
    for (const m of c.matchAll(
      /\badd(?:\s+(?:a|an|the))?\s+([a-z' -]{2,28}?)\s*(?:page|screen|section|tab)?(?=\s+(?:and|with|too|please|to)\b|[,.;]|$)/gi,
    )) {
      const raw = m[1]!.trim();
      const nm = /^faqs?$/i.test(raw) ? 'FAQ' : title(raw);
      if (nm && !b.pages.some((p) => p.name.toLowerCase() === nm.toLowerCase()))
        b.pages = [
          ...b.pages.slice(0, -1),
          { name: nm, what: `A ${nm.toLowerCase()} area, as you asked` },
          ...b.pages.slice(-1),
        ];
    }
    for (const m of c.matchAll(
      /\b(?:remove|delete|drop)\s+(?:the\s+)?([a-z' -]{2,28}?)\s*(?:page|screen|section)?(?=\s+(?:and|too)\b|[,.;]|$)/gi,
    )) {
      const nm = m[1]!.trim().toLowerCase();
      // Home always stays: it is the top of the site, not a page that can go.
      const left = b.pages.filter((p) => /^home$/i.test(p.name) || !p.name.toLowerCase().includes(nm));
      if (left.length >= 1) b.pages = left;
    }
    b.assumptions = [...b.assumptions, `Updated as you asked: ${c.replace(/\s+/g, ' ').slice(0, 120)}`];
  }
  return b;
}

/** What the person already approved or edited, read back from the plan text (so edits survive an update). */
export function parsePlan(text: string): Partial<SampleBrief> | null {
  const at = text.indexOf('The plan so far');
  if (at < 0) return null;
  const t = text.slice(at);
  const name = /^Name: (.+)$/m.exec(t)?.[1]?.trim();
  const colours = /^Colours: (.+)$/m.exec(t)?.[1];
  const look = /^Look and feel: (.+)$/m.exec(t)?.[1];
  const block = /^Pages or screens:\n((?:- .+\n?)+)/m.exec(t)?.[1];
  const out: Partial<SampleBrief> = {};
  if (name) out.name = name;
  const type = /^Kind of site: ([a-z]+)\s*$/m.exec(t)?.[1];
  if (type) out.type = type;
  const fonts = /^Fonts: ([a-z]+)\s*$/m.exec(t)?.[1];
  const layout = /^Top of the page: ([a-z-]+)\s*$/m.exec(t)?.[1];
  const cols = colours
    ?.split(/,\s*/)
    .map((c) => /^(.*?)\s+(#[0-9a-f]{6})$/i.exec(c.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1]!, hex: m[2]!.toLowerCase() }));
  const [mood, ...style] = (look ?? '').split(/\.\s+/);
  if (cols?.length || mood)
    out.look = { mood: mood ?? '', colors: cols ?? [], style: style.join('. '), fonts, layout };
  const pages = block
    ?.split('\n')
    .map((l) => /^- ([^:]+): (.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1]!.trim(), what: m[2]!.trim() }));
  if (pages?.length) out.pages = pages;
  return out;
}

export function sampleBrief(
  kind: 'website' | 'mobile',
  request: string,
  prev?: Partial<SampleBrief> | null,
): SampleBrief {
  const [first = '', ...rest] = request.split(/\n+\s*Change wanted:\s*/i);
  const brief = baseBrief(kind, first);
  const asked = onlyPages(first);
  if (asked) brief.pages = asked.map((name) => ({ name, what: whatFor(name) }));
  if (prev) {
    if (prev.name) brief.name = prev.name;
    if (prev.pages) brief.pages = prev.pages;
    if (prev.type) brief.type = prev.type;
    if (prev.look) {
      brief.look = {
        mood: prev.look.mood || brief.look.mood,
        colors: prev.look.colors.length ? prev.look.colors : brief.look.colors,
        style: prev.look.style || brief.look.style,
        fonts: prev.look.fonts || brief.look.fonts,
        layout: prev.look.layout || brief.look.layout,
      };
    }
    if (prev.name) brief.questions = [];
  }
  const out = rest.length
    ? applyChanges(
        brief,
        rest.flatMap((r) => r.split(/;\s+/)),
      )
    : brief;
  return syncSections(out);
}

/** Keeps "what goes inside each page" in step with the pages, after pages were added or removed. */
function syncSections(b: SampleBrief): SampleBrief {
  if (!b.type) return b;
  const pb = playbookById(b.type);
  const low = (x: string) => x.toLowerCase();
  b.sections = b.pages.map((pg) => ({
    page: pg.name,
    blocks: b.sections?.find((x) => low(x.page) === low(pg.name))?.blocks ??
      pb.pages.find((x) => low(x.name) === low(pg.name))?.sections ?? [
        pg.what.length > 3 ? pg.what.slice(0, 80) : 'Content for this page',
      ],
  }));
  return b;
}

const PAGE_WORDS = /\b(?:pages?|screens?|sections?|tabs?)\b/gi;

/** "only home and contact us", "just Home, About and Contact": the exact pages asked for, or null. */
export function onlyPages(text: string): string[] | null {
  const t = text.replace(/\s+/g, ' ');
  const m =
    /\b(?:only|just)\s+(?:(?:give|show|gimme|build|make|create|add|keep|have|need|want|include|put)(?:\s+me)?\s+)?(?:(?:the|these|those|a|an|my|our|two|three|four|2|3|4)\s+)*(.+)$/i.exec(
      t,
    ) ?? /\b(?:keep|use)\s+(?:only|just)\s+(.+)$/i.exec(t);
  if (!m) return null;
  const tail = m[1]!.replace(/[.!?]+$/g, '').replace(/\s+(?:please|plz|pls)$/i, '');
  const names = tail
    .split(/\s*(?:,|&|\band\b|\+)\s*/i)
    .map((x) =>
      x
        .replace(PAGE_WORDS, '')
        .replace(/^(?:the|a|an|my|our)\s+/i, '')
        .trim(),
    )
    .filter(Boolean);
  const ONE =
    /^(?:home|about|contact|menu|gallery|blog|posts|shop|services|pricing|faq|classes|courses|team|reviews|portfolio|work|projects|schedule|events|booking|treatments|listings|stays|rooms)$/i;
  const split = names.flatMap((n) => {
    const words = n.split(/\s+/);
    return words.length > 1 && words.every((w) => ONE.test(w)) ? words : [n];
  });
  names.splice(0, names.length, ...split);
  if (!names.length) return null;
  if (names.some((n) => n.split(' ').length > 3 || n.length > 28)) return null;
  const aboutPages = /\b(?:pages?|screens?|sections?|tabs?)\b/i.test(t);
  if (!aboutPages && !names.every((n) => PAGE_WHAT.some(([re]) => re.test(n)))) return null;
  const out = [...new Set(names.map((n) => (/^faqs?$/i.test(n) ? 'FAQ' : title(n.toLowerCase()))))].slice(
    0,
    8,
  );
  return out.length ? out : null;
}

const PAGE_WHAT: [RegExp, string][] = [
  [/^home$/i, 'A welcoming headline, a short promise and one clear button'],
  [/contact|get in touch|reach/i, 'A short form and the details to reach you'],
  [/about|story|team/i, 'Who is behind it and why they do it'],
  [/menu|price|pricing|plans?/i, 'What is on offer, with clear prices'],
  [/gallery|work|portfolio|projects?/i, 'A grid of pictures and examples'],
  [/blog|posts?|articles?|news/i, 'The latest posts, newest first'],
  [/faq|questions/i, 'Quick answers to common questions'],
  [/classes|courses|schedule|timetable/i, 'What is on, with times and prices'],
  [/treatments|listings|stays|rooms|events/i, 'What is on offer, with clear details'],
  [/team|people|staff/i, 'The people behind it'],
  [/booking|book|reservations?/i, 'A simple way to book'],
  [/shop|products?|store/i, 'Products to browse and order'],
  [/services?|offer/i, 'The main things people can get, as simple cards'],
];
const whatFor = (name: string) =>
  PAGE_WHAT.find(([re]) => re.test(name))?.[1] ?? `The ${name.toLowerCase()} page, as you asked`;

/* ── Kinds of site: each one gets its own pages, words and look ─────────────── */

type Arch = 'bakery' | 'restaurant' | 'blog' | 'portfolio' | 'shop' | 'wellness' | 'tech' | 'general';

const ARCH_RULES: [Arch, RegExp][] = [
  [
    'bakery',
    /\bbak+(?:er|ery|ing)\w*|\bcake|\bbread|\bpastr|\bcupcake|\bdessert|\bpatisserie|\bdonut|\bcookie|\bcafe\b|\bcoffee|\btea\b|\bbrunch/i,
  ],
  [
    'restaurant',
    /\brestaurant|\bpizza|\bburger|\bgrill|\bbistro|\bdiner|\bfood\b|\bkitchen|\bcatering|\bsushi|\bbar\b/i,
  ],
  ['blog', /\bblog|\bjournal|\bmagazine|\bnewsletter|\barticles?\b|\bwriter|\bwriting|\bnews\b/i],
  [
    'wellness',
    /\byoga|\bgym|\bfitness|\bspa\b|\bwellness|\bpilates|\bmassage|\bsalon|\bclinic|\bdent|\bmeditat/i,
  ],
  [
    'portfolio',
    /\bportfolio|\bphotograph|\bdesigner|\billustrat|\bartist|\bfreelanc|\bagency|\bcreative|\bfilm|\bmusician/i,
  ],
  [
    'shop',
    /\bshop\b|\bstore\b|\be-?commerce|\bboutique|\bmerch|\bproducts?\b|\bsell(?:ing)?\b|\bclothing|\bjewel/i,
  ],
  [
    'tech',
    /\bsaas|\bsoftware|\bstartup|\bAI\b|\bapp\b|\bplatform|\bdashboard|\btech\b|\bcrypto|\bdeveloper/i,
  ],
];
const archetypeOf = (text: string): Arch => ARCH_RULES.find(([, re]) => re.test(text))?.[0] ?? 'general';

const ARCH_PAGES: Record<Arch, [string, string][]> = {
  bakery: [
    ['Home', 'A warm welcome, today’s bakes and one button to order'],
    ['Menu', 'Breads, pastries and cakes, with prices'],
    ['About', 'The bakers, the recipes and why they bake'],
    ['Contact', 'Order a cake, find the shop and opening hours'],
  ],
  restaurant: [
    ['Home', 'A mouth-watering welcome and a button to book a table'],
    ['Menu', 'Starters, mains and desserts, with prices'],
    ['About', 'The kitchen, the cooks and the story'],
    ['Contact', 'Book a table, find us and opening hours'],
  ],
  blog: [
    ['Home', 'A short introduction and the newest post up front'],
    ['Posts', 'The latest articles, newest first'],
    ['About', 'Who writes here and what it is about'],
    ['Contact', 'A short form to say hello or pitch an idea'],
  ],
  portfolio: [
    ['Home', 'A confident headline and the best piece of work'],
    ['Work', 'A grid of selected projects'],
    ['About', 'Who you are and how you work'],
    ['Contact', 'A short form to start a project'],
  ],
  shop: [
    ['Home', 'A bold welcome with this season’s favourites'],
    ['Shop', 'Products to browse, with prices'],
    ['About', 'The story behind the products'],
    ['Contact', 'Questions, orders and delivery details'],
  ],
  wellness: [
    ['Home', 'A calm welcome and a button to book a first visit'],
    ['Classes', 'What is on offer, with times and prices'],
    ['About', 'The people and the approach'],
    ['Contact', 'Book a visit and find the studio'],
  ],
  tech: [
    ['Home', 'A clear promise, one button and a look at the product'],
    ['Features', 'What it does, in a few simple cards'],
    ['Pricing', 'Plans in plain words'],
    ['Contact', 'Talk to the team or ask for a demo'],
  ],
  general: [
    ['Home', 'A welcoming headline, a short promise and one clear button'],
    ['What we offer', 'The main things people can get, as simple cards'],
    ['About', 'Who is behind it and why they do it'],
    ['Contact', 'A short form and the details to reach you'],
  ],
};

interface ArchCopy {
  eyebrow: string;
  h1: (name: string) => string;
  cta: string;
  second: string;
  audience: string;
  goal: string;
  summary: (what: string) => string;
  features: string[];
  display: string;
}
const SERIF = '"Iowan Old Style","Palatino Linotype",Georgia,serif';
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
const SANS = 'system-ui,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif';
const ROUND = 'ui-rounded,"SF Pro Rounded",Nunito,system-ui,sans-serif';
const ARCH_COPY: Record<Arch, ArchCopy> = {
  bakery: {
    eyebrow: 'Baked fresh every morning',
    h1: () => 'Warm bread and <em>sweet mornings</em>',
    cta: 'Order now',
    second: 'See the menu',
    audience: 'Neighbours and visitors who love fresh bread, pastries and custom cakes',
    goal: 'Order a cake or drop in for something fresh',
    summary: (w) =>
      `${w} is a neighbourhood bakery making bread, pastries and cakes from scratch every morning.`,
    features: [
      'Fresh bread and pastries every morning',
      'Custom cakes for birthdays and weddings',
      'Order ahead and skip the queue',
    ],
    display: SERIF,
  },
  restaurant: {
    eyebrow: 'Cooked to order, shared at the table',
    h1: () => 'Good food, <em>good company</em>',
    cta: 'Book a table',
    second: 'See the menu',
    audience: 'Locals and visitors looking for a relaxed, delicious meal',
    goal: 'Book a table or order a meal',
    summary: (w) => `${w} serves honest, seasonal food made from scratch in a warm, welcoming room.`,
    features: ['A seasonal menu cooked from scratch', 'Easy table booking', 'Catering for groups and events'],
    display: SERIF,
  },
  blog: {
    eyebrow: 'Stories, notes and ideas',
    h1: () => 'Writing that is <em>worth your time</em>',
    cta: 'Read the latest',
    second: 'About the author',
    audience: 'Curious readers who like clear, honest writing on a topic they care about',
    goal: 'Read the latest posts and come back for more',
    summary: (w) => `${w} is a blog of short, honest posts, written to be read in a few minutes.`,
    features: ['New posts every week', 'Short, clear writing', 'Easy to read on any phone'],
    display: SERIF,
  },
  portfolio: {
    eyebrow: 'Selected work, open for projects',
    h1: () => 'Work that <em>speaks first</em>',
    cta: 'Start a project',
    second: 'See the work',
    audience: 'Clients and studios looking for a creative they can trust',
    goal: 'See the work and start a project together',
    summary: (w) => `${w} is a portfolio of selected projects, with a clear way to work together.`,
    features: [
      'A curated grid of recent projects',
      'A clear way to start a project',
      'Fast and easy to browse',
    ],
    display: SANS,
  },
  shop: {
    eyebrow: 'New this season',
    h1: () => 'Things you will <em>love to own</em>',
    cta: 'Shop now',
    second: 'Browse the shop',
    audience: 'Shoppers who want well-made products and a smooth, trustworthy checkout',
    goal: 'Find something they love and order it',
    summary: (w) =>
      `${w} is an online shop with a small, carefully chosen range, fast delivery and easy returns.`,
    features: ['A carefully chosen range', 'Clear prices and fast delivery', 'Easy returns'],
    display: SANS,
  },
  wellness: {
    eyebrow: 'Slow down, feel better',
    h1: () => 'Space to <em>breathe and reset</em>',
    cta: 'Book a class',
    second: 'See the classes',
    audience: 'People who want to feel stronger and calmer, from first-timers to regulars',
    goal: 'Book a first class or visit',
    summary: (w) => `${w} is a calm, welcoming studio with classes and care for every level.`,
    features: ['Classes for every level', 'Friendly, experienced teachers', 'Easy online booking'],
    display: ROUND,
  },
  tech: {
    eyebrow: 'Built to save you time',
    h1: () => 'Do more with <em>less effort</em>',
    cta: 'Get started',
    second: 'See what it does',
    audience: 'Busy teams and individuals who want a simple tool that just works',
    goal: 'Try it and get set up in minutes',
    summary: (w) => `${w} is a simple, fast software tool that takes the busywork off your plate.`,
    features: ['Set up in minutes', 'Works the way you already work', 'Friendly human support'],
    display: SANS,
  },
  general: {
    eyebrow: 'Made with care',
    h1: (n) => `${n}, <em>made simple</em>`,
    cta: 'Get in touch',
    second: 'Learn more',
    audience: 'People who are new to it and want a quick, clear answer on their phone or laptop',
    goal: 'Get in touch or place an order',
    summary: (w) =>
      `A modern website for ${w.toLowerCase()} that explains what you offer and makes it easy to get in touch.`,
    features: [
      'See what you offer at a glance',
      'Send a message or place a request',
      'Read honest reviews from others',
    ],
    display: SANS,
  },
};

const hashOf = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) & 0x7fffffff;
};
const DEFAULT_NAME: Record<string, string> = {
  bakery: 'My Bakery',
  restaurant: 'My Restaurant',
  blog: 'My Blog',
  portfolio: 'My Portfolio',
  shop: 'My Shop',
  wellness: 'My Studio',
  salon: 'My Salon',
  tech: 'My Product',
  business: 'My Business',
  education: 'My Academy',
  realestate: 'My Properties',
  medical: 'My Clinic',
  event: 'Our Event',
  nonprofit: 'My Cause',
  travel: 'My Stay',
  trades: 'My Company',
  personal: 'My Site',
  general: 'My Project',
};

function baseBrief(kind: 'website' | 'mobile', request: string): SampleBrief {
  const text = request.trim().replace(/\s+/g, ' ');
  const called =
    /\b(?:called|named)\s+"?([A-Za-z0-9'& ]{2,30}?)"?(?:[,.]|\s+(?:with|that|for|and)\b|$)/i.exec(text)?.[1];
  const forWhat =
    /\b(?:for|about)\s+(?:my |our |a |an |the )?([a-z0-9' -]{3,32}?)(?:\s+(?:with|that|where|and|so)\b|[,.]|$)/i.exec(
      text,
    )?.[1];
  const pb: Playbook = kind === 'mobile' ? playbookById('general') : playbookFor(text);
  const typed = /\b([a-z][a-z' -]{2,22}?)\s+(?:web\s?site|site|blog|portfolio|shop|store)\b/i
    .exec(text)?.[1]
    ?.split(/\s+/)
    .filter(
      (w) =>
        !/^(?:a|an|the|my|our|me|new|online|simple|modern|nice|good|create|make|build|design|need|want|please|i|for|and)$/i.test(
          w,
        ),
    )
    .join(' ');
  const guess = forWhat
    ? title(forWhat.trim())
    : typed && typed.length > 2
      ? title(typed)
      : DEFAULT_NAME[pb.id]!;
  const base = called ?? guess;
  const name = (called ? base : kind === 'mobile' ? `${base} App` : base).slice(0, 60);
  const phone = kind === 'mobile';
  const h = hashOf(text.toLowerCase());
  const pal = phone ? (PALETTES.find((p) => p.match.test(text)) ?? DEFAULT_PALETTE) : null;
  const look = pal
    ? { mood: pal.mood, colors: pal.colors.map(([n, hex]) => ({ name: n, hex })), style: pal.style }
    : (() => {
        const one = pb.palettes[h % pb.palettes.length]!;
        return {
          mood: one.mood,
          colors: one.colors.map(([n, hex]) => ({ name: n, hex })),
          style: pb.style,
          fonts: pb.fonts[(h >> 4) % pb.fonts.length]!,
          layout: pb.hero.layouts[(h >> 8) % pb.hero.layouts.length]!,
        };
      })();
  return {
    name,
    summary: phone
      ? `A simple, good-looking phone app for ${base.toLowerCase()}, so people can do what they came for in a few taps.`
      : pb.summary(called ?? base),
    audience: phone
      ? 'People who are new to it and want a quick, clear answer on their phone or laptop'
      : pb.audience,
    goal: phone ? 'Open the app every day and finish the main task' : pb.goal,
    pages: phone
      ? [
          { name: 'Welcome', what: 'A friendly start screen with one big button' },
          { name: 'Home', what: 'Today at a glance, with the most important things first' },
          { name: 'Browse', what: 'A list of everything, with search' },
          { name: 'Profile', what: 'Settings and personal details' },
        ]
      : pb.pages.map((g) => ({ name: g.name, what: g.what })),
    features: phone
      ? ['See today at a glance', 'Add something new in two taps', 'Find anything with search']
      : pb.features,
    ...(phone ? {} : { type: pb.id, sections: pb.pages.map((g) => ({ page: g.name, blocks: g.sections })) }),
    look,
    content: ['Example names, prices and reviews you can replace later'],
    assumptions: [
      `I picked colours, fonts and a layout that suit ${phone ? 'this kind of app' : `a ${pb.label.toLowerCase()}`}`,
      'Everything is shown in your own language, with example text for now',
    ],
    questions: called ? [] : ['What is the real name of your business or project?'],
  };
}

/* ── Builds ─────────────────────────────────────────────────────────────────── */

/** Cuts at a word boundary so a label never ends mid-word. */
const label = (s: string, max: number) => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 8)).trim();
};

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

interface Parsed {
  name: string;
  summary: string;
  goal: string;
  pages: string[];
  features: string[];
  colors: string[];
  request: string;
  kind?: string;
  fonts?: string;
  layout?: string;
  seed?: string;
  headline?: string;
  cta?: string;
  radius?: number;
  btn?: string;
  h1size?: string;
}

function parsePrompt(user: string): Parsed {
  const line = (label: string) => new RegExp(`^${label}: (.+)$`, 'm').exec(user)?.[1]?.trim() ?? '';
  const block = (label: string) => {
    const m = new RegExp(`^${label}:\\n((?:- .+\\n?)+)`, 'm').exec(user)?.[1] ?? '';
    return m
      .split('\n')
      .map((l) => l.replace(/^- /, '').trim())
      .filter(Boolean);
  };
  const hexes = [...line('Colours').matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0]);
  const request = /Request: ([\s\S]*)$/.exec(user)?.[1]?.trim() ?? 'your idea';
  return {
    name: line('Name') || title(request.split(/\s+/).slice(0, 3).join(' ')) || 'My Project',
    summary: line('What it is') || request,
    goal: line('What people should do') || 'Get started',
    pages: block('Pages or screens').map((p) => p.split(':')[0]!.trim()),
    features: block('Things people can do'),
    colors: hexes,
    request,
    kind:
      line('Kind of site')
        .toLowerCase()
        .replace(/[^a-z]/g, '') || undefined,
    fonts: line('Fonts').toLowerCase() || undefined,
    layout: line('Top of the page').toLowerCase() || undefined,
    seed: /Variation seed: ([a-z0-9]+)/i.exec(user)?.[1],
  };
}

/** Is this colour light? (so text on it can be dark) */
function light(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 150;
}

function tokens(colors: string[]) {
  const [bg = '#f6f7fb', brand = '#4f46e5', accent = '#38bdf8', ink = '#161a2b'] = colors;
  const dark = !light(bg);
  return {
    bg,
    brand,
    accent,
    text: dark ? '#f4f4f6' : ink,
    muted: dark ? '#a9a9b6' : '#5b6176',
    surface: dark ? 'rgba(255,255,255,.06)' : '#ffffff',
    line: dark ? 'rgba(255,255,255,.12)' : 'rgba(22,26,43,.10)',
    onBrand: light(brand) ? '#161a2b' : '#ffffff',
  };
}

const ICONS = [
  '<path d="M12 3l2.4 5 5.6.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.6-.8z"/>',
  '<path d="M4 12l5 5L20 6"/>',
  '<path d="M12 21s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 11c0 5.5-7 10-7 10z"/>',
  '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 12h6M12 9v6"/>',
];
const icon = (i: number) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[i % ICONS.length]}</svg>`;

/* ── The website: one section per page in the plan, nothing more ────────────── */

type PageKind =
  | 'about'
  | 'contact'
  | 'menu'
  | 'pricing'
  | 'gallery'
  | 'posts'
  | 'shop'
  | 'steps'
  | 'faq'
  | 'reviews'
  | 'services'
  | 'team'
  | 'generic';
const PAGE_KINDS: [PageKind, RegExp][] = [
  ['contact', /contact|get in touch|reach|book|reserv|visit us|find us/i],
  ['about', /about|story|team|who we are|our/i],
  [
    'menu',
    /menu|classes|schedule|timetable|listings?|stays?|rooms?|properties|courses?|experience|programme|program\b|rentals?/i,
  ],
  ['team', /^(?:our\s+)?(?:team|people|staff|doctors?|stylists?)$/i],
  ['pricing', /pric|plans?|rates?|packages?/i],
  ['gallery', /gallery|work|portfolio|projects?|case stud/i],
  ['posts', /blog|posts?|articles?|news|journal|stories|writing/i],
  ['shop', /shop|products?|store|collection|catalog/i],
  ['steps', /how it works|process|steps|how we/i],
  ['faq', /faq|questions/i],
  ['reviews', /review|testimonial|love|customers?/i],
  ['services', /services?|offer|features?|what we|solutions?/i],
];
const kindOfPage = (name: string): PageKind => PAGE_KINDS.find(([, re]) => re.test(name))?.[0] ?? 'generic';
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'page';

const MENU_LEAD: Record<string, string> = {
  bakery: 'Made fresh, priced fairly. Ask us about anything you do not see.',
  restaurant: 'Cooked to order. Tell us about any allergy and we will look after you.',
  wellness: 'Every class is open to every level. Your first visit is on us.',
  salon: 'Prices start from. Your stylist will confirm after a short chat.',
  education: 'Small groups, clear outcomes and a free trial lesson.',
  realestate: 'A few places we love right now. Ask for a viewing.',
  travel: 'Prices per night, breakfast and taxes included.',
  event: 'The plan for the day. Times may shift a little.',
  personal: 'Where I have worked and what I learned.',
};
const PB_IDS = new Set([
  'bakery',
  'restaurant',
  'blog',
  'portfolio',
  'shop',
  'wellness',
  'salon',
  'tech',
  'business',
  'education',
  'realestate',
  'medical',
  'event',
  'nonprofit',
  'travel',
  'trades',
  'personal',
  'general',
]);
type Row = [string, string, string];
const MENU: Partial<Record<Arch, Row[]>> = {
  bakery: [
    ['Sourdough loaf', 'Slow-risen, crackly crust, soft inside', '$7'],
    ['Butter croissant', 'Flaky, golden and still warm at 8am', '$3.50'],
    ['Chocolate babka', 'Dark chocolate and a pinch of sea salt', '$9'],
    ['Seasonal fruit tart', 'Whatever is ripe this week', '$6.50'],
    ['Cinnamon roll', 'Soft, sticky and big enough to share', '$4.50'],
    ['Celebration cake', 'Made to order, serves 8 to 12', '$42'],
  ],
  restaurant: [
    ['Burrata and tomatoes', 'Basil oil, grilled bread', '$12'],
    ['Wood-fired margherita', 'San Marzano, mozzarella, basil', '$14'],
    ['Slow-braised short rib', 'Creamy polenta, red wine jus', '$26'],
    ['Catch of the day', 'Lemon butter, seasonal greens', '$24'],
    ['Wild mushroom risotto', 'Parmesan, thyme, truffle oil', '$19'],
    ['Warm chocolate fondant', 'Vanilla ice cream', '$9'],
  ],
  wellness: [
    ['Morning flow', 'Gentle, strengthening, every day at 7:00', '$18'],
    ['Lunchtime reset', '30 minutes to breathe and stretch, 12:30', '$12'],
    ['Strength and mobility', 'Tue and Thu at 18:30, all levels', '$20'],
    ['Evening unwind', 'Slow and restorative, Fridays at 19:00', '$18'],
    ['Beginner’s course', 'Four weeks, small group', '$60'],
    ['Private session', 'One to one, your pace', '$55'],
  ],
};
const PRODUCTS: Row[] = [
  ['Everyday tote', 'Heavy canvas, inside pocket', '$38'],
  ['Ceramic mug', 'Hand-glazed, holds 350ml', '$24'],
  ['Linen shirt', 'Relaxed fit, washed soft', '$72'],
  ['Notebook set', 'Three lay-flat notebooks', '$18'],
  ['Soy candle', 'Cedar and orange, 40-hour burn', '$28'],
  ['Wool throw', 'Warm, light, made to last', '$95'],
];
const POSTS: [string, string, string, string][] = [
  [
    'Five small habits that made me a calmer writer',
    'What actually changed when I stopped chasing big resolutions.',
    'Nov 28',
    '5 min',
  ],
  [
    'Why I keep a notebook for ideas I will never use',
    'A short defence of messy, unfinished thoughts.',
    'Nov 14',
    '4 min',
  ],
  [
    'The simplest way to start something new',
    'Make it small, make it today, tell one person.',
    'Oct 30',
    '3 min',
  ],
  ['What I read this month', 'Four books, two essays and one surprise.', 'Oct 12', '6 min'],
];
const WORKS: [string, string][] = [
  ['Nordlys brand identity', 'Branding'],
  ['Harbour & Co. website', 'Web design'],
  ['Field notes, a photo series', 'Photography'],
  ['Lumen app screens', 'Product'],
  ['Atlas poster set', 'Print'],
  ['Wren packaging', 'Packaging'],
];
const PLANS: [string, string, string, string[]][] = [
  ['Starter', '$0', 'For trying it out', ['One project', 'Community help']],
  [
    'Pro',
    '$12',
    'For people who use it every day',
    ['Unlimited projects', 'Priority help', 'Custom colours'],
  ],
  ['Team', '$29', 'For small teams', ['Everything in Pro', 'Shared workspace', 'Admin controls']],
];
const REVIEWS: [string, string][] = [
  ['“Exactly what I hoped for, and so easy to use.”', 'Amira K.'],
  ['“Friendly, quick and a joy from start to finish.”', 'Daniel R.'],
  ['“I tell everyone about it. Highly recommended.”', 'Sofia M.'],
];
const FAQS: [string, string][] = [
  [
    'How do I get started?',
    'Send us a short message from the contact section and we will reply the same day.',
  ],
  [
    'How long does it take?',
    'Most requests are done within a few days, and we will tell you the date up front.',
  ],
  ['Can I change my mind later?', 'Yes. Tell us what you would like different and we will update it.'],
];

function website(p: Parsed): string {
  const t = tokens(p.colors);
  const pb =
    p.kind && PB_IDS.has(p.kind) ? playbookById(p.kind) : playbookFor(`${p.request} ${p.name} ${p.summary}`);
  const arch = pb.id;
  const seed = hashOf(p.seed ?? `${p.name}${p.request}`);
  const fonts = p.fonts && ['serif', 'sans', 'rounded', 'mono'].includes(p.fonts) ? p.fonts : pb.fonts[0]!;
  const layout =
    p.layout && ['split', 'center', 'left-visual', 'poster'].includes(p.layout)
      ? p.layout
      : pb.hero.layouts[0]!;
  const radius = p.radius ?? [10, 18, 28][seed % 3]!;
  const btnR = p.btn ?? ['999px', '14px', '6px'][(seed >> 3) % 3]!;
  const display = { serif: SERIF, sans: SANS, rounded: ROUND, mono: MONO }[fonts]!;
  const bodyFont = fonts === 'mono' ? MONO : fonts === 'rounded' ? ROUND : SANS;
  const copy = {
    eyebrow: pb.hero.eyebrow,
    h1: (n: string) => p.headline ?? pb.hero.h1.replace('{name}', n),
    cta: p.cta ?? pb.hero.cta,
    second: pb.hero.second,
    audience: pb.audience,
    goal: pb.goal,
    features: pb.features,
  };
  const MENU_ROWS: Row[] =
    pb.rows ??
    (p.features.length ? p.features : pb.features).map((f): Row => [
      f.split(/[.,;]/)[0]!.slice(0, 40),
      f,
      '',
    ]);
  const MONEY = MENU_ROWS.some((r) => r[2]);
  const PRODUCT_ROWS = pb.products ?? PRODUCTS;
  const POST_ROWS = pb.posts ?? POSTS;
  const WORK_ROWS = pb.works ?? WORKS;
  const PLAN_ROWS = pb.plans ?? PLANS;
  const REVIEW_ROWS = pb.quotes ?? REVIEWS;
  const pages = (p.pages.length ? p.pages : pb.pages.map((g) => g.name)).slice(0, 8);
  const rest = pages.filter((n) => !/^home$/i.test(n));
  const contact = rest.find((n) => kindOfPage(n) === 'contact');
  const idOf = (n: string) => (n === contact ? 'contact' : slugOf(n));
  const first = rest.find((n) => n !== contact);
  const target = contact ? '#contact' : first ? `#${idOf(first)}` : '#top';
  const second = first ? `#${idOf(first)}` : '#top';
  const nav = rest.map((n) => `<a href="#${idOf(n)}">${esc(n)}</a>`).join('');
  const cta = label(copy.cta, 24);

  const sec = (n: string, i: number, inner: string, lead = '') =>
    `<section id="${idOf(n)}"${i % 2 ? ' class="alt"' : ''}><div class="wrap"><h2 class="reveal">${esc(n)}</h2>${lead ? `<p class="sub reveal">${esc(lead)}</p>` : ''}${inner}</div></section>`;
  const rows = (items: Row[], money = true) =>
    `<div class="rows">${items
      .map(
        ([a, b, c], i) =>
          `<div class="row reveal" style="--d:${i * 50}ms"><div><b>${esc(a)}</b><span>${esc(b)}</span></div>${money ? `<i></i><em>${esc(c)}</em>` : ''}</div>`,
      )
      .join('')}</div>`;
  const cards = (items: string[]) =>
    `<div class="grid">${items
      .map(
        (f, i) =>
          `<article class="card reveal" style="--d:${i * 70}ms"><span class="ic">${icon(i)}</span><h3>${esc(f.split(/[.,;]/)[0]!.slice(0, 48))}</h3><p>${esc(f)}. ${esc(p.name)} keeps it simple, friendly and done well.</p></article>`,
      )
      .join('')}</div>`;

  const body = (n: string, i: number): string => {
    switch (kindOfPage(n)) {
      case 'menu': {
        return sec(
          n,
          i,
          rows(MENU_ROWS, MONEY),
          MENU_LEAD[arch] ?? 'Clear details, fair prices. Ask us about anything you do not see.',
        );
      }
      case 'shop':
        return sec(
          n,
          i,
          `<div class="grid">${PRODUCT_ROWS.map(
            ([a, b, c], k) =>
              `<article class="prod reveal" style="--d:${k * 60}ms"><div class="pic" style="--h:${k * 47}deg"></div><div class="pmeta"><b>${esc(a)}</b><span>${esc(b)}</span></div><div class="buy"><em>${esc(c)}</em><button class="btn ghost add" type="button">Add</button></div></article>`,
          ).join('')}</div><p class="cart reveal"><span id="cartn">0</span> in your basket</p>`,
          'A small range, chosen with care.',
        );
      case 'posts':
        return sec(
          n,
          i,
          `<div class="posts">${POST_ROWS.map(
            ([a, b, c, d], k) =>
              `<article class="post reveal" style="--d:${k * 60}ms"><small>${esc(c)} · ${esc(d)} read</small><h3>${esc(a)}</h3><p>${esc(b)}</p><a href="#contact" class="more">Keep reading →</a></article>`,
          ).join('')}</div>`,
          'The newest writing, in plain words.',
        );
      case 'gallery':
        return sec(
          n,
          i,
          `<div class="mosaic">${WORK_ROWS.map(
            ([a, b], k) =>
              `<figure class="tile reveal k${k}" style="--d:${k * 60}ms;--h:${k * 53}deg"><figcaption><small>${esc(b)}</small><b>${esc(a)}</b></figcaption></figure>`,
          ).join('')}</div>`,
          'A few recent projects.',
        );
      case 'pricing':
        return sec(
          n,
          i,
          `<div class="grid">${PLAN_ROWS.map(
            ([a, b, c, d], k) =>
              `<article class="card plan reveal${k === 1 ? ' pop' : ''}" style="--d:${k * 70}ms"><h3>${esc(a)}</h3><p class="price"><b>${esc(b)}</b>/month</p><p>${esc(c)}</p><ul>${d.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><a class="btn ${k === 1 ? 'primary' : 'ghost'}" href="${target}">Choose ${esc(a)}</a></article>`,
          ).join('')}</div>`,
          'Simple plans. Change or cancel any time.',
        );
      case 'services':
        return sec(
          n,
          i,
          cards(p.features.length ? p.features.slice(0, 6) : copy.features),
          'What you can count on.',
        );
      case 'team':
        return sec(
          n,
          i,
          `<div class="grid">${(
            pb.team ?? [
              ['Alex Morgan', 'Founder'],
              ['Priya Shah', 'Lead'],
              ['Tom Becker', 'Support'],
            ]
          )
            .map(
              ([a, b], k) =>
                `<article class="card reveal" style="--d:${k * 70}ms"><div class="pic" style="--h:${k * 70}deg;margin-bottom:14px"></div><h3>${esc(a)}</h3><p>${esc(b)}</p></article>`,
            )
            .join('')}</div>`,
          'The people who will look after you.',
        );
      case 'steps':
        return sec(
          n,
          i,
          `<div class="steps">${[
            'Say hello|Tell us what you need in a sentence or two.',
            'We get to work|We do the hard part and keep you in the loop.',
            'Enjoy the result|Simple, beautiful and ready to use.',
          ]
            .map((x, k) => {
              const [h, d] = x.split('|');
              return `<div class="step reveal" style="--d:${k * 90}ms"><h3>${h}</h3><p>${d}</p></div>`;
            })
            .join('')}</div>`,
        );
      case 'faq':
        return sec(
          n,
          i,
          `<div class="faq">${FAQS.map(([q, a]) => `<details class="reveal"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>`,
        );
      case 'reviews':
        return sec(
          n,
          i,
          `<div class="grid">${REVIEW_ROWS.map(([q, a], k) => `<figure class="card quote reveal" style="--d:${k * 70}ms"><blockquote>${esc(q)}</blockquote><figcaption>${esc(a)}</figcaption></figure>`).join('')}</div>`,
        );
      case 'about':
        return sec(
          n,
          i,
          `<div class="about"><div class="reveal"><p class="big">${esc(p.summary)}</p><p class="sub">${esc(copy.audience)}.</p></div><ul class="facts reveal">${(p
            .features.length
            ? p.features
            : copy.features
          )
            .slice(0, 3)
            .map((f) => `<li>${esc(f)}</li>`)
            .join('')}</ul></div>`,
        );
      case 'contact':
        return `<section id="contact"${i % 2 ? ' class="alt"' : ''}><div class="wrap"><h2 class="reveal">${esc(n)}</h2><p class="sub reveal">${esc(copy.goal)}. Write a few words and we will get back to you.</p><div class="contact"><form class="reveal"><label>Your name<input name="name" required autocomplete="name"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Message<textarea name="message" rows="4" required></textarea></label><button class="btn primary" type="submit">Send message</button></form><div class="ok" role="status"><b>Thank you!</b> Your message is on its way. We usually reply the same day.</div><ul class="details reveal"><li><b>Email</b>hello@example.com</li><li><b>Phone</b>+1 555 010 0199</li><li><b>Hours</b>Mon–Sat, 8:00–18:00</li></ul></div></div></section>`;
      default:
        return sec(n, i, cards(p.features.length ? p.features.slice(0, 6) : copy.features), p.summary);
    }
  };
  const sections = rest.map((n, i) => body(n, i)).join('\n');

  const LISTY = ['bakery', 'restaurant', 'salon', 'education', 'realestate', 'travel', 'event'];
  const TITLE: Record<string, [string, string]> = {
    bakery: ['Today’s bakes', 'Fresh and ready'],
    restaurant: ['Tonight', 'Cooked to order'],
    salon: ['Popular today', 'Book your time'],
    education: ['Next courses', 'Seats are limited'],
    realestate: ['Just listed', 'Viewings this week'],
    travel: ['Popular stays', 'Breakfast included'],
    event: ['The plan', 'Times may shift'],
  };
  const visual = (() => {
    if (LISTY.includes(arch)) {
      const m = MENU_ROWS.slice(0, 3);
      const [h, sub] = TITLE[arch] ?? ['Popular', 'Ready for you'];
      return `<div class="glass a"><b>${esc(h)}</b><span>${esc(sub)}</span><div class="mini">${m.map(([a, , c]) => `<p><span>${esc(a)}</span><em>${esc(c)}</em></p>`).join('')}</div></div><div class="glass b"><b>${pb.hours ? 'Open' : 'Say hello'}</b><span>${esc(pb.hours ?? 'We reply the same day')}</span></div><div class="glass c round">${pb.emoji}</div>`;
    }
    switch (arch) {
      case 'blog':
      case 'nonprofit':
        return `<div class="glass a stack"><small>Newest</small><b>${esc(POST_ROWS[0]![0])}</b><span>${esc(POST_ROWS[0]![2])} · ${esc(POST_ROWS[0]![3])}</span></div><div class="glass b"><b>${esc(POST_ROWS[1]![0].slice(0, 28))}…</b></div><div class="glass c round">${pb.emoji}</div>`;
      case 'portfolio':
      case 'trades':
        return `<div class="glass a mosaic-mini">${[0, 1, 2, 3].map((k) => `<i style="--h:${k * 60}deg"></i>`).join('')}</div><div class="glass b"><b>${arch === 'trades' ? 'Free quote' : 'Selected work'}</b><span>${arch === 'trades' ? 'Reply within a day' : 'Open for projects'}</span></div>`;
      case 'shop':
        return `<div class="glass a"><b>${esc(PRODUCT_ROWS[0]![0])}</b><span>${esc(PRODUCT_ROWS[0]![1])}</span><div class="pic" style="--h:10deg;height:110px;margin-top:14px"></div></div><div class="glass b"><b>${esc(PRODUCT_ROWS[1]![2])}</b><span>Free delivery</span></div><div class="glass c"><b>New in</b></div>`;
      case 'wellness':
      case 'medical':
        return `<div class="glass a rings"><i></i><i></i><i></i></div><div class="glass b"><b>${arch === 'medical' ? 'Next free slot' : 'Next class'}</b><span>${arch === 'medical' ? 'Tomorrow, 9:30' : 'Today, 18:30'}</span></div>`;
      default:
        return `<div class="glass a"><b>This week</b><span>Everything in one calm place</span><div class="bars"><i style="height:38%"></i><i style="height:62%"></i><i style="height:48%"></i><i style="height:80%"></i><i style="height:66%"></i><i style="height:94%"></i></div></div><div class="glass b"><b>New</b><span>Fresh and ready for you</span></div><div class="glass c"><b>Loved</b><span>By people like you</span></div>`;
    }
  })();
  const centered = layout === 'center';
  const poster = layout === 'poster';
  const heroCls = `${p.h1size === 'xl' ? ' h-xl' : p.h1size === 'sm' ? ' h-sm' : ''}${centered ? ' center' : ''}${layout === 'left-visual' ? ' flip' : ''}${poster ? ' poster' : ''}`;

  const css = `:root{--bg:${t.bg};--brand:${t.brand};--accent:${t.accent};--text:${t.text};--muted:${t.muted};--surface:${t.surface};--line:${t.line};--on-brand:${t.onBrand};--radius:${radius}px;--btn-r:${btnR};--display:${display};--body:${bodyFont};--shadow:0 1px 2px rgba(0,0,0,.06),0 12px 32px -12px rgba(0,0,0,.25)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);font:1.0625rem/1.6 var(--body);-webkit-font-smoothing:antialiased}
::selection{background:var(--brand);color:var(--on-brand)}a{color:inherit;text-decoration:none}
.wrap{width:min(1120px,100% - 40px);margin-inline:auto}
header{position:sticky;top:0;z-index:20;backdrop-filter:blur(14px);background:color-mix(in srgb,var(--bg) 78%,transparent);border-bottom:1px solid transparent;transition:border-color .25s,box-shadow .25s}
header.scrolled{border-color:var(--line);box-shadow:0 8px 24px -16px rgba(0,0,0,.35)}
.bar{display:flex;align-items:center;justify-content:space-between;height:68px;gap:16px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;letter-spacing:-.01em;font-family:var(--display)}
.mark{width:30px;height:30px;border-radius:10px;background:linear-gradient(135deg,var(--brand),var(--accent))}
nav{display:flex;gap:26px;color:var(--muted);font-size:.95rem;margin-left:auto;margin-right:12px}nav a:hover{color:var(--text)}
.btn{display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 24px;border-radius:var(--btn-r);border:1px solid transparent;font:600 1rem inherit;cursor:pointer;transition:transform .15s,box-shadow .2s,background .2s}
.btn.primary{background:linear-gradient(135deg,var(--brand),color-mix(in srgb,var(--brand) 70%,var(--accent)));color:var(--on-brand);box-shadow:0 10px 24px -10px var(--brand)}
.btn.primary:hover{transform:translateY(-2px);box-shadow:0 16px 30px -10px var(--brand)}
.btn.ghost{border-color:var(--line);background:var(--surface);color:var(--text)}.btn.ghost:hover{transform:translateY(-2px)}
.btn:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid color-mix(in srgb,var(--brand) 55%,transparent);outline-offset:3px}
.menu{display:none;background:none;border:1px solid var(--line);border-radius:12px;width:44px;height:44px;color:var(--text);cursor:pointer}
.hero{position:relative;overflow:hidden;padding:clamp(56px,9vw,120px) 0 clamp(64px,9vw,120px)}
.hero:before,.hero:after{content:"";position:absolute;border-radius:50%;filter:blur(70px);opacity:.5;z-index:0}
.hero:before{width:420px;height:420px;background:var(--brand);top:-120px;right:-80px}.hero:after{width:340px;height:340px;background:var(--accent);bottom:-140px;left:-80px;opacity:.35}
.hero .wrap{position:relative;z-index:1;display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center}
.hero.h-xl h1{font-size:clamp(3rem,7vw + 1rem,6.2rem)}.hero.h-sm h1{font-size:clamp(2rem,3.4vw + 1rem,3.2rem)}.hero.flip .visual{order:-1;justify-self:start}.hero.flip .wrap{grid-template-columns:.9fr 1.1fr}.hero.poster .wrap{grid-template-columns:1fr}.hero.poster h1{font-size:clamp(3rem,9vw,7rem);line-height:.98}.hero.poster .lead{max-width:42rem}.strip{display:flex;flex-wrap:wrap;gap:10px;margin:36px 0 0;padding:0;list-style:none}.strip li{padding:8px 16px;border-radius:999px;border:1px solid var(--line);background:var(--surface);font-size:.9rem;color:var(--muted)}
.hero.center .wrap{grid-template-columns:1fr;text-align:center;justify-items:center}.hero.center .lead{margin-inline:auto}.hero.center .cta{justify-content:center}
.eyebrow{display:inline-block;padding:6px 14px;border-radius:999px;background:var(--surface);border:1px solid var(--line);font-size:.85rem;color:var(--muted);margin-bottom:20px}
h1,h2,h3{font-family:var(--display)}
h1{font-size:clamp(2.4rem,5.4vw + 1rem,4.4rem);line-height:1.04;letter-spacing:-.025em;margin:0 0 20px}
h1 em{font-style:normal;background:linear-gradient(120deg,var(--brand),var(--accent));-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{color:var(--muted);font-size:clamp(1.05rem,1vw + .9rem,1.3rem);max-width:34rem;margin:0 0 30px}
.cta{display:flex;flex-wrap:wrap;gap:12px}
.visual{position:relative;aspect-ratio:1/1;max-width:460px;width:100%;justify-self:end}
.glass{position:absolute;border-radius:24px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow);backdrop-filter:blur(8px);padding:20px}
.glass.a{inset:8% 14% 22% 0;background:linear-gradient(160deg,color-mix(in srgb,var(--brand) 24%,var(--surface)),var(--surface))}
.glass.b{right:0;bottom:6%;width:56%;animation:float 6s ease-in-out infinite}.glass.c{left:6%;bottom:0;width:42%;animation:float 7s ease-in-out -2s infinite}
.glass.c.round{width:84px;height:84px;display:grid;place-items:center;font-size:2.2rem;padding:0;border-radius:50%}
.glass b{display:block;font-size:1.05rem}.glass span{color:var(--muted);font-size:.85rem}.glass small{color:var(--muted);text-transform:uppercase;letter-spacing:.08em;font-size:.7rem}
.mini{margin-top:16px;display:grid;gap:10px}.mini p{display:flex;justify-content:space-between;gap:10px;margin:0;border-bottom:1px dashed var(--line);padding-bottom:8px}.mini em{font-style:normal;font-weight:700;color:var(--brand)}
.bars{display:flex;align-items:flex-end;gap:8px;height:110px;margin-top:18px}.bars i{flex:1;border-radius:8px 8px 4px 4px;background:linear-gradient(var(--accent),var(--brand));opacity:.9}
.mosaic-mini{display:grid;grid-template-columns:1fr 1fr;gap:10px}.mosaic-mini i{border-radius:14px;background:linear-gradient(135deg,hsl(calc(var(--h) + 10) 70% 62%),var(--brand))}
.rings{display:grid;place-items:center}.rings i{position:absolute;border-radius:50%;border:2px solid var(--brand);opacity:.5}.rings i:nth-child(1){inset:18%}.rings i:nth-child(2){inset:34%;opacity:.7}.rings i:nth-child(3){inset:46%;background:var(--accent);border:0}
.pic{border-radius:14px;aspect-ratio:4/3;background:linear-gradient(135deg,hsl(calc(var(--h) + 20) 65% 70%),color-mix(in srgb,var(--brand) 60%,var(--accent)))}
@keyframes float{50%{transform:translateY(-10px)}}
section{padding:clamp(56px,8vw,104px) 0;scroll-margin-top:72px}section.alt{background:color-mix(in srgb,var(--surface) 70%,transparent)}
h2{font-size:clamp(1.8rem,2.6vw + 1rem,2.8rem);letter-spacing:-.02em;line-height:1.1;margin:0 0 14px}.sub{color:var(--muted);max-width:40rem;margin:0 0 44px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:20px}
.card{padding:26px;border-radius:var(--radius);background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow);transition:transform .2s,box-shadow .2s}
.card:hover{transform:translateY(-4px)}.card h3{margin:16px 0 8px;font-size:1.15rem}.card p{margin:0;color:var(--muted);font-size:.98rem}
.ic{display:grid;place-items:center;width:46px;height:46px;border-radius:14px;background:color-mix(in srgb,var(--brand) 16%,transparent);color:var(--brand)}
.rows{display:grid;gap:4px;max-width:760px}.row{display:flex;align-items:baseline;gap:12px;padding:16px 0;border-bottom:1px solid var(--line)}.row div{flex:none;max-width:70%}.row b{display:block;font:600 1.15rem var(--display)}.row span{color:var(--muted);font-size:.95rem}.row i{flex:1;border-bottom:2px dotted var(--line);transform:translateY(-4px)}.row em{font-style:normal;font-weight:700;color:var(--brand);font-size:1.1rem}
.prod{display:grid;gap:12px;padding:16px;border-radius:var(--radius);background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow)}.pmeta b{display:block}.pmeta span{color:var(--muted);font-size:.92rem}.buy{display:flex;align-items:center;justify-content:space-between}.buy em{font-style:normal;font-weight:700}.buy .btn{height:38px;padding:0 16px}
.cart{margin-top:24px;color:var(--muted)}.cart span{font-weight:700;color:var(--brand)}
.posts{display:grid;gap:0;max-width:760px}.post{padding:26px 0;border-bottom:1px solid var(--line)}.post small{color:var(--muted)}.post h3{font-size:1.5rem;line-height:1.2;margin:6px 0 8px}.post p{margin:0 0 10px;color:var(--muted)}.more{color:var(--brand);font-weight:600}
.mosaic{display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:190px;gap:14px}.tile{margin:0;border-radius:var(--radius);position:relative;overflow:hidden;background:linear-gradient(135deg,hsl(calc(var(--h) + 10) 70% 60%),color-mix(in srgb,var(--brand) 70%,var(--accent)));transition:transform .25s}
.tile:hover{transform:scale(1.02)}.tile.k0,.tile.k3{grid-row:span 2}.tile.k4{grid-column:span 2}
.tile figcaption{position:absolute;inset:auto 0 0 0;padding:14px 16px;background:linear-gradient(transparent,rgba(0,0,0,.55));color:#fff}.tile small{display:block;opacity:.8;text-transform:uppercase;letter-spacing:.08em;font-size:.7rem}
.plan .price{margin:6px 0 4px;color:var(--text)}.plan .price b{font-size:2.2rem;letter-spacing:-.02em}.plan ul{padding:0 0 0 18px;margin:12px 0 20px;color:var(--muted)}.plan.pop{border-color:var(--brand);box-shadow:0 20px 40px -20px var(--brand)}
.quote blockquote{margin:0 0 14px;font:1.15rem/1.5 var(--display)}.quote figcaption{color:var(--muted);font-size:.92rem}
.about{display:grid;grid-template-columns:1.2fr .8fr;gap:48px;align-items:start}.big{font:clamp(1.3rem,1.6vw + 1rem,1.9rem)/1.35 var(--display);margin:0 0 16px}.about .sub{margin:0}
.facts{list-style:none;margin:0;padding:0;display:grid;gap:12px}.facts li{padding:16px 18px;border-radius:14px;border:1px solid var(--line);background:var(--surface)}
.steps{counter-reset:s;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px}
.step{counter-increment:s;padding:26px;border-radius:var(--radius);border:1px dashed var(--line)}.step:before{content:counter(s);display:grid;place-items:center;width:38px;height:38px;border-radius:50%;background:var(--brand);color:var(--on-brand);font-weight:700;margin-bottom:14px}.step h3{margin:0 0 6px}.step p{margin:0;color:var(--muted)}
.faq{max-width:720px;display:grid;gap:10px}.faq details{border:1px solid var(--line);border-radius:14px;padding:16px 18px;background:var(--surface)}.faq summary{cursor:pointer;font-weight:600}.faq p{margin:10px 0 0;color:var(--muted)}
.contact{display:grid;grid-template-columns:1fr 1fr;gap:48px;align-items:start}
form{display:grid;gap:14px;max-width:520px}label{display:grid;gap:6px;font-size:.92rem;color:var(--muted)}
input,textarea{font:inherit;color:var(--text);padding:14px 16px;border-radius:14px;border:1px solid var(--line);background:var(--surface)}
.details{list-style:none;margin:0;padding:0;display:grid;gap:16px}.details li{padding:16px 18px;border-radius:14px;border:1px solid var(--line);background:var(--surface)}.details b{display:block;color:var(--muted);font-size:.8rem;text-transform:uppercase;letter-spacing:.08em;margin-bottom:2px}
.ok{display:none;padding:18px 20px;border-radius:16px;background:color-mix(in srgb,var(--accent) 20%,var(--surface));border:1px solid var(--line)}
footer{padding:36px 0;color:var(--muted);font-size:.92rem;border-top:1px solid var(--line)}.foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}
.js .reveal{opacity:0;transform:translateY(18px);transition:opacity .6s ease var(--d,0ms),transform .6s ease var(--d,0ms)}.reveal.in{opacity:1;transform:none}
@media(max-width:860px){.hero .wrap,.about,.contact{grid-template-columns:1fr}.visual{justify-self:center;max-width:360px}.mosaic{grid-template-columns:1fr 1fr}.tile.k4{grid-column:auto}nav{display:none;position:absolute;top:68px;left:0;right:0;flex-direction:column;gap:0;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 20px;margin:0}nav.open{display:flex}nav a{padding:14px 0}.menu{display:grid;place-items:center}header .btn.primary{display:none}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.reveal{opacity:1;transform:none}html{scroll-behavior:auto}}
`;
  const js = `const header=document.querySelector('header');
addEventListener('scroll',()=>header.classList.toggle('scrolled',scrollY>8),{passive:true});
const nav=document.querySelector('nav');document.querySelector('.menu').addEventListener('click',e=>{const o=nav.classList.toggle('open');e.currentTarget.setAttribute('aria-expanded',o)});
nav.addEventListener('click',e=>{if(e.target.tagName==='A')nav.classList.remove('open')});
const io=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){x.target.classList.add('in');io.unobserve(x.target)}}),{threshold:.12});
document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
const form=document.querySelector('form'),ok=document.querySelector('.ok');
if(form&&ok)form.addEventListener('submit',e=>{e.preventDefault();const d=Object.fromEntries(new FormData(form));const all=JSON.parse(localStorage.getItem('messages')||'[]');all.push({...d,at:Date.now()});try{localStorage.setItem('messages',JSON.stringify(all))}catch{}form.style.display='none';ok.style.display='block'});
const cartn=document.getElementById('cartn');
document.querySelectorAll('.add').forEach(b=>b.addEventListener('click',()=>{if(cartn)cartn.textContent=String(+cartn.textContent+1);b.textContent='Added ✓'}));
`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="${esc(p.summary)}"><meta name="theme-color" content="${t.bg}"><title>${esc(p.name)}</title><script>document.documentElement.classList.add('js')</script><link rel="stylesheet" href="styles.css"></head>
<body data-kind="${arch}" data-fonts="${fonts}" data-layout="${layout}" data-seed="${esc(p.seed ?? String(seed))}"${p.h1size ? ` data-h1="${p.h1size}"` : ''}>
<header><div class="wrap bar"><a class="logo" href="#top"><span class="mark"></span>${esc(p.name)}</a><nav aria-label="Main">${nav}</nav><a class="btn primary" href="${target}">${esc(cta)}</a><button class="menu" aria-label="Menu" aria-expanded="false"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button></div></header>
<main id="top">
<div class="hero${heroCls}"><div class="wrap"><div><span class="eyebrow reveal">${esc(copy.eyebrow)}</span><h1 class="reveal" style="--d:80ms">${copy.h1(esc(p.name))}</h1><p class="lead reveal" style="--d:160ms">${esc(p.summary)}</p><div class="cta reveal" style="--d:240ms"><a class="btn primary" href="${target}">${esc(cta)}</a>${first ? `<a class="btn ghost" href="${second}">${esc(label(copy.second, 24))}</a>` : ''}</div>${
    poster
      ? `<ul class="strip">${(p.features.length ? p.features : pb.features)
          .slice(0, 4)
          .map((f) => `<li>${esc(f)}</li>`)
          .join('')}</ul>`
      : ''
  }</div>
${centered || poster ? '' : `<div class="visual reveal" style="--d:200ms" aria-hidden="true">${visual}</div>`}</div></div>
${sections}
</main>
<footer><div class="wrap foot"><span>© ${esc(p.name)}</span><span>Made with Jack</span></div></footer>
<script src="app.js"></script>
</body></html>
`;
  return [
    `<<<FILE index.html>>>\n${html}<<<END>>>`,
    `<<<FILE styles.css>>>\n${css}<<<END>>>`,
    `<<<FILE app.js>>>\n${js}<<<END>>>`,
    `<<<FILE README.md>>>\n# ${p.name}\n\nOpen index.html to see the website. It has exactly the pages in your plan: ${pages.join(', ')}. Example names, prices, hours, phone numbers and reviews are placeholders: replace them with your own.\n<<<END>>>`,
  ].join('\n');
}

function mobile(p: Parsed): string {
  const t = tokens(p.colors);
  const screens = (p.pages.length ? p.pages : ['Home', 'Browse', 'Profile'])
    .filter((n) => !/^welcome$/i.test(n))
    .slice(0, 4);
  const tabs = screens
    .map(
      (n, i) =>
        `<button class="tab" data-go="s${i}" aria-selected="${i === 0}">${icon(i)}<span>${esc(n)}</span></button>`,
    )
    .join('');
  const features = (
    p.features.length ? p.features : ['See today at a glance', 'Add something new', 'Find anything']
  ).slice(0, 5);
  const list = features
    .map(
      (f, i) =>
        `<li class="row"><span class="ic">${icon(i + 1)}</span><div><b>${esc(f.split(/[.,;]/)[0]!.slice(0, 40))}</b><small>Tap to open</small></div><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg></li>`,
    )
    .join('');
  const panels = screens
    .map(
      (n, i) =>
        `<section class="screen" id="s${i}" ${i ? 'hidden' : ''}><h1>${esc(n)}</h1>${
          i === 0
            ? `<div class="hero"><small>Welcome to</small><b>${esc(p.name)}</b><p>${esc(p.summary)}</p><button class="btn" data-sheet>${esc(label(p.goal, 24))}</button></div>`
            : ''
        }<ul class="list">${list}</ul></section>`,
    )
    .join('');
  const css = `:root{--bg:${t.bg};--brand:${t.brand};--accent:${t.accent};--text:${t.text};--muted:${t.muted};--surface:${t.surface};--line:${t.line};--on-brand:${t.onBrand}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{height:100%;margin:0}body{background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden}
.app{height:100%;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top)}main{flex:1;overflow:auto;padding:8px 20px 24px;-webkit-overflow-scrolling:touch}
h1{font-size:2rem;letter-spacing:-.02em;margin:18px 0 14px}.screen[hidden]{display:none}.screen{animation:in .3s ease}@keyframes in{from{opacity:0;transform:translateY(8px)}}
.hero{padding:22px;border-radius:24px;background:linear-gradient(140deg,var(--brand),color-mix(in srgb,var(--brand) 50%,var(--accent)));color:var(--on-brand);margin-bottom:18px;box-shadow:0 18px 30px -18px var(--brand)}.hero small{opacity:.8}.hero b{display:block;font-size:1.6rem;letter-spacing:-.02em;margin:2px 0 6px}.hero p{margin:0 0 16px;opacity:.92;font-size:.95rem}
.btn{height:48px;padding:0 22px;border:0;border-radius:999px;background:var(--on-brand);color:var(--brand);font:600 1rem inherit;cursor:pointer}.btn:active{transform:scale(.97)}
.list{list-style:none;margin:0;padding:0;display:grid;gap:10px}.row{display:flex;align-items:center;gap:14px;min-height:64px;padding:12px 14px;border-radius:18px;background:var(--surface);border:1px solid var(--line)}.row div{flex:1}.row b{display:block}.row small{color:var(--muted)}.row svg{color:var(--muted)}
.ic{display:grid;place-items:center;width:42px;height:42px;border-radius:13px;background:color-mix(in srgb,var(--brand) 16%,transparent);color:var(--brand)}
.tabs{display:flex;justify-content:space-around;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:color-mix(in srgb,var(--bg) 85%,transparent);backdrop-filter:blur(16px);border-top:1px solid var(--line)}
.tab{flex:1;display:grid;justify-items:center;gap:2px;min-height:52px;border:0;background:none;color:var(--muted);font:500 .72rem inherit;cursor:pointer}.tab[aria-selected=true]{color:var(--brand)}
.fab{position:absolute;right:18px;bottom:86px;width:56px;height:56px;border-radius:50%;border:0;background:var(--brand);color:var(--on-brand);font-size:1.6rem;box-shadow:0 14px 26px -10px var(--brand);cursor:pointer}
.sheet{position:absolute;inset:0;display:none;align-items:flex-end;background:rgba(0,0,0,.4)}.sheet.open{display:flex}.sheet div{width:100%;padding:22px 22px calc(26px + env(safe-area-inset-bottom));border-radius:28px 28px 0 0;background:var(--bg);animation:up .28s ease}@keyframes up{from{transform:translateY(40%)}}.sheet h2{margin:0 0 6px}.sheet p{color:var(--muted);margin:0 0 16px}.sheet .btn{background:var(--brand);color:var(--on-brand);width:100%}
`;
  const js = `const tabs=document.querySelectorAll('.tab'),screens=document.querySelectorAll('.screen'),sheet=document.querySelector('.sheet');
tabs.forEach(t=>t.addEventListener('click',()=>{tabs.forEach(x=>x.setAttribute('aria-selected',x===t));screens.forEach(s=>s.hidden=s.id!==t.dataset.go);document.querySelector('main').scrollTop=0}));
const open=()=>sheet.classList.add('open'),close=()=>sheet.classList.remove('open');
document.querySelectorAll('[data-sheet],.fab').forEach(b=>b.addEventListener('click',open));
sheet.addEventListener('click',e=>{if(e.target===sheet||e.target.dataset.close!==undefined)close()});
document.querySelectorAll('.row').forEach(r=>r.addEventListener('click',open));
`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="${t.bg}"><title>${esc(p.name)}</title><link rel="stylesheet" href="styles.css"></head>
<body><div class="app"><main>${panels}</main><button class="fab" aria-label="Add">+</button><nav class="tabs" aria-label="Tabs">${tabs}</nav>
<div class="sheet" role="dialog" aria-label="Quick add"><div><h2>${esc(label(p.goal, 40))}</h2><p>This is where it happens. Everything stays on your phone.</p><button class="btn" data-close>Done</button></div></div></div>
<script src="app.js"></script></body></html>
`;
  return [
    `<<<FILE index.html>>>\n${html}<<<END>>>`,
    `<<<FILE styles.css>>>\n${css}<<<END>>>`,
    `<<<FILE app.js>>>\n${js}<<<END>>>`,
    `<<<FILE README.md>>>\n# ${p.name}\n\nOpen index.html on a phone-sized screen. To make real iPhone and Android apps, use Capacitor (npm install, npx cap add ios, npx cap add android).\n<<<END>>>`,
  ].join('\n');
}

const unesc = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/**
 * What the current files already say (name, colours, menu) so a change builds on them and not on
 * the older plan. Null when there are no files yet (the first build follows the plan).
 */
function fromFiles(user: string, p: Parsed): Parsed | null {
  if (!/<<<FILE /.test(user)) return null;
  const head = user.slice(0, user.indexOf('Request: ') >= 0 ? user.lastIndexOf('Request: ') : undefined);
  const name = /<title>([^<]+)<\/title>/.exec(head)?.[1];
  const css =
    /--bg:(#[0-9a-f]{6});--brand:(#[0-9a-f]{6});--accent:(#[0-9a-f]{6});--text:(#[0-9a-f]{6})/i.exec(head);
  const kind = /<body data-kind="([a-z]+)"/.exec(head)?.[1];
  const fonts = /data-fonts="([a-z]+)"/.exec(head)?.[1];
  const layout = /data-layout="([a-z-]+)"/.exec(head)?.[1];
  const seed = /data-seed="([a-z0-9]+)"/i.exec(head)?.[1];
  const h1size = /data-h1="(xl|sm)"/.exec(head)?.[1];
  const radius = /--radius:(\d+)px;--btn-r:([^;]+);/.exec(head);
  const h1 = /<h1 class="reveal"[^>]*>(.*?)<\/h1>/s.exec(head)?.[1];
  const cta = /<div class="cta[^"]*"[^>]*><a class="btn primary" href="[^"]*">([^<]*)<\/a>/.exec(head)?.[1];
  const oldName = name ? unesc(name) : p.name;
  const pbk = kind && PB_IDS.has(kind) ? playbookById(kind) : null;
  const dflt = pbk ? pbk.hero.h1.replace('{name}', esc(oldName)) : null;
  const nav = /<nav aria-label="Main">(.*?)<\/nav>/s.exec(head)?.[1];
  const menu = nav ? [...nav.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => unesc(m[1]!)) : [];
  return {
    ...p,
    name: name ? unesc(name) : p.name,
    kind,
    fonts,
    layout,
    seed,
    h1size,
    radius: radius ? Number(radius[1]) : undefined,
    btn: radius?.[2],
    headline: h1 && dflt && h1 !== dflt ? h1 : undefined,
    cta: cta && pbk && unesc(cta) !== pbk.hero.cta ? unesc(cta) : undefined,
    colors: css ? [css[1]!, css[2]!, css[3]!, css[4]!] : p.colors,
    pages: menu.length ? ['Home', ...menu] : p.pages,
  };
}

/** Applies a change request (rename, colours, mood, pages) to what is already built. */
function applyEdit(p: Parsed): { parsed: Parsed; did: string[] } {
  const roles = ['Background', 'Brand', 'Accent', 'Ink'];
  const b: SampleBrief = {
    name: p.name,
    summary: p.summary,
    audience: '',
    goal: p.goal,
    pages: p.pages.map((name) => ({ name, what: '' })),
    features: p.features,
    type: p.kind,
    look: {
      mood: '',
      colors: p.colors.map((hex, i) => ({ name: roles[i] ?? 'Colour', hex })),
      style: '',
      fonts: p.fonts,
      layout: p.layout,
    },
    content: [],
    assumptions: [],
    questions: [],
  };
  applyChanges(
    b,
    p.request.split(/;\s+|\n+/).filter((x) => x.trim()),
  );
  const did: string[] = [];
  const lines = p.request.split(/;\s+|\n+/).filter((x) => x.trim());
  const clean = (x: string) =>
    x
      .trim()
      .replace(/^["'“‘]+|["'”’.!?]+$/g, '')
      .trim()
      .slice(0, 90);
  let headline = p.headline;
  let cta = p.cta;
  let radius = p.radius;
  let btn = p.btn;
  let h1size = p.h1size;
  for (const c of lines) {
    const h =
      /\b(?:change|set|make|update|rewrite)\s+(?:the\s+)?(?:main\s+)?(?:headline|heading|hero\s+(?:title|text|headline)|tagline|h1)\s+(?:to|as|into|say)\s+(.+)$/i.exec(
        c,
      )?.[1];
    if (h && clean(h).length > 2) {
      headline = esc(clean(h));
      did.push('changed the headline');
    }
    const k =
      /\b(?:change|set|make|update)\s+(?:the\s+)?(?:main\s+|top\s+)?(?:button|cta|call to action)(?:\s+text)?\s+(?:to|as|into|say|says)\s+(.+)$/i.exec(
        c,
      )?.[1];
    if (k && clean(k).length > 1) {
      cta = clean(k).slice(0, 24);
      did.push('changed the main button');
    }
    if (
      /\b(?:rounder|more\s+round(?:ed)?|soft(?:er)?)\s+(?:corners?|edges?|cards?|shapes?)|\bround(?:ed)?\s+corners?|\b(?:corners?|edges?|cards?)\s+(?:rounder|softer|more\s+round(?:ed)?)/i.test(
        c,
      )
    ) {
      radius = 28;
      did.push('made the corners rounder');
    }
    if (
      /\b(?:sharp(?:er)?|square[ds]?|less\s+round(?:ed)?)\s+(?:corners?|edges?|cards?)|\b(?:corners?|edges?|cards?)\s+(?:sharper|squarer|square[ds]?)/i.test(
        c,
      )
    ) {
      radius = 4;
      did.push('made the corners sharper');
    }
    if (
      /\b(?:heading|headline|title|hero text)\b.*\b(?:bigger|larger|huge)|\b(?:bigger|larger|huge)\s+(?:heading|headline|title)/i.test(
        c,
      )
    ) {
      h1size = 'xl';
      did.push('made the heading bigger');
    }
    if (/\b(?:heading|headline|title)\b.*\bsmaller|\bsmaller\s+(?:heading|headline|title)/i.test(c)) {
      h1size = 'sm';
      did.push('made the heading smaller');
    }
    if (/\b(?:pill|round(?:ed)?)\s+buttons?/i.test(c)) {
      btn = '999px';
      did.push('made the buttons round');
    }
    if (/\b(?:square[ds]?|sharp|boxy)\s+buttons?/i.test(c)) {
      btn = '6px';
      did.push('made the buttons square');
    }
  }
  if (b.look.fonts && b.look.fonts !== p.fonts) did.push(`switched to a ${b.look.fonts} font`);
  if (b.look.layout && b.look.layout !== p.layout)
    did.push(`changed the top of the page to ${b.look.layout}`);
  if (b.name !== p.name) did.push(`renamed it to “${b.name}”`);
  if (b.look.colors.map((c) => c.hex).join() !== p.colors.join()) did.push('changed the colours');
  const was = p.pages.map((x) => x.toLowerCase());
  const now = b.pages.map((x) => x.name.toLowerCase());
  const added = b.pages.filter((x) => !was.includes(x.name.toLowerCase())).map((x) => x.name);
  const gone = p.pages.filter((x) => !now.includes(x.toLowerCase()));
  if (added.length) did.push(`added ${added.join(' and ')}`);
  if (gone.length) did.push(`removed ${gone.join(' and ')}`);
  return {
    parsed: {
      ...p,
      name: b.name,
      colors: b.look.colors.map((c) => c.hex),
      pages: b.pages.map((x) => x.name),
      fonts: b.look.fonts,
      layout: b.look.layout,
      headline,
      cta,
      radius,
      btn,
      h1size,
    },
    did,
  };
}

/** A sample build for the builder prompts, or null when the call is not a build. */
export function sampleBuild(system: string, user: string): string | null {
  const isMobile = /mobile app builder/.test(system);
  if (!isMobile && !/app builder/.test(system)) return null;
  let parsed = parsePrompt(user);
  const current = fromFiles(user, parsed);
  if (current) {
    const edit = applyEdit(current);
    parsed = edit.parsed;
    const lead = edit.did.length
      ? `Done: I ${edit.did.join(', ')}.`
      : `I rebuilt ${parsed.name} with your change. If it is not what you meant, say it another way, for example “change the name to Kash Tech” or “make it green”.`;
    return usePictures(`${lead}\n${isMobile ? mobile(parsed) : website(parsed)}\n`, user);
  }
  const lead = isMobile
    ? `Building ${parsed.name} as a phone app with a bottom menu and tappable screens.`
    : `Building ${parsed.name} as a one-page website with a hero, cards, steps and a contact form.`;
  const out = usePictures(`${lead}\n${isMobile ? mobile(parsed) : website(parsed)}\n`, user);
  // For trying the "ran out of room" path locally: "[sample: cut]" in the request stops the
  // answer part-way through app.js, as a real model can.
  if (/\[sample: cut\]/i.test(user)) {
    const at = out.indexOf('<<<FILE app.js>>>');
    if (at > 0) return out.slice(0, at + 200);
  }
  return out;
}

/**
 * The stand-in uses pictures the way a real builder would: the first one attached to the request
 * (or, on a first build, the first one uploaded) goes into the hero, in place of the drawn art.
 */
function usePictures(out: string, user: string): string {
  const attached =
    /Attached to this request \(shown below\): (images\/[a-z0-9-]+\.(?:png|jpg|webp|gif))/.exec(user)?.[1];
  if (!attached) return out;
  const img = `<img class="photo" src="${attached}" alt="The photo you sent" style="display:block;width:100%;max-height:420px;object-fit:cover;border-radius:22px">`;
  // Website: the hero's art (or beside the headline when there is none); phone app: the welcome card.
  const lines = out.split('\n');
  const art = lines.findIndex((l) => l.startsWith('<div class="visual'));
  const plain = lines.findIndex(
    (l, i) => l === '</div></div>' && lines[i - 1]?.startsWith('<div class="hero'),
  );
  let where = 'welcome card';
  if (art >= 0 || plain >= 0) {
    lines[art >= 0 ? art : plain] = `<div class="visual">${img}</div></div></div>`;
    where = 'hero';
  }
  const web = lines.join('\n');
  const done = where === 'hero' ? web : out.replace(/(<div class="hero"><small>)/, `${img}$1`);
  return done.replace(/\n/, ` I used your photo in the ${where}.\n`);
}
