import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  applyEdits,
  autoFix,
  parseEdits,
  BUILD_SYSTEM,
  BUILD_SYSTEM_MOBILE,
  BuildParser,
  cleanPath,
  slug,
  systemFor,
  upsertFile,
  zipApp,
  MAX_FILES,
  type BuildEvent,
} from './apps.logic.js';

const run = (chunks: string[]): BuildEvent[] => {
  const p = new BuildParser();
  return [...chunks.flatMap((c) => p.push(c)), ...p.finish()];
};
const ends = (ev: BuildEvent[]) => ev.filter((e) => e.type === 'file-end');

describe('cleanPath', () => {
  it('accepts simple relative paths and rejects unsafe ones', () => {
    expect(cleanPath('index.html')).toBe('index.html');
    expect(cleanPath('./css/app.css')).toBe('css/app.css');
    for (const bad of ['../x', '/etc/passwd', 'a/../b', '.env', 'a//b', 'sp ace.js', '', 'a/.git/x'])
      expect(cleanPath(bad)).toBeNull();
  });
});

describe('BuildParser', () => {
  const text =
    'Making a counter.\n<<<FILE index.html>>>\n<h1>Hi</h1>\n<<<END>>>\n<<<FILE app.js>>>\nlet n = 0;\n<<<END>>>\n<<<DELETE old.js>>>\n';

  it('reads notes, files and deletes', () => {
    const ev = run([text]);
    expect(ev[0]).toEqual({ type: 'note', text: 'Making a counter.\n' });
    expect(ends(ev)).toEqual([
      { type: 'file-end', path: 'index.html', content: '<h1>Hi</h1>' },
      { type: 'file-end', path: 'app.js', content: 'let n = 0;' },
    ]);
    expect(ev.at(-1)).toEqual({ type: 'delete', path: 'old.js' });
  });

  it('gives the same result however the text is split', () => {
    const whole = run([text]);
    for (const size of [1, 2, 3, 7, 13]) {
      const chunks = text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [];
      const ev = run(chunks);
      expect(ends(ev)).toEqual(ends(whole));
      expect(ev.filter((e) => e.type === 'delete')).toEqual(whole.filter((e) => e.type === 'delete'));
    }
  });

  it('never saves a file that was cut off', () => {
    const ev = run(['<<<FILE a.js>>>\nlet x', ' = 1;']);
    expect(ends(ev)).toHaveLength(0);
  });

  it('accepts a marker without the word FILE, as real models sometimes write it', () => {
    const lazy =
      'Building.\n<<<README.md>>>\n# App\n<<<END>>>\n<<<src/app.js>>>\nlet n = 0;\n<<<END>>>\n<<<DELETE old.js>>>\n';
    for (const size of [1, 4, 9, 1000]) {
      const chunks = lazy.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [];
      const ev = run(chunks);
      expect(ends(ev)).toEqual([
        { type: 'file-end', path: 'README.md', content: '# App' },
        { type: 'file-end', path: 'src/app.js', content: 'let n = 0;' },
      ]);
      expect(ev.at(-1)).toEqual({ type: 'delete', path: 'old.js' });
    }
  });

  it('skips files with unsafe paths', () => {
    const ev = run(['<<<FILE ../evil.sh>>>\nrm -rf\n<<<END>>>\n<<<FILE ok.txt>>>\nfine\n<<<END>>>\n']);
    expect(ends(ev).map((e) => (e as { path: string }).path)).toEqual(['ok.txt']);
  });
});

