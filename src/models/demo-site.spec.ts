import { describe, expect, it } from 'vitest';
import { BUILD_SYSTEM, BuildParser, buildPrompt, planFidelity } from '../apps/apps.logic.js';
import { onlyPages, sampleBrief, sampleBuild } from './demo-app.js';
import { playbookFor } from '../apps/apps.playbooks.js';

const build = (request: string, change?: string) => {
  const brief = sampleBrief('website', change ? `${request}\n\nChange wanted: ${change}` : request);
  const answer = sampleBuild(BUILD_SYSTEM, buildPrompt([], request, brief))!;
  const p = new BuildParser();
  const files = [...p.push(answer), ...p.finish()]
    .filter((e) => e.type === 'file-end')
    .map((e) => ({ path: (e as { path: string }).path, content: (e as { content: string }).content }));
  const html = files.find((f) => f.path === 'index.html')!.content;
  return { brief, files, html, pages: brief.pages.map((x) => x.name) };
};

describe('only the pages the person asked for', () => {
  it('reads "only" lists in everyday wording', () => {
    expect(onlyPages('only give me home and contact us')).toEqual(['Home', 'Contact Us']);
    expect(onlyPages('I want just Home, About and Contact pages please')).toEqual([
      'Home',
      'About',
      'Contact',
    ]);
    expect(onlyPages('keep only home and contact')).toEqual(['Home', 'Contact']);
    expect(onlyPages('only home classes and contact')).toEqual(['Home', 'Classes', 'Contact']);
    expect(onlyPages('make it green')).toBeNull();
    expect(onlyPages('a bakery site only for kids')).toBeNull();
  });

  it('the plan keeps exactly those pages and the site has no others', () => {
    const { pages, html, files, brief } = build('a bakery website', 'only give me home and contact us');
    expect(pages).toEqual(['Home', 'Contact Us']);
    expect(planFidelity(files, pages)).toEqual({ extra: [], missing: [] });
    expect(html).not.toMatch(/How it works|class="steps"|class="grid"|Ready when you are/);
    expect(html).toContain('id="contact"');
    expect((html.match(/<section\b/g) ?? []).length).toBe(1);
    expect(brief.assumptions.join(' ')).toContain('only give me home and contact us');
  });

  it('also when it is said in the first message', () => {
    const { pages } = build('a blog website with only home and contact pages');
    expect(pages).toEqual(['Home', 'Contact']);
  });

  it('pages added later are built and nothing else appears', () => {
    const { pages, files } = build('a bakery website', 'add a gallery page');
    expect(pages).toContain('Gallery');
    expect(planFidelity(files, pages)).toEqual({ extra: [], missing: [] });
  });
});

