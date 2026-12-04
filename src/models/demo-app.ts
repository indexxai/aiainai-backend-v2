/**
 * Stand-in answers for Websites & apps, so the whole flow (plan → build → preview) can be built and
 * tried without a provider key. The real model writes the plan and the files; this only has to be
 * believable and follow the same formats. Never used in production (demo mode is refused there).
 */

export interface SampleBrief {
  name: string;
  summary: string;
  audience: string;
  goal: string;
  pages: { name: string; what: string }[];
  features: string[];
  look: { mood: string; colors: { name: string; hex: string }[]; style: string };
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
      const dark = name === 'Night';
      const colors = b.look.colors.map((x) => ({ ...x }));
      if (dark) colors[0] = { name, hex };
      else colors[1] = { name, hex };
      b.look = { ...b.look, colors, style: `${b.look.style}. Main colour is now ${name.toLowerCase()}` };
    }
    if (!shade && !renamed && /\b(?:theme|colou?rs?|palette|look)\b/i.test(c)) {
      const all = [...PALETTES.map((p) => p.colors), DEFAULT_PALETTE.colors];
      const now = b.look.colors[1]?.hex;
      const at = all.findIndex((cols) => cols[1]?.[1] === now);
      const next = all[(at + 1) % all.length]!;
      b.look = { ...b.look, colors: next.map(([name, hex]) => ({ name, hex })) };
    }
    const mood = MOODS.find(([re]) => re.test(c));
    if (mood) b.look = { ...b.look, mood: mood[1] };
    for (const m of c.matchAll(
      /\badd(?:\s+(?:a|an|the))?\s+([a-z' -]{2,28}?)\s*(?:page|screen|section|tab)?(?=\s+(?:and|with|too|please|to)\b|[,.;]|$)/gi,
    )) {
      const nm = title(m[1]!.trim());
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
      const left = b.pages.filter((p) => !p.name.toLowerCase().includes(nm));
      if (left.length >= 2) b.pages = left;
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
  const cols = colours
    ?.split(/,\s*/)
    .map((c) => /^(.*?)\s+(#[0-9a-f]{6})$/i.exec(c.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1]!, hex: m[2]!.toLowerCase() }));
  const [mood, ...style] = (look ?? '').split(/\.\s+/);
  if (cols?.length || mood) out.look = { mood: mood ?? '', colors: cols ?? [], style: style.join('. ') };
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
  if (prev) {
    if (prev.name) brief.name = prev.name;
    if (prev.pages) brief.pages = prev.pages;
    if (prev.look) {
      brief.look = {
        mood: prev.look.mood || brief.look.mood,
        colors: prev.look.colors.length ? prev.look.colors : brief.look.colors,
        style: prev.look.style || brief.look.style,
      };
    }
    if (prev.name) brief.questions = [];
  }
  return rest.length
    ? applyChanges(
        brief,
        rest.flatMap((r) => r.split(/;\s+/)),
      )
    : brief;
}

function baseBrief(kind: 'website' | 'mobile', request: string): SampleBrief {
  const text = request.trim().replace(/\s+/g, ' ');
  const called =
    /\b(?:called|named)\s+"?([A-Za-z0-9'& ]{2,30}?)"?(?:[,.]|\s+(?:with|that|for|and)\b|$)/i.exec(text)?.[1];
  const forWhat =
    /\b(?:for|about)\s+(?:my |our |a |an |the )?([a-z0-9' -]{3,32}?)(?:\s+(?:with|that|where|and|so)\b|[,.]|$)/i.exec(
      text,
    )?.[1];
  const base = called ?? (forWhat ? title(forWhat.trim()) : 'My Project');
  const name = (called ? base : kind === 'mobile' ? `${base} App` : base).slice(0, 60);
  const pal = PALETTES.find((p) => p.match.test(text)) ?? DEFAULT_PALETTE;
  const phone = kind === 'mobile';
  return {
    name,
    summary: phone
      ? `A simple, good-looking phone app for ${base.toLowerCase()}, so people can do what they came for in a few taps.`
      : `A modern website for ${base.toLowerCase()} that explains what you offer and makes it easy to get in touch or order.`,
    audience: 'People who are new to it and want a quick, clear answer on their phone or laptop',
    goal: phone ? 'Open the app every day and finish the main task' : 'Get in touch or place an order',
    pages: phone
      ? [
          { name: 'Welcome', what: 'A friendly start screen with one big button' },
          { name: 'Home', what: 'Today at a glance, with the most important things first' },
          { name: 'Browse', what: 'A list of everything, with search' },
          { name: 'Profile', what: 'Settings and personal details' },
        ]
      : [
          { name: 'Home', what: 'A welcoming headline, a short promise and one clear button' },
          { name: 'What we offer', what: 'The main things people can get, as simple cards' },
          { name: 'How it works', what: 'Three easy steps from hello to done' },
          { name: 'Contact', what: 'A short form and the details to reach you' },
        ],
    features: phone
      ? ['See today at a glance', 'Add something new in two taps', 'Find anything with search']
      : [
          'See what you offer at a glance',
          'Send a message or place a request',
          'Read honest reviews from others',
        ],
    look: {
      mood: pal.mood,
      colors: pal.colors.map(([n, hex]) => ({ name: n, hex })),
      style: pal.style,
    },
    content: ['Example names, prices and reviews you can replace later'],
    assumptions: [
      'I picked colours and a style that suit this kind of project',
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

function website(p: Parsed): string {
  const t = tokens(p.colors);
  const pages = (p.pages.length ? p.pages : ['Home', 'What we offer', 'How it works', 'Contact']).slice(0, 5);
  const features = (
    p.features.length ? p.features : ['Easy to use', 'Made with care', 'Friendly help']
  ).slice(0, 6);
  const last = pages.length - 1;
  const idOf = (j: number) => (j === last && j >= 3 ? 'contact' : `s${j}`);
  const nav = pages
    .map((n, j) => [n, j] as const)
    .filter(([n]) => !/^home$/i.test(n))
    .map(([n, j]) => `<a href="#${idOf(j)}">${esc(n)}</a>`)
    .join('');
  const cards = features
    .map(
      (f, i) =>
        `<article class="card reveal" style="--d:${i * 70}ms"><span class="ic">${icon(i)}</span><h3>${esc(f.split(/[.,;]/)[0]!.slice(0, 48))}</h3><p>${esc(f)}. Written with care so it is simple to understand and pleasant to use.</p></article>`,
    )
    .join('');
  const extras = pages
    .map((n, j) => [n, j] as const)
    .filter(([, j]) => j >= 3 && j < last)
    .map(
      ([n, j]) =>
        `<section id="s${j}"><div class="wrap"><h2 class="reveal">${esc(n)}</h2><p class="sub reveal">${esc(p.summary)}</p><div class="grid">${cards}</div></div></section>`,
    )
    .join('\n');
  const css = `:root{--bg:${t.bg};--brand:${t.brand};--accent:${t.accent};--text:${t.text};--muted:${t.muted};--surface:${t.surface};--line:${t.line};--on-brand:${t.onBrand};--radius:18px;--shadow:0 1px 2px rgba(0,0,0,.06),0 12px 32px -12px rgba(0,0,0,.25)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);font:1.0625rem/1.6 system-ui,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
::selection{background:var(--brand);color:var(--on-brand)}a{color:inherit;text-decoration:none}
.wrap{width:min(1120px,100% - 40px);margin-inline:auto}
header{position:sticky;top:0;z-index:20;backdrop-filter:blur(14px);background:color-mix(in srgb,var(--bg) 78%,transparent);border-bottom:1px solid transparent;transition:border-color .25s,box-shadow .25s}
header.scrolled{border-color:var(--line);box-shadow:0 8px 24px -16px rgba(0,0,0,.35)}
.bar{display:flex;align-items:center;justify-content:space-between;height:68px;gap:16px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;letter-spacing:-.01em}
.mark{width:30px;height:30px;border-radius:10px;background:linear-gradient(135deg,var(--brand),var(--accent))}
nav{display:flex;gap:26px;color:var(--muted);font-size:.95rem}nav a:hover{color:var(--text)}
.btn{display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 24px;border-radius:999px;border:1px solid transparent;font:600 1rem inherit;cursor:pointer;transition:transform .15s,box-shadow .2s,background .2s}
.btn.primary{background:linear-gradient(135deg,var(--brand),color-mix(in srgb,var(--brand) 70%,var(--accent)));color:var(--on-brand);box-shadow:0 10px 24px -10px var(--brand)}
.btn.primary:hover{transform:translateY(-2px);box-shadow:0 16px 30px -10px var(--brand)}
.btn.ghost{border-color:var(--line);background:var(--surface);color:var(--text)}.btn.ghost:hover{transform:translateY(-2px)}
.btn:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid color-mix(in srgb,var(--brand) 55%,transparent);outline-offset:3px}
.menu{display:none;background:none;border:1px solid var(--line);border-radius:12px;width:44px;height:44px;color:var(--text);cursor:pointer}
.hero{position:relative;overflow:hidden;padding:clamp(56px,9vw,120px) 0 clamp(64px,9vw,120px)}
.hero:before,.hero:after{content:"";position:absolute;border-radius:50%;filter:blur(70px);opacity:.5;z-index:0}
.hero:before{width:420px;height:420px;background:var(--brand);top:-120px;right:-80px}.hero:after{width:340px;height:340px;background:var(--accent);bottom:-140px;left:-80px;opacity:.35}
.hero .wrap{position:relative;z-index:1;display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center}
.eyebrow{display:inline-block;padding:6px 14px;border-radius:999px;background:var(--surface);border:1px solid var(--line);font-size:.85rem;color:var(--muted);margin-bottom:20px}
h1{font-size:clamp(2.4rem,5.4vw + 1rem,4.4rem);line-height:1.04;letter-spacing:-.025em;margin:0 0 20px}
h1 em{font-style:normal;background:linear-gradient(120deg,var(--brand),var(--accent));-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{color:var(--muted);font-size:clamp(1.05rem,1vw + .9rem,1.3rem);max-width:34rem;margin:0 0 30px}
.cta{display:flex;flex-wrap:wrap;gap:12px}
.stats{display:flex;gap:32px;margin-top:40px;color:var(--muted);font-size:.9rem}.stats b{display:block;color:var(--text);font-size:1.6rem;letter-spacing:-.02em}
.visual{position:relative;aspect-ratio:1/1;max-width:460px;width:100%;justify-self:end}
.glass{position:absolute;border-radius:24px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow);backdrop-filter:blur(8px);padding:20px}
.glass.a{inset:8% 14% 22% 0;background:linear-gradient(160deg,color-mix(in srgb,var(--brand) 24%,var(--surface)),var(--surface))}
.glass.b{right:0;bottom:6%;width:56%;animation:float 6s ease-in-out infinite}.glass.c{left:6%;bottom:0;width:42%;animation:float 7s ease-in-out -2s infinite}
.glass b{display:block;font-size:1.1rem}.glass span{color:var(--muted);font-size:.85rem}
.bars{display:flex;align-items:flex-end;gap:8px;height:110px;margin-top:18px}.bars i{flex:1;border-radius:8px 8px 4px 4px;background:linear-gradient(var(--accent),var(--brand));opacity:.9}
@keyframes float{50%{transform:translateY(-10px)}}
section{padding:clamp(56px,8vw,104px) 0;scroll-margin-top:72px}section.alt{background:color-mix(in srgb,var(--surface) 70%,transparent)}
h2{font-size:clamp(1.8rem,2.6vw + 1rem,2.8rem);letter-spacing:-.02em;line-height:1.1;margin:0 0 14px}.sub{color:var(--muted);max-width:40rem;margin:0 0 44px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:20px}
.card{padding:26px;border-radius:var(--radius);background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow);transition:transform .2s,box-shadow .2s}
.card:hover{transform:translateY(-4px)}.card h3{margin:16px 0 8px;font-size:1.15rem}.card p{margin:0;color:var(--muted);font-size:.98rem}
.ic{display:grid;place-items:center;width:46px;height:46px;border-radius:14px;background:color-mix(in srgb,var(--brand) 16%,transparent);color:var(--brand)}
.steps{counter-reset:s;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px}
.step{counter-increment:s;padding:26px;border-radius:var(--radius);border:1px dashed var(--line)}.step:before{content:counter(s);display:grid;place-items:center;width:38px;height:38px;border-radius:50%;background:var(--brand);color:var(--on-brand);font-weight:700;margin-bottom:14px}.step h3{margin:0 0 6px}.step p{margin:0;color:var(--muted)}
.band{border-radius:28px;padding:clamp(32px,5vw,64px);background:linear-gradient(135deg,var(--brand),color-mix(in srgb,var(--brand) 55%,var(--accent)));color:var(--on-brand);text-align:center;box-shadow:var(--shadow)}.band h2{margin-bottom:10px}.band p{margin:0 auto 26px;max-width:34rem;opacity:.9}
.band .btn{background:var(--on-brand);color:var(--brand)}
form{display:grid;gap:14px;max-width:520px}label{display:grid;gap:6px;font-size:.92rem;color:var(--muted)}
input,textarea{font:inherit;color:var(--text);padding:14px 16px;border-radius:14px;border:1px solid var(--line);background:var(--surface)}
.ok{display:none;padding:18px 20px;border-radius:16px;background:color-mix(in srgb,var(--accent) 20%,var(--surface));border:1px solid var(--line)}
footer{padding:36px 0;color:var(--muted);font-size:.92rem;border-top:1px solid var(--line)}.foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}
.reveal{opacity:0;transform:translateY(18px);transition:opacity .6s ease var(--d,0ms),transform .6s ease var(--d,0ms)}.reveal.in{opacity:1;transform:none}
@media(max-width:860px){.hero .wrap{grid-template-columns:1fr}.visual{justify-self:center;max-width:360px}nav{display:none;position:absolute;top:68px;left:0;right:0;flex-direction:column;gap:0;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 20px}nav.open{display:flex}nav a{padding:14px 0}.menu{display:grid;place-items:center}header .btn.primary{display:none}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.reveal{opacity:1;transform:none}html{scroll-behavior:auto}}
`;
  const js = `const header=document.querySelector('header');
addEventListener('scroll',()=>header.classList.toggle('scrolled',scrollY>8),{passive:true});
const nav=document.querySelector('nav');document.querySelector('.menu').addEventListener('click',e=>{const o=nav.classList.toggle('open');e.currentTarget.setAttribute('aria-expanded',o)});
nav.addEventListener('click',e=>{if(e.target.tagName==='A')nav.classList.remove('open')});
const io=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){x.target.classList.add('in');io.unobserve(x.target)}}),{threshold:.12});
document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
const form=document.querySelector('form'),ok=document.querySelector('.ok');
form.addEventListener('submit',e=>{e.preventDefault();const d=Object.fromEntries(new FormData(form));const all=JSON.parse(localStorage.getItem('messages')||'[]');all.push({...d,at:Date.now()});try{localStorage.setItem('messages',JSON.stringify(all))}catch{}form.style.display='none';ok.style.display='block'});
`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="${esc(p.summary)}"><meta name="theme-color" content="${t.bg}"><title>${esc(p.name)}</title><link rel="stylesheet" href="styles.css"></head>
<body>
<header><div class="wrap bar"><a class="logo" href="#top"><span class="mark"></span>${esc(p.name)}</a><nav aria-label="Main">${nav}</nav><a class="btn primary" href="#contact">${esc(label(p.goal, 24))}</a><button class="menu" aria-label="Menu" aria-expanded="false"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button></div></header>
<main id="top">
<div class="hero"><div class="wrap"><div><span class="eyebrow reveal">${esc(p.name)}</span><h1 class="reveal" style="--d:80ms">${esc(p.name)}, <em>made simple</em></h1><p class="lead reveal" style="--d:160ms">${esc(p.summary)}</p><div class="cta reveal" style="--d:240ms"><a class="btn primary" href="#contact">${esc(label(p.goal, 24))}</a><a class="btn ghost" href="#s1">See how it works</a></div><div class="stats reveal" style="--d:320ms"><div><b>4.9★</b>from happy people</div><div><b>2 min</b>to get started</div></div></div>
<div class="visual reveal" style="--d:200ms" aria-hidden="true"><div class="glass a"><b>This week</b><span>Everything in one calm place</span><div class="bars"><i style="height:38%"></i><i style="height:62%"></i><i style="height:48%"></i><i style="height:80%"></i><i style="height:66%"></i><i style="height:94%"></i></div></div><div class="glass b"><b>New</b><span>Fresh and ready for you</span></div><div class="glass c"><b>Loved</b><span>By people like you</span></div></div></div></div>
<section id="s1" class="alt"><div class="wrap"><h2 class="reveal">${esc(pages[1] ?? 'What we offer')}</h2><p class="sub reveal">Everything you need, nothing you do not.</p><div class="grid">${cards}</div></div></section>
<section id="s2"><div class="wrap"><h2 class="reveal">${esc(pages[2] ?? 'How it works')}</h2><p class="sub reveal">Three easy steps from hello to done.</p><div class="steps"><div class="step reveal"><h3>Say hello</h3><p>Tell us what you need in a sentence or two.</p></div><div class="step reveal" style="--d:90ms"><h3>We take care of it</h3><p>We do the hard part, you stay in the loop.</p></div><div class="step reveal" style="--d:180ms"><h3>Enjoy the result</h3><p>Simple, beautiful and ready to use.</p></div></div></div></section>
<section class="alt"><div class="wrap"><div class="band reveal"><h2>Ready when you are</h2><p>${esc(p.goal)} in a minute. No pressure, no fine print.</p><a class="btn" href="#contact">${esc(label(p.goal, 24))}</a></div></div></section>
${extras}
<section id="contact"><div class="wrap"><h2 class="reveal">${esc(pages[last >= 3 ? last : 3] ?? 'Contact')}</h2><p class="sub reveal">Write a few words and we will get back to you.</p><form class="reveal"><label>Your name<input name="name" required autocomplete="name"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Message<textarea name="message" rows="4" required></textarea></label><button class="btn primary" type="submit">Send message</button></form><div class="ok" role="status"><b>Thank you!</b> Your message is on its way. We usually reply the same day.</div></div></section>
</main>
<footer><div class="wrap foot"><span>© ${esc(p.name)}</span><span>Made with Jack</span></div></footer>
<script src="app.js"></script>
</body></html>
`;
  return [
    `<<<FILE index.html>>>\n${html}<<<END>>>`,
    `<<<FILE styles.css>>>\n${css}<<<END>>>`,
    `<<<FILE app.js>>>\n${js}<<<END>>>`,
    `<<<FILE README.md>>>\n# ${p.name}\n\nOpen index.html to see the website. Example names, numbers and reviews are placeholders: replace them with your own.\n<<<END>>>`,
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
  const nav = /<nav aria-label="Main">(.*?)<\/nav>/s.exec(head)?.[1];
  const menu = nav ? [...nav.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => unesc(m[1]!)) : [];
  return {
    ...p,
    name: name ? unesc(name) : p.name,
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
    look: { mood: '', colors: p.colors.map((hex, i) => ({ name: roles[i] ?? 'Colour', hex })), style: '' },
    content: [],
    assumptions: [],
    questions: [],
  };
  applyChanges(
    b,
    p.request.split(/;\s+|\n+/).filter((x) => x.trim()),
  );
  const did: string[] = [];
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
    return `${lead}\n${isMobile ? mobile(parsed) : website(parsed)}\n`;
  }
  const lead = isMobile
    ? `Building ${parsed.name} as a phone app with a bottom menu and tappable screens.`
    : `Building ${parsed.name} as a one-page website with a hero, cards, steps and a contact form.`;
  return `${lead}\n${isMobile ? mobile(parsed) : website(parsed)}\n`;
}
