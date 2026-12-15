import { describe, expect, it } from 'vitest';
import { briefSchema, briefText } from '../apps/apps.brief.js';
import { BUILD_SYSTEM, BUILD_SYSTEM_MOBILE, BuildParser, buildPrompt } from '../apps/apps.logic.js';
import { newName, parsePlan, sampleBrief, sampleBuild } from './demo-app.js';

/** The stand-in answers must follow the real formats, so the whole flow works without a key. */
describe('demo plan and build', () => {
  it('writes a plan that passes the same checks as a real one', () => {
    for (const kind of ['website', 'mobile'] as const) {
      const b = sampleBrief(kind, 'a landing page for my bakery with a menu and order form');
      expect(briefSchema.safeParse(b).success).toBe(true);
    }
    expect(sampleBrief('website', 'a site called "Blue Door Studio" for photos').name).toBe(
      'Blue Door Studio',
    );
    expect(sampleBrief('website', 'a landing page for my bakery').look.colors[1]!.hex).toBe('#c2255c');
  });

  it('builds a website and a phone app in the file format, using the approved plan', () => {
    const brief = sampleBrief('website', 'a landing page for my bakery');
    const user = buildPrompt([], 'a landing page for my bakery', brief);
    expect(briefText(brief)).toContain('Berry #c2255c');
    for (const [system, wide] of [
      [BUILD_SYSTEM, true],
      [BUILD_SYSTEM_MOBILE, false],
    ] as const) {
      const answer = sampleBuild(system, user)!;
      const parser = new BuildParser();
      const events = [...parser.push(answer), ...parser.finish()];
      const files = events.filter((e) => e.type === 'file-end').map((e) => (e as { path: string }).path);
      expect(files).toEqual(['index.html', 'styles.css', 'app.js', 'README.md']);
      expect(answer).toContain('--brand:#c2255c');
      expect(answer.includes('<nav aria-label="Main">')).toBe(wide);
    }
    expect(sampleBuild('You are Jack, a writer', 'hi')).toBeNull();
  });
});

describe('sampleBrief changes', () => {
  it('applies colour, mood and added pages from "Change wanted"', () => {
    const b = sampleBrief(
      'website',
      'a website for my bakery\n\nChange wanted: use green, more playful, add a gallery page',
    );
    expect(b.look.colors[1]).toEqual({ name: 'Green', hex: '#16a34a' });
    expect(b.look.mood).toContain('playful');
    expect(b.pages.map((p) => p.name)).toContain('Gallery');
    expect(b.pages.at(-1)?.name).toBe('Contact');
  });
});

describe('sampleBrief vague changes', () => {
  it('switches to a different palette for "change the theme" and takes a name answer', () => {
    const a = sampleBrief('website', 'a website for tech niche');
    const b = sampleBrief('website', 'a website for tech niche\n\nChange wanted: change the theme plz');
    expect(b.look.colors[1]).not.toEqual(a.look.colors[1]);
    const c = sampleBrief(
      'website',
      'a website for tech niche\n\nChange wanted: What is the real name of your business or project? Nova Labs',
    );
    expect(c.name).toBe('Nova Labs');
    expect(c.questions).toEqual([]);
  });
});

describe('demo website links', () => {
  it('every menu link points at a section that exists', () => {
    const user = `Approved plan (build exactly this, in this style and these colours):
Name: Tech Niche
What it is: A blog about tech.
Pages or screens:
- Home: start
- What we offer: cards
- How it works: steps
- Gallery: pictures
- Pricing: plans
- Contact: form
Colours: Cream #fff7ec, Berry #c2255c

Build a blog`;
    const out = sampleBuild(BUILD_SYSTEM, user) ?? '';
    const html = /<<<FILE index\.html>>>\n([\s\S]*?)<<<END>>>/.exec(out)?.[1] ?? '';
    const hrefs = [...html.matchAll(/href="#([a-z0-9]+)"/g)].map((m) => m[1]!);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const id of hrefs) if (id !== 'top') expect(html).toContain(`id="${id}"`);
  });
});