describe('every kind of site is its own thing', () => {
  const kinds: [string, RegExp, RegExp][] = [
    ['create bakkery website', /class="rows"/, /Sourdough/],
    ['create a blog website', /class="posts"/, /Keep reading/],
    ['a portfolio for a photographer', /class="mosaic"/, /Branding|Photography/],
    ['an online shop selling candles', /class="prod /, /Add<\/button>/],
    ['a yoga studio', /class="rows"/, /Morning flow/],
    ['a restaurant called Olive & Fire', /class="rows"/, /Burrata/],
  ];

  it('picks pages, words and layout from the idea, and follows its own plan', () => {
    const seen = new Set<string>();
    for (const [idea, shape, word] of kinds) {
      const { html, files, pages } = build(idea);
      expect(html, idea).toMatch(shape);
      expect(html, idea).toMatch(word);
      expect(html, idea).not.toMatch(/How it works/);
      expect(planFidelity(files, pages), idea).toEqual({ extra: [], missing: [] });
      seen.add(pages.join('|'));
    }
    // bakery and restaurant share a menu, the rest differ: at least 5 different page sets
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it('a bakery and a blog do not share a hero or sections', () => {
    const a = build('a bakery website').html;
    const b = build('a blog website').html;
    expect(a).toContain('Warm bread');
    expect(b).toContain('worth your time');
    expect(a).not.toContain('class="posts"');
    expect(b).not.toContain('class="rows"');
    expect(a).toContain('data-kind="bakery"');
    expect(b).toContain('data-kind="blog"');
  });

  it('keeps the same look when a later change is asked', () => {
    const first = build('a blog website');
    const next = sampleBuild(BUILD_SYSTEM, buildPrompt(first.files, 'make it green', first.brief))!;
    expect(next).toContain('data-kind="blog"');
    expect(next).toContain('class="posts"');
  });
});

describe('planFidelity', () => {
  it('finds extra and missing pages', () => {
    const files = [
      {
        path: 'index.html',
        content: '<nav aria-label="Main"><a href="#a">How it works</a><a href="#b">Contact</a></nav>',
      },
    ];
    expect(planFidelity(files, ['Home', 'Contact', 'About'])).toEqual({
      extra: ['how it works'],
      missing: ['about'],
    });
  });

  it('leaves a one-page site alone: its menu jumps to parts of the page', () => {
    const files = [
      {
        path: 'index.html',
        content:
          '<nav><a href="#services">Services</a><a href="#prices">Prices</a><a href="#hours">Opening hours</a><a href="#find">Find us</a></nav>',
      },
    ];
    expect(planFidelity(files, ['Home'])).toEqual({ extra: [], missing: [] });
  });

  it('does not count a link to a planned block as an extra page', () => {
    const files = [
      {
        path: 'index.html',
        content:
          '<nav><a href="#menu">Menu</a><a href="#prices">Prices</a><a href="#gallery">Galleries</a><a href="#contact">Contact</a></nav>',
      },
    ];
    const blocks = ['Hero with order button', 'Price list: each cake and its price', 'Gallery of cakes'];
    expect(planFidelity(files, ['Home', 'Menu', 'Contact'], blocks)).toEqual({ extra: [], missing: [] });
    expect(planFidelity(files, ['Home', 'Menu', 'Contact'])).toEqual({
      extra: ['prices', 'galleries'],
      missing: [],
    });
  });
});

const edit = (first: ReturnType<typeof build>, request: string) => {
  const answer = sampleBuild(BUILD_SYSTEM, buildPrompt(first.files, request, first.brief))!;
  const p = new BuildParser();
  const files = [...p.push(answer), ...p.finish()]
    .filter((e) => e.type === 'file-end')
    .map((e) => ({ path: (e as { path: string }).path, content: (e as { content: string }).content }));
  return { lead: answer.split('\n')[0]!, html: files.find((f) => f.path === 'index.html')!.content, files };
};

describe('the AI knows what each kind of site looks like', () => {
  const KINDS: [string, string][] = [
    ['a website for my law firm', 'business'],
    ['a website for my dental clinic', 'medical'],
    ['a website for my yoga studio', 'wellness'],
    ['a hair salon website with online booking', 'salon'],
    ['a wedding website for our big day', 'event'],
    ['a real estate agency website with properties', 'realestate'],
    ['a plumbing company website', 'trades'],
    ['a charity website to collect donations', 'nonprofit'],
    ['a boutique hotel website', 'travel'],
    ['a coding bootcamp website', 'education'],
    ['a SaaS landing page', 'tech'],
    ['an online store for candles', 'shop'],
    ['a photography portfolio', 'portfolio'],
  ];
  it.each(KINDS)('%s is planned as a %s site with its own pages', (request, kind) => {
    const r = build(request);
    expect(r.brief.type).toBe(kind);
    expect(r.html).toContain(`data-kind="${kind}"`);
    expect(r.brief.sections?.length).toBe(r.pages.length);
    for (const n of r.pages.filter((x) => x !== 'Home'))
      expect(r.html).toContain(`<h2 class="reveal">${n}</h2>`);
  });

  it('gives different kinds different colours, fonts and tops', () => {
    const looks = new Set(
      KINDS.map(([q]) => {
        const b = build(q).brief;
        return `${b.look.colors[1]!.hex}|${b.look.fonts}|${b.look.layout}`;
      }),
    );
    expect(looks.size).toBeGreaterThanOrEqual(10);
  });
});

describe('chat edits really change the site', () => {
  it('changes font, top layout, headline, button, corners and background', () => {
    const first = build('a bakery website');
    const a = edit(first, 'use a mono font');
    expect(a.html).toContain('data-fonts="mono"');
    expect(a.lead).toMatch(/mono font/);
    const b = edit(first, 'make the hero centered');
    expect(b.html).toContain('hero center');
    const c = edit(first, 'change the headline to Bread for everyone');
    expect(c.html).toContain('Bread for everyone');
    expect(c.html).not.toContain('Warm bread');
    const d = edit(first, 'change the button text to Order today');
    expect(d.html).toContain('>Order today<');
    const e = edit(first, 'make the corners sharper');
    expect(e.files.find((f) => f.path === 'styles.css')!.content).toContain('--radius:4px');
    const g = edit(first, 'Make the heading bigger');
    expect(g.html).toContain('hero h-xl');
    const k = edit(first, 'Add an FAQ page');
    expect(k.html).toContain('>FAQ</a>');
    expect(k.html).toContain('class="faq"');
    const f = edit(first, 'use a dark theme');
    expect(f.files.find((x) => x.path === 'styles.css')!.content).toContain('--bg:#111114');
  });

  it('keeps an earlier headline when a later change is asked', () => {
    const first = build('a bakery website');
    const a = edit(first, 'change the headline to Bread for everyone');
    const second = { ...first, files: a.files };
    const b = edit(second, 'rename the site to Crumb');
    expect(b.html).toContain('Bread for everyone');
    expect(b.html).toContain('Crumb');
  });
});

describe('what goes inside each page follows the pages', () => {
  it('drops the blocks of pages that were removed', () => {
    const b = sampleBrief('website', 'a yoga studio website\n\nChange wanted: only home classes and contact');
    expect(b.pages.map((p) => p.name)).toEqual(['Home', 'Classes', 'Contact']);
    expect(b.sections?.map((s) => s.page)).toEqual(['Home', 'Classes', 'Contact']);
    expect(b.sections?.[1]?.blocks).toEqual(['Timetable with prices']);
  });
});

describe('edge cases found in testing', () => {
  it('reads the format of the site before its subject', () => {
    const kind = (t: string) => playbookFor(t).id;
    expect(kind('a food blog')).toBe('blog');
    expect(kind('a restaurant blog')).toBe('blog');
    expect(kind('wedding photography portfolio')).toBe('portfolio');
    expect(kind('an online store for cakes')).toBe('shop');
    expect(kind('a bakery selling cakes')).toBe('bakery');
    expect(kind('a bakery website with a blog')).toBe('bakery');
    expect(kind('a SaaS with third-party integrations')).toBe('tech');
    expect(kind('resturant website')).toBe('restaurant');
  });
  it('never removes Home, but lets every other page go', () => {
    const pages = (c: string) =>
      sampleBrief('website', `a bakery website\n\nChange wanted: ${c}`).pages.map((p) => p.name);
    expect(pages('remove home')[0]).toBe('Home');
    expect(pages('only home and contact; remove the contact page')).toEqual(['Home']);
  });
  it('keeps the first 8 when more pages are asked for', () => {
    const got = onlyPages('only home, about, contact, menu, gallery, blog, shop, faq, team, pricing');
    expect(got).toHaveLength(8);
    expect(got).toContain('FAQ');
  });
});
