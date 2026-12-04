import { describe, expect, it } from 'vitest';
import { BUILD_SYSTEM, BuildParser, buildPrompt, planFidelity } from '../apps/apps.logic.js';
import { onlyPages, sampleBrief, sampleBuild } from './demo-app.js';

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
    expect(b).toContain('hero center');
    expect(a).not.toContain('hero center');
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
});