describe('edits (only the changed parts)', () => {
  const page =
    '<header>\n  <h1>Crumb &amp; Co</h1>\n</header>\n<main>\n  <p>Open 8 to 6</p>\n</main>\n<footer>© 2024</footer>\n';

  it('reads EDIT blocks while streaming and applies them whole', () => {
    const p = new BuildParser();
    const answer =
      'Changing the hours.\n<<<EDIT index.html>>>\n<<<FIND>>>\n  <p>Open 8 to 6</p>\n<<<REPLACE>>>\n  <p>Open 7 to 7</p>\n<<<FIND>>>\n<footer>© 2024</footer>\n<<<REPLACE>>>\n<footer>© 2026</footer>\n<<<END>>>\n<<<FILE app.js>>>\nlet x = 1;\n<<<END>>>\n';
    const events = [];
    for (let i = 0; i < answer.length; i += 5) events.push(...p.push(answer.slice(i, i + 5)));
    events.push(...p.finish());
    const kinds = events.map((e) => e.type).filter((t) => t !== 'file-delta');
    expect(kinds.filter((t, i) => t !== kinds[i - 1])).toEqual([
      'note',
      'edit-start',
      'edit',
      'file-start',
      'file-end',
    ]);
    const edit = events.find((e) => e.type === 'edit')!;
    expect(edit).toMatchObject({ path: 'index.html' });
    const next = applyEdits(page, (edit as { edits: { find: string; replace: string }[] }).edits);
    expect(next).toContain('<p>Open 7 to 7</p>');
    expect(next).toContain('© 2026');
    expect(next).toContain('<h1>Crumb &amp; Co</h1>');
  });

  it('keeps FIND / REPLACE pairs that each end with their own END as edits of the same file', () => {
    // Seen on jackai.si: the second pair was shown in the chat as text and never applied.
    const answer =
      'One button in the header.\n<<<EDIT styles.css>>>\n<<<FIND>>>\n.a{display:flex}\n<<<REPLACE>>>\n.a{display:none}\n<<<END>>>\n<<<FIND>>>\n.b{margin:0}\n<<<REPLACE>>>\n.b{margin:4px}\n<<<END>>>\n\n<<<FIND>>>\n.c{color:red}\n<<<REPLACE>>>\n.c{color:blue}\n<<<END>>>\n<<<EDIT app.js>>>\n<<<FIND>>>\nlet x = 1;\n<<<REPLACE>>>\nlet x = 2;\n<<<END>>>\nDone.\n';
    for (const step of [1, 3, 7, answer.length]) {
      const p = new BuildParser();
      const events = [];
      for (let i = 0; i < answer.length; i += step) events.push(...p.push(answer.slice(i, i + step)));
      events.push(...p.finish());
      const notes = events
        .filter((e) => e.type === 'note')
        .map((e) => (e as { text: string }).text)
        .join('');
      expect(notes.replace(/\s+/g, ' ').trim()).toBe('One button in the header. Done.');
      const edits = events.filter((e) => e.type === 'edit') as { path: string; edits: { find: string }[] }[];
      expect(edits.map((e) => [e.path, e.edits.map((x) => x.find)])).toEqual([
        ['styles.css', ['.a{display:flex}']],
        ['styles.css', ['.b{margin:0}']],
        ['styles.css', ['.c{color:red}']],
        ['app.js', ['let x = 1;']],
      ]);
      let css = '.a{display:flex}\n.b{margin:0}\n.c{color:red}\n';
      for (const e of edits.filter((x) => x.path === 'styles.css'))
        css = applyEdits(css, e.edits as { find: string; replace: string }[])!;
      expect(css).toBe('.a{display:none}\n.b{margin:4px}\n.c{color:blue}\n');
    }
  });

  it('places a FIND that differs only in indentation, and refuses one that is missing or ambiguous', () => {
    expect(applyEdits(page, [{ find: '<p>Open 8 to 6</p>', replace: '<p>Shut</p>' }])).toContain(
      '  <p>Shut</p>',
    );
    expect(
      applyEdits(page, [{ find: '<main>\n<p>Open 8 to 6</p>\n</main>', replace: '<main></main>' }]),
    ).toBe('<header>\n  <h1>Crumb &amp; Co</h1>\n</header>\n<main></main>\n<footer>© 2024</footer>\n');
    expect(applyEdits(page, [{ find: '<p>Closed</p>', replace: 'x' }])).toBeNull();
    expect(applyEdits('<li>a</li>\n<li>a</li>\n', [{ find: '<li>a</li>', replace: 'b' }])).toBeNull();
    // One pair that doesn't fit: nothing changes (never half an edit).
    expect(
      applyEdits(page, [
        { find: '  <p>Open 8 to 6</p>', replace: '  <p>Shut</p>' },
        { find: 'nope', replace: 'x' },
      ]),
    ).toBeNull();
    // Removing: an empty REPLACE.
    expect(parseEdits('<<<FIND>>>\n<footer>© 2024</footer>\n<<<REPLACE>>>\n')).toEqual([
      { find: '<footer>© 2024</footer>', replace: '' },
    ]);
  });
});

