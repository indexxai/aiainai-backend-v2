import { zodSchema } from 'ai';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fromPlanOutput, planOutputSchema } from './apps.brief.js';
import { BUILD_SYSTEM, buildPrompt, looksPartial, qualityIssues } from './apps.logic.js';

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

  it('shortens a line that is a little too long instead of losing the whole plan (seen with Claude Sonnet)', () => {
    const long = 'Welcome message with a warm photo-style illustration and a clear Book a session button';
    expect(long.length).toBeGreaterThan(80);
    const parsed = planOutputSchema.parse({
      name: 'Dr. Sarah Psychology',
      summary: 's',
      audience: 'a',
      goal: 'g',
      pages: [{ name: 'Home', what: 'w' }],
      features: ['f'],
      sections: [{ page: 'Home', blocks: [long] }],
      look: {
        mood: 'm',
        colors: [
          { name: 'A', hex: '#ffffff' },
          { name: 'B', hex: '#000000' },
        ],
        style: 's',
      },
      content: [],
      assumptions: [],
      questions: [],
    });
    expect(parsed.sections![0]!.blocks[0]!.length).toBe(80);
    expect(parsed.sections![0]!.blocks[0]!.endsWith('…')).toBe(true);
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

describe('quality check', () => {
  it('catches what gpt-4o left in a real bakery build', () => {
    const real = JSON.parse(
      readFileSync(new URL('./fixtures/gpt4o-bakery.json', import.meta.url), 'utf8'),
    ) as Record<string, string>;
    const issues = qualityIssues(
      Object.entries(real).map(([path, content]) => ({ path, content })),
      new Date('2026-12-06'),
    ).join('\n');
    expect(issues).toContain('"Store Image"');
    expect(issues).toContain('"Map to Bakery"');
    expect(issues).toContain('© 2023');
    expect(issues).toContain('"Menu"');
    expect(issues).toContain('"Explore Bakes"');
  });
  it('catches empty grey boxes, an unstyled form and a "Welcome to" headline (second real build)', () => {
    const files = [
      {
        path: 'index.html',
        content:
          '<h1>Welcome to Crumb & Co!</h1><div class="image-placeholder"></div><div class="hero-art"></div><form><label>Name</label><input><button type="submit">Send</button></form><div class="map-placeholder"></div>',
      },
      {
        path: 'styles.css',
        content:
          '.image-placeholder, .map-placeholder { background-color: var(--line); height: 200px; }\n.hero-art { background: linear-gradient(red, blue) }\n.primary-btn { color: red }',
      },
    ];
    const issues = qualityIssues(files, new Date('2026-12-06')).join('\n');
    expect(issues).toContain('.image-placeholder');
    expect(issues).toContain('.map-placeholder');
    expect(issues).not.toContain('hero-art');
    expect(issues).toContain('"Welcome to Crumb & Co!" is generic');
    expect(issues).toContain('The form has no styling');
  });
  it('catches stand-in names and nearly empty sections (real yoga and blog builds)', () => {
    const files = [
      {
        path: 'index.html',
        content:
          '<section id="about"><h2>About</h2><p>Meet our experienced instructors dedicated to your wellness.</p><div>Instructor A</div><div>Instructor B</div><div>Instructor C</div></section><section id="posts"><h2>Posts</h2><input placeholder="Search for ingredients..."></section><section id="contact"><h2>Contact</h2><form><input></form></section><p>Open 2 hours a day, class 1 hours</p>',
      },
    ];
    const issues = qualityIssues(files, new Date('2026-12-06')).join('\n');
    expect(issues).toContain('"Instructor A", "Instructor B", "Instructor C"');
    expect(issues).toContain('nearly empty: "Posts"');
    expect(issues).not.toContain('"Contact"');
    expect(issues).not.toContain('Class 1');
  });
  it('catches a sheet that is marked hidden but shown by its CSS (real gpt-4.1 phone app)', () => {
    const html = {
      path: 'index.html',
      content: '<div class="sheet-mask" hidden></div><div class="sheet" hidden><h2>Add Habit</h2></div>',
    };
    const bad = {
      path: 'styles.css',
      content: '.sheet-mask{display:none}\n.sheet { position: fixed; display: flex; }',
    };
    expect(qualityIssues([html, bad]).join('\n')).toContain('.sheet');
    expect(qualityIssues([html, bad]).join('\n')).not.toContain('.sheet-mask');
    const good = { ...bad, content: `[hidden] { display: none !important; }\n${bad.content}` };
    expect(qualityIssues([html, good]).join('\n')).not.toContain('marked hidden');
  });
  it('catches a page that loads a file that does not exist, and content hidden until the script runs (real Sonnet build)', () => {
    const html = {
      path: 'index.html',
      content:
        '<link rel="stylesheet" href="styles.css"><section id="about" data-reveal><h2>About</h2><p>Dr Sarah has helped people feel calmer for fifteen years, in person and online.</p></section><script src="app.js"></script>',
    };
    const css = {
      path: 'styles.css',
      content: '[data-reveal] { opacity: 0; transform: translateY(12px) }\n.in { opacity: 1 }',
    };
    const issues = qualityIssues([html, css]).join('\n');
    expect(issues).toContain('The page loads app.js, but that file does not exist');
    expect(issues).toContain('Content starts invisible');
    const fixed = [
      {
        ...html,
        content: html.content.replace(
          '<link',
          "<script>document.documentElement.classList.add('js')</script><link",
        ),
      },
      { ...css, content: css.content.replace('[data-reveal]', '.js [data-reveal]') },
      { path: 'app.js', content: 'document.querySelectorAll("[data-reveal]")' },
    ];
    expect(qualityIssues(fixed).join('\n')).not.toMatch(/does not exist|starts invisible/);
  });

  it('tells the builder about problems already in the site when a change is asked', () => {
    const files = [{ path: 'index.html', content: '<h1>Calm minds</h1><script src="app.js"></script>' }];
    expect(buildPrompt(files, 'the page is empty')).toContain(
      'The page loads app.js, but that file does not exist',
    );
    expect(buildPrompt([], 'build it')).not.toContain('Problems found');
  });

  it('leaves working buttons, forms and real links alone', () => {
    const files = [
      {
        path: 'index.html',
        content:
          '<nav><a href="#top">Top</a><a href="#c">Contact</a></nav><button id="menu">Menu</button><button data-open-cart>Cart</button><button data-close-sheet>Done</button><form><button>Send</button></form><section id="c"><p>Map of the area is below, with the address, parking tips and the nearest bus stop.</p></section><footer>&copy; 2026</footer>',
      },
      {
        path: 'app.js',
        content:
          "document.getElementById('menu').onclick=()=>{};document.querySelector('[data-open-cart]');x.dataset.closeSheet",
      },
    ];
    expect(qualityIssues(files, new Date('2026-12-06'))).toEqual([]);
  });
});

describe('partial files from the model', () => {
  const css = `:root{--bg:#fff}\n${'.card{padding:24px;border-radius:16px}\n'.repeat(80)}`;
  it('spots a "the rest stays the same" fragment (seen with gpt-4o)', () => {
    const fragment =
      '/* All previous styles remain unchanged */\n:root {\n    /* Previous custom properties remain unchanged */\n}\n\n.map-placeholder {\n    position: relative;\n}\n';
    expect(looksPartial(css, fragment)).toBe(true);
    expect(looksPartial(css, '/* ... rest of the styles ... */\n.btn{color:red}')).toBe(true);
    expect(looksPartial('<html>' + 'x'.repeat(3000), '<!-- rest of the page unchanged --><h1>Hi</h1>')).toBe(
      true,
    );
  });
  it('spots a big file cut down to a sliver', () => {
    expect(looksPartial(css, '.btn{color:red}')).toBe(true);
  });
  it('accepts complete files, new files and ordinary comments', () => {
    expect(looksPartial(undefined, '/* unchanged */')).toBe(false);
    expect(looksPartial(css, css.replace('#fff', '#000'))).toBe(false);
    expect(looksPartial(css, `/* Cards keep the same padding on phones */\n${css}`)).toBe(false);
    expect(
      looksPartial('let a=1;\n'.repeat(50), '// keep existing items in storage\nlet a=1;\n'.repeat(50)),
    ).toBe(false);
    expect(looksPartial('short', 'x')).toBe(false);
  });
});

describe('sites with steps (shop, booking)', () => {
  it('asks for each step as its own page file, sharing data through localStorage', () => {
    const prompt = BUILD_SYSTEM;
    expect(prompt).toMatch(/STEP people go through gets its own HTML file/);
    expect(prompt).toMatch(/through localStorage/);
    expect(prompt).toMatch(/Add to cart .*→ cart .*→ checkout .*→ payment .*→ confirmation/);
  });

  it('finds pages that are linked to but were never written, on any page', () => {
    const page = (body: string) => `<html><head></head><body>${body}</body></html>`;
    const files = [
      {
        path: 'index.html',
        content: page('<nav><a href="product.html">Product</a><a href="cart.html">Cart</a></nav>'),
      },
      { path: 'product.html', content: page('<a href="cart.html">Cart</a>') },
      {
        path: 'cart.html',
        content: page(
          '<button onclick="location.href=\'checkout.html\'">Checkout</button><a href="index.html#faq">FAQ</a>',
        ),
      },
      { path: 'app.js', content: "form.onsubmit = () => { location.href = 'payment.html' }" },
    ];
    const issues = qualityIssues(files).join('\n');
    expect(issues).toContain('never written');
    expect(issues).toContain('checkout.html');
    expect(issues).toContain('payment.html');
    expect(issues).not.toMatch(/never written[^\n]*\b(?:cart|product|index)\.html/);
    files.push({ path: 'checkout.html', content: page('') }, { path: 'payment.html', content: page('') });
    expect(qualityIssues(files).join('\n')).not.toContain('never written');
  });
});