describe('sampleBrief keeps the person edits', () => {
  it('reads the name and colours back from the plan so far', () => {
    const prev = parsePlan(
      'x\n\nThe plan so far (the person may be changing it, keep what still fits):\nName: Nova Blog\nLook and feel: elegant, premium and calm. Airy.\nColours: Ivory #faf7f2, Sage #5f7f6f',
    )!;
    const b = sampleBrief('website', 'a blog\n\nChange wanted: add a gallery page', prev);
    expect(b.name).toBe('Nova Blog');
    expect(b.look.colors[1]).toEqual({ name: 'Sage', hex: '#5f7f6f' });
    expect(b.pages.map((p) => p.name)).toContain('Gallery');
  });
});

describe('changes asked after the first build', () => {
  const files = (out: string) =>
    [...out.matchAll(/<<<FILE (\S+)>>>\n([\s\S]*?)<<<END>>>/g)].map((m) => ({ path: m[1]!, content: m[2]! }));
  const edit = (current: string, request: string, system = BUILD_SYSTEM) =>
    sampleBuild(system, buildPrompt(files(current), request, null))!;
  const first = sampleBuild(
    BUILD_SYSTEM,
    buildPrompt([], 'go', {
      ...sampleBrief('website', 'a blog for tech niche'),
      look: sampleBrief('website', 'x').look,
    }),
  )!;

  it('reads the new name from many ways of asking', () => {
    expect(newName('change the name from tech niche to kash Tech')).toBe('kash Tech');
    expect(newName('Rename it to "Nova Blog".')).toBe('Nova Blog');
    expect(newName('call it Sunrise Bakery please')).toBe('Sunrise Bakery');
    expect(newName('change the title to Hello World')).toBe('Hello World');
    expect(newName('the name should be Zed')).toBe('Zed');
    expect(newName('make the heading bigger')).toBeNull();
    expect(newName('use a green look')).toBeNull();
  });

  it('renames the site everywhere it shows, and keeps the rest', () => {
    const out = edit(first, 'change the name from tech niche to kash Tech');
    expect(out).toMatch(/^Done: I renamed it to “kash Tech”\./);
    const html = files(out).find((f) => f.path === 'index.html')!.content;
    expect(html).toContain('<title>kash Tech</title>');
    expect(html).toContain('</span>kash Tech</a>');
    expect(html).not.toContain('Tech Niche');
    // colours and menu are unchanged
    const before = files(first).find((f) => f.path === 'index.html')!.content;
    expect(/<nav aria-label="Main">(.*?)<\/nav>/.exec(html)![1]).toBe(
      /<nav aria-label="Main">(.*?)<\/nav>/.exec(before)![1],
    );
  });

  it('keeps earlier edits when another one comes after', () => {
    const renamed = edit(first, 'rename it to Kash Tech');
    const green = edit(renamed, 'make it green');
    const css = files(green).find((f) => f.path === 'styles.css')!.content;
    expect(css).toContain('--brand:#16a34a');
    expect(files(green).find((f) => f.path === 'index.html')!.content).toContain('<title>Kash Tech</title>');
    const withPage = edit(green, 'add a gallery page');
    const html = files(withPage).find((f) => f.path === 'index.html')!.content;
    expect(html).toContain('Gallery');
    expect(html).toContain('Kash Tech');
    expect(files(withPage).find((f) => f.path === 'styles.css')!.content).toContain('--brand:#16a34a');
  });

  it('says so when it did not understand, and the first build is unchanged', () => {
    expect(edit(first, 'hmm maybe different')).toMatch(/^I rebuilt .* with your change/);
    expect(first).toMatch(/^Building /);
  });

  it('works for phone apps too', () => {
    const phone = sampleBuild(
      BUILD_SYSTEM_MOBILE,
      buildPrompt([], 'go', sampleBrief('mobile', 'a habit tracker')),
    )!;
    const out = edit(phone, 'rename it to Daily Win', BUILD_SYSTEM_MOBILE);
    expect(files(out).find((f) => f.path === 'index.html')!.content).toContain('<title>Daily Win</title>');
  });
});