describe('autoFix', () => {
  it('updates an old © year and keeps hidden things hidden, without the AI', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    const files = [
      {
        path: 'index.html',
        content:
          '<head></head><div class="sheet" hidden></div><footer>&copy; 2024 Crumb · © 2019–2024 range</footer>',
      },
      { path: 'styles.css', content: '.sheet{display:flex}' },
    ];
    expect(autoFix(files, now).sort()).toEqual(['index.html', 'styles.css']);
    expect(files[0]!.content).toContain('&copy; 2026 Crumb');
    expect(files[0]!.content).toContain('© 2019–2024'); // a range is left as it is
    expect(files[1]!.content.startsWith('[hidden]{display:none!important}')).toBe(true);
    expect(autoFix(files, now)).toEqual([]);
  });

  it('makes scroll-reveal sections appear by themselves, but leaves menus and pop-ups hidden', () => {
    const css = [
      '.js [data-reveal]{opacity:0;transform:translateY(18px);transition:opacity .5s}',
      '.js [data-reveal].revealed{opacity:1;transform:none}',
      '.fade-up{opacity:0}',
      '.modal{opacity:0;pointer-events:none}',
      '.menu.reveal-panel{opacity:0}',
      '.toast{opacity:0}',
      '.hero-fade{opacity:0;animation:rise .4s .1s forwards}',
    ].join('\n');
    const files = [
      { path: 'index.html', content: '<head></head><section data-reveal>Hi</section>' },
      { path: 'styles.css', content: css },
    ];
    expect(autoFix(files)).toEqual(['styles.css']);
    const added = files[1]!.content.slice(css.length);
    expect(added).toContain('.js [data-reveal],.fade-up{animation:jk-show .6s ease 2.5s forwards}');
    expect(added).toContain('@keyframes jk-show{to{opacity:1;transform:none}}');
    expect(added).not.toMatch(/modal|menu|toast|hero-fade/);
    expect(autoFix(files)).toEqual([]); // once only
  });
});

describe('upsertFile', () => {
  it('adds, replaces and enforces limits', () => {
    const files = [{ path: 'a', content: '1' }];
    expect(upsertFile(files, 'a', '2')).toBeNull();
    expect(files).toEqual([{ path: 'a', content: '2' }]);
    expect(upsertFile(files, 'b', 'x'.repeat(200_001))).toMatch(/too big/);
    for (let i = 0; i < MAX_FILES; i++) upsertFile(files, `f${i}`, 'x');
    expect(files).toHaveLength(MAX_FILES);
    expect(upsertFile(files, 'one-more', 'x')).toMatch(/files/);
  });
});

describe('zipApp', () => {
  it('puts every file in one folder', () => {
    const out = unzipSync(zipApp('My Cool App!', [{ path: 'css/a.css', content: 'b{}' }]));
    expect(slug('My Cool App!')).toBe('my-cool-app');
    expect(strFromU8(out['my-cool-app/css/a.css']!)).toBe('b{}');
  });
});

describe('back end in the zip', () => {
  it('tells Jack to put the server in backend/ with a real database, and accepts those paths', () => {
    expect(BUILD_SYSTEM).toContain('backend/');
    expect(BUILD_SYSTEM).toMatch(/SQLite/);
    expect(cleanPath('backend/server.js')).toBe('backend/server.js');
    expect(cleanPath('backend/env.example')).toBe('backend/env.example');
    const out = unzipSync(
      zipApp('Todo', [
        { path: 'index.html', content: '<p>x</p>' },
        { path: 'backend/server.js', content: 'ok' },
      ]),
    );
    expect(Object.keys(out).sort()).toEqual(['todo/backend/server.js', 'todo/index.html']);
  });
});

describe('website and mobile builders', () => {
  it('picks the prompt by kind; both teach front-end design and the same reply format', () => {
    expect(systemFor('website')).toBe(BUILD_SYSTEM);
    expect(systemFor(undefined)).toBe(BUILD_SYSTEM);
    expect(systemFor('mobile')).toBe(BUILD_SYSTEM_MOBILE);
    for (const prompt of [BUILD_SYSTEM, BUILD_SYSTEM_MOBILE]) {
      expect(prompt).toContain('senior product designer');
      expect(prompt).toContain('<<<FILE path/name.ext>>>');
    }
    expect(BUILD_SYSTEM_MOBILE).toContain('390 x 844');
    expect(BUILD_SYSTEM_MOBILE).toContain('Capacitor');
    expect(BUILD_SYSTEM).not.toContain('390 x 844');
  });
});

import { PLAN_SYSTEM, briefSchema, briefText, planPrompt, type Brief } from './apps.brief.js';
import { DESIGN_BRAIN } from './apps.design.js';
import { buildPrompt as buildPromptWithPlan } from './apps.logic.js';

const brief: Brief = {
  name: 'Sunrise Bakery',
  summary: 'A warm website for a neighbourhood bakery where people can see the menu and order a cake.',
  audience: 'Families nearby',
  goal: 'Order a cake',
  pages: [
    { name: 'Home', what: 'A welcome and todays bakes' },
    { name: 'Menu', what: 'Breads, cakes and prices' },
  ],
  features: ['See the menu', 'Order a cake'],
  look: {
    mood: 'warm and friendly',
    colors: [
      { name: 'Cream', hex: '#fff7ec' },
      { name: 'Berry', hex: '#c2255c' },
    ],
    style: 'Rounded cards and a big friendly headline',
  },
  content: ['Sample prices'],
  assumptions: ['Orders are collected in the shop'],
  questions: ['What is the shop called?'],
};

describe('the plan and the design training', () => {
  it('accepts a good plan and refuses a bad colour or an empty page list', () => {
    expect(briefSchema.safeParse(brief).success).toBe(true);
    expect(
      briefSchema.safeParse({
        ...brief,
        look: { ...brief.look, colors: [{ name: 'x', hex: 'red' }, brief.look.colors[0]] },
      }).success,
    ).toBe(false);
    expect(briefSchema.safeParse({ ...brief, pages: [] }).success).toBe(false);
    expect(briefSchema.safeParse({ ...brief, questions: ['a', 'b', 'c', 'd'] }).success).toBe(false);
  });

  it('asks the planner for everyday words and decisions, not technical ones', () => {
    expect(PLAN_SYSTEM).toMatch(/NOT technical/);
    expect(PLAN_SYSTEM).toMatch(/assumptions/);
    expect(PLAN_SYSTEM).toMatch(/same language/);
    expect(planPrompt('mobile', 'a habit app')).toContain('a phone app');
    expect(planPrompt('website', 'a bakery', brief)).toContain('The plan so far');
  });

  it('shows the builder the approved plan, and trains both builders on design', () => {
    const text = briefText(brief);
    expect(text).toContain('Berry #c2255c');
    expect(buildPromptWithPlan([], 'go', brief)).toContain('Approved plan');
    expect(buildPromptWithPlan([], 'go', brief)).toContain('Order a cake');
    expect(buildPromptWithPlan([], 'go')).not.toContain('Approved plan');
    for (const prompt of [BUILD_SYSTEM, BUILD_SYSTEM_MOBILE]) {
      expect(prompt).toContain(DESIGN_BRAIN.slice(0, 80));
    }
    expect(DESIGN_BRAIN).toMatch(/clamp\(/);
    expect(DESIGN_BRAIN).toMatch(/prefers-reduced-motion/);
    expect(DESIGN_BRAIN).toMatch(/Never link to outside images/);
  });
});
