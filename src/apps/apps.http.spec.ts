import type { INestApplication } from '@nestjs/common';
import { unzipSync, strFromU8 } from 'fflate';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GatewayService, type GatewayEvent, type GatewayRequest } from '../gateway/gateway.service.js';
import { createMemoryApp } from '../testing/memory-app.js';
import { AppError } from '../common/api-error.js';

const NO_CREDITS = '__no_credits__';

/** Apps over HTTP: build file by file, history, hand edits, zip, and who can see what. */
describe('apps over HTTP', () => {
  let app: INestApplication;
  const codes: Record<string, string> = {};
  const origin = { origin: 'http://localhost:3000' };
  const api = () => request(app.getHttpServer());
  const seen: GatewayRequest[] = [];
  let answer = '';
  let hold: Promise<void> | null = null;
  let thoughts: string[] = [];
  const queue: string[] = [];
  const plans: { system: string; user: string }[] = [];
  const planAnswer = {
    name: 'Sunrise Bakery',
    summary: 'A warm website for a bakery.',
    audience: 'Families nearby',
    goal: 'Order a cake',
    pages: [{ name: 'Home', what: 'A welcome' }],
    features: ['Order a cake'],
    look: {
      mood: 'warm',
      colors: [
        { name: 'Cream', hex: '#fff7ec' },
        { name: 'Berry', hex: '#c2255c' },
      ],
      style: 'Rounded cards',
    },
    content: [],
    assumptions: ['Pick up in the shop'],
    questions: [],
  };
  let a = '';
  let b = '';

  const signUp = async (email: string) => {
    const password = 'correct-horse-9';
    const ip = { 'x-forwarded-for': email };
    await api()
      .post('/api/auth/sign-up/email')
      .set(origin)
      .set(ip)
      .send({ name: 'P', email, password })
      .expect(200);
    await new Promise((r) => setTimeout(r, 20));
    await api()
      .post('/api/auth/email-otp/verify-email')
      .set(origin)
      .set(ip)
      .send({ email, otp: codes[email] })
      .expect(200);
    const res = await api()
      .post('/api/auth/sign-in/email')
      .set(origin)
      .set(ip)
      .send({ email, password })
      .expect(200);
    return (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
  };
  const send = (cookie: string, method: 'post' | 'put' | 'delete', path: string, body?: object) =>
    api()[method](`/api${path}`).set(origin).set('cookie', cookie).send(body);
  const get = (cookie: string, path: string) => api().get(`/api${path}`).set('cookie', cookie);
  const build = (cookie: string, id: string, request: string | { resume: true }) =>
    api()
      .post(`/api/apps/${id}/build`)
      .set(origin)
      .set('cookie', cookie)
      .send(typeof request === 'string' ? { request } : request)
      .buffer(true)
      .parse((res, cb) => {
        let d = '';
        res.on('data', (c: Buffer) => (d += c.toString()));
        res.on('end', () => cb(null, d));
      });

  beforeAll(async () => {
    app = await createMemoryApp({ credits: 100, demoDelayMs: 0, onCode: (e, c) => (codes[e] = c) });
    await app.init();
    const gw = app.get(GatewayService);
    gw.stream = async function* (req: GatewayRequest): AsyncGenerator<GatewayEvent> {
      seen.push(req);
      yield { type: 'start', model: { key: 'm', name: 'M', provider: 'p' }, auto: true, credits: 1 };
      const say = queue.length ? queue.shift()! : answer;
      // Not enough credits for this pass: the hold is refused before anything is written.
      if (say === NO_CREDITS)
        throw new AppError('insufficient_credits', 'You don’t have enough credits for this.', 402, {
          needed: 30,
          available: 5,
        });
      for (const t of thoughts) yield { type: 'thinking', delta: t };
      for (let i = 0; i < say.length; i += 9) {
        // A test can hold the answer halfway, to look at the build while it runs.
        if (hold && i >= say.length / 2) await hold;
        yield { type: 'text', delta: say.slice(i, i + 9) };
      }
      yield { type: 'finish', outcome: 'ok', credits: 1, usage: { inputTokens: 1, outputTokens: 1 } };
    };
    gw.object = (async (req: {
      schema: { parse: (v: unknown) => unknown };
      messages: { content: unknown }[];
      system?: string;
    }) => {
      plans.push({ system: req.system ?? '', user: String(req.messages[0]!.content) });
      return {
        object: req.schema.parse(planAnswer),
        model: { key: 'm', name: 'M', provider: 'p' },
        auto: true,
        credits: 1,
      };
    }) as unknown as typeof gw.object;
    a = await signUp('apps-a@example.com');
    b = await signUp('apps-b@example.com');
  });
  afterAll(async () => app?.close());

  it('builds files step by step, keeps the history, and shows the current files to the next request', async () => {
    const created = await send(a, 'post', '/apps', { name: 'Counter' }).expect(200);
    const id = created.body.id as string;
    await send(a, 'post', '/apps', { name: '  ' }).expect(422);
    expect(created.body.kind).toBe('website');
    await send(a, 'post', '/apps', { name: 'Bad', kind: 'desktop' }).expect(422);

    answer =
      'A counter.\n<<<FILE index.html>>>\n<button id=b>0</button>\n<script src=app.js></script>\n<<<END>>>\n<<<FILE app.js>>>\nlet n=0; document.getElementById("b");\n<<<END>>>\n';
    const res = await build(a, id, 'a counter button').expect(200);
    const text = res.body as string;
    expect(text).toContain('event: file-start');
    expect(text).toContain('event: file-end');
    expect(text).toContain('event: done');

    const one = await get(a, `/apps/${id}`).expect(200);
    expect(one.body.status).toBe('ready');
    expect(one.body.files.map((f: { path: string }) => f.path).sort()).toEqual(['app.js', 'index.html']);
    expect(one.body.steps).toHaveLength(1);
    expect(one.body.steps[0]).toMatchObject({ request: 'a counter button', note: 'A counter.', removed: [] });

    answer = 'Adding reset.\n<<<FILE app.js>>>\nlet n=0; // reset\n<<<END>>>\n<<<DELETE index.html>>>\n';
    await build(a, id, 'add reset').expect(200);
    expect(String(seen.at(-1)!.messages[0]!.content)).toContain('<<<FILE index.html>>>');
    const two = await get(a, `/apps/${id}`).expect(200);
    expect(two.body.files.map((f: { path: string }) => f.path)).toEqual(['app.js']);
    expect(two.body.steps.map((s: { changed: string[] }) => s.changed)).toEqual([
      ['index.html', 'app.js'],
      ['app.js'],
    ]);
  });

  it('saves what a running build is doing, so the page can follow it with short requests', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Follow' }).expect(200)).body.id as string;
    answer = `Writing it.\n<<<FILE index.html>>>\n<h1>Hello</h1>\n${'<p>more</p>\n'.repeat(40)}<<<END>>>\n`;
    let release!: () => void;
    hold = new Promise<void>((r) => (release = r));
    const running = build(a, id, 'a page').then((r) => r);
    let state: {
      status: string;
      progress: { step: string; path: string | null; note: string } | null;
    } | null = null;
    for (let i = 0; i < 50; i++) {
      state = (await get(a, `/apps/${id}/progress`).expect(200)).body;
      if (state?.progress?.path) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(state).toMatchObject({
      status: 'building',
      progress: { step: 'Building the whole website', path: 'index.html', note: 'Writing it.\n' },
    });
    expect((await get(a, `/apps/${id}`).expect(200)).body.progress.path).toBe('index.html');
    release();
    hold = null;
    const text = (await running).body as string;
    expect(text).toContain('event: step\ndata: {"text":"Building the whole website"}');
    const after = (await get(a, `/apps/${id}/progress`).expect(200)).body;
    expect(after).toMatchObject({ status: 'ready', progress: null, error: null });
    expect(after.files).toEqual([{ path: 'index.html', size: expect.any(Number) }]);
    await get(b, `/apps/${id}/progress`).expect(404);
  });

  it('passes on what Jack is thinking before he writes, live and in the saved progress', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Think' }).expect(200)).body.id as string;
    thoughts = ['**Reading the plan** ', 'Choosing a warm palette. '];
    answer = `<<<FILE index.html>>>\n<h1>Hi</h1>\n${'<p>more</p>\n'.repeat(30)}<<<END>>>\n`;
    let release!: () => void;
    hold = new Promise<void>((r) => (release = r));
    const running = build(a, id, 'a page').then((r) => r);
    let state: { progress: { thinking: string } | null } | null = null;
    for (let i = 0; i < 50; i++) {
      state = (await get(a, `/apps/${id}/progress`).expect(200)).body;
      if (state?.progress?.thinking) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(state?.progress?.thinking).toBe('**Reading the plan** Choosing a warm palette. ');
    release();
    hold = null;
    thoughts = [];
    const text = (await running).body as string;
    expect(text).toContain('event: thinking\ndata: {"text":"Choosing a warm palette. "}');
    expect((await get(a, `/apps/${id}/progress`).expect(200)).body.status).toBe('ready');
  });

  it('makes a change by editing only the changed parts, and writes the file whole if an edit misses', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Bakery' }).expect(200)).body.id as string;
    const page = `<h1>Crumb</h1>\n${'<p>bread</p>\n'.repeat(30)}<footer>Open 8 to 6</footer>`;
    answer = `New site.\n<<<FILE index.html>>>\n${page}\n<<<END>>>\n`;
    await build(a, id, 'a bakery site').expect(200);

    answer =
      'New hours.\n<<<EDIT index.html>>>\n<<<FIND>>>\n<footer>Open 8 to 6</footer>\n<<<REPLACE>>>\n<footer>Open 7 to 7</footer>\n<<<END>>>\n';
    const text = (await build(a, id, 'open 7 to 7')).body as string;
    expect(text).toContain('event: file-edit');
    expect(text).toContain('event: file-end');
    const one = (await get(a, `/apps/${id}`).expect(200)).body;
    expect(one.files[0].content).toBe(page.replace('Open 8 to 6', 'Open 7 to 7') + '\n');
    expect(one.steps.at(-1)).toMatchObject({ request: 'open 7 to 7', changed: ['index.html'] });

    // FIND isn't in the file: nothing is half-changed, and the file is written whole in one more go.
    const calls = seen.length;
    queue.push(
      'Bigger title.\n<<<EDIT index.html>>>\n<<<FIND>>>\n<h1>Crumbs and more</h1>\n<<<REPLACE>>>\n<h1>CRUMB</h1>\n<<<END>>>\n',
      `Here it is whole.\n<<<FILE index.html>>>\n${page.replace('<h1>Crumb</h1>', '<h1>CRUMB</h1>').replace('Open 8 to 6', 'Open 7 to 7')}\n<<<END>>>\n`,
    );
    await build(a, id, 'make the title uppercase').expect(200);
    expect(seen.length - calls).toBe(2);
    expect(String(seen.at(-1)!.messages[0]!.content)).toContain('could not be applied');
    const two = (await get(a, `/apps/${id}`).expect(200)).body;
    expect(two.status).toBe('ready');
    expect(two.files[0].content).toContain('<h1>CRUMB</h1>');
    expect(two.files[0].content).toContain('Open 7 to 7');
  });

  it('lets the person edit files, rejects unsafe paths, and zips the project', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Notes App' }).expect(200)).body.id as string;
    await get(a, `/apps/${id}/zip`).expect(409);
    await send(a, 'put', `/apps/${id}/files`, { path: '../x.js', content: 'no' }).expect(400);
    await send(a, 'put', `/apps/${id}/files`, { path: 'index.html', content: '<p>hi</p>' }).expect(200);
    const zip = await api()
      .get(`/api/apps/${id}/zip`)
      .set('cookie', a)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    expect(zip.headers['content-disposition']).toContain('notes-app.zip');
    const files = unzipSync(new Uint8Array(zip.body as Buffer));
    expect(strFromU8(files['notes-app/index.html']!)).toBe('<p>hi</p>');
    await api().delete(`/api/apps/${id}/files?path=index.html`).set(origin).set('cookie', a).expect(200);
  });

  it("keeps one person's apps from another", async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Private' }).expect(200)).body.id as string;
    await get(b, `/apps/${id}`).expect(404);
    await build(b, id, 'hack').expect(404);
    await get(b, `/apps/${id}/zip`).expect(404);
    expect((await get(b, '/apps').expect(200)).body).toEqual([]);
    await send(a, 'delete', `/apps/${id}`).expect(204);
    await get(a, `/apps/${id}`).expect(404);
  });

  it('are created with their own kind, listed with it, and built with the mobile prompt', async () => {
    const phone = await send(a, 'post', '/apps', { name: 'Habit app', kind: 'mobile' }).expect(200);
    expect(phone.body.kind).toBe('mobile');
    const id = phone.body.id as string;
    answer = 'A phone app.\n<<<FILE index.html>>>\n<p>hi</p>\n<<<END>>>\n';
    await build(a, id, 'a habit tracker').expect(200);
    expect(seen.at(-1)!.system).toContain('390 x 844');
    const list = await get(a, '/apps').expect(200);
    const kinds = Object.fromEntries(list.body.map((x: { id: string; kind: string }) => [x.id, x.kind]));
    expect(kinds[id]).toBe('mobile');
  });

  it('gives the builder one more go when the site has pages that are not in the plan', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'x' }).expect(200)).body.id as string;
    const pages = [
      { name: 'Home', what: 'Welcome' },
      { name: 'Contact', what: 'A form' },
    ];
    await send(a, 'put', `/apps/${id}/brief`, { ...planAnswer, pages }).expect(200);
    const nav = (links: string) =>
      `<<<FILE index.html>>>\n<nav aria-label="Main">${links}</nav>${[...links.matchAll(/href="#([^"]+)"/g)].map((m) => `<section id="${m[1]}"><p>Real content for this page, written for the business, with enough detail to read.</p></section>`).join('')}\n<<<END>>>\n`;
    queue.push(
      `Built.\n${nav('<a href="#a">How it works</a><a href="#c">Contact</a>')}`,
      `Fixed.\n${nav('<a href="#c">Contact</a>')}`,
    );
    const before = seen.length;
    const res = await build(a, id, 'build it').expect(200);
    expect(res.body as string).toContain('event: done');
    expect(seen.length - before).toBe(2);
    const fix = String(seen.at(-1)!.messages[0]!.content);
    expect(fix).toMatch(/exactly these pages: Home, Contact/);
    expect(fix).toContain('how it works');
    const one = await get(a, `/apps/${id}`).expect(200);
    expect(one.body.files[0].content).not.toContain('How it works');

    // a faithful build is not run twice
    queue.push(`Built.\n${nav('<a href="#c">Contact</a>')}`);
    const n = seen.length;
    await build(a, id, 'change the colour').expect(200);
    expect(seen.length - n).toBe(1);

    // a chat change that adds a page is kept (no repair pass), and the plan follows it
    queue.push(`Added.\n${nav('<a href="#c">Contact</a><a href="#faq">FAQ</a>')}`);
    const m = seen.length;
    await build(a, id, 'add an FAQ page').expect(200);
    expect(seen.length - m).toBe(1);
    const after = await get(a, `/apps/${id}`).expect(200);
    expect(after.body.files[0].content).toContain('FAQ');
    expect(after.body.brief.pages.map((p: { name: string }) => p.name)).toEqual(['Home', 'Contact', 'FAQ']);
  });

  it('rewrites a file that was cut off when the answer ran out of room', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Cut' }).expect(200)).body.id as string;
    const good =
      '<h1>Fresh bread daily</h1><p>Sourdough, croissants and cakes baked every morning in Lahore.</p>';
    queue.push(
      `Building.\n<<<FILE README.md>>>\n# Cut\n<<<END>>>\n<<<FILE index.html>>>\n<h1>Fresh bre`,
      `Again.\n<<<FILE index.html>>>\n${good}\n<<<END>>>`,
    );
    const n = seen.length;
    await build(a, id, 'build it').expect(200);
    expect(seen.length - n).toBe(2);
    expect(String(seen.at(-1)!.messages[0]!.content)).toContain('cut off while writing index.html');
    const one = await get(a, `/apps/${id}`).expect(200);
    expect(one.body.status).toBe('ready');
    expect(one.body.files.find((f: { path: string }) => f.path === 'index.html').content).toContain(
      'Fresh bread daily',
    );

    // cut off twice: the person is told what happened instead of getting a silent half-site
    const id2 = (await send(a, 'post', '/apps', { name: 'Cut2' }).expect(200)).body.id as string;
    queue.push(`B.\n<<<FILE index.html>>>\n<h1>Fre`, `B.\n<<<FILE index.html>>>\n<h1>Fre`);
    await build(a, id2, 'build it').expect(200);
    const two = await get(a, `/apps/${id2}`).expect(200);
    expect(two.body.error).toContain('ran out of room while writing index.html');
  });

  it('keeps the whole file when the model sends only part of it', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'P' }).expect(200)).body.id as string;
    const full = `:root{--bg:#fff}\n${'.card{padding:24px}\n'.repeat(150)}`;
    queue.push(
      `Built.\n<<<FILE index.html>>>\n<h1>Fresh bread daily</h1>\n<<<END>>>\n<<<FILE styles.css>>>\n${full}<<<END>>>`,
    );
    await build(a, id, 'build it').expect(200);
    queue.push(
      `Bigger button.\n<<<FILE styles.css>>>\n/* All previous styles remain unchanged */\n.btn{padding:20px}\n<<<END>>>`,
    );
    const res = await build(a, id, 'make the button bigger').expect(200);
    expect(res.body as string).toContain('event: file-skipped');
    expect(res.body as string).toContain('only part of this file');
    const after = await get(a, `/apps/${id}`).expect(200);
    expect(after.body.files.find((f: { path: string }) => f.path === 'styles.css').content).toBe(full);
  });

  it('gives the builder one fix-up pass for problems a person would notice, and only new ones', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Q' }).expect(200)).body.id as string;
    const broken = (year: number) =>
      `Built.\n<<<FILE index.html>>>\n<nav><a href="#c">Contact</a></nav><button class="go">Order</button><section id="c"><div class="map-placeholder">Map to Bakery</div></section><footer>&copy; ${year}</footer>\n<<<END>>>`;
    queue.push(
      broken(2020),
      `Fixed.\n<<<FILE index.html>>>\n<nav><a href="#c">Contact</a></nav><section id="c">ok</section>\n<<<END>>>`,
    );
    const n = seen.length;
    await build(a, id, 'build it').expect(200);
    expect(seen.length - n).toBe(2);
    const fix = String(seen.at(-1)!.messages[0]!.content);
    expect(fix).toContain('"Map to Bakery"');
    // An old © year is fixed in code straight away, not left to the AI.
    expect(fix).not.toContain('© 2020');
    expect(fix).toContain(`&copy; ${new Date().getFullYear()}`);
    expect(fix).toContain('"Order"');

    // problems that were already there before a change do not trigger another pass every time
    queue.push(broken(2020), broken(2020)); // a change brings them back and the fix-up pass fails to fix them
    await build(a, id, 'make it green').expect(200);
    queue.push(broken(2020));
    const m = seen.length;
    await build(a, id, 'make it blue').expect(200);
    expect(seen.length - m).toBe(1);
  });

  it('plans first in plain words, names a new app, and builds from the approved plan', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'x' }).expect(200)).body.id as string;
    await send(a, 'post', `/apps/${id}/plan`, { request: '  ' }).expect(422);
    const res = await send(a, 'post', `/apps/${id}/plan`, { request: 'a website for my bakery' }).expect(200);
    expect(res.body.brief.name).toBe('Sunrise Bakery');
    expect(res.body.name).toBe('Sunrise Bakery');
    expect(plans.at(-1)!.system).toMatch(/NOT technical/);
    expect(plans.at(-1)!.user).toContain('a website for my bakery');

    const saved = await get(a, `/apps/${id}`).expect(200);
    expect(saved.body.name).toBe('Sunrise Bakery');
    expect(saved.body.brief.goal).toBe('Order a cake');

    const edited = { ...planAnswer, goal: 'Book a table' };
    const put = await send(a, 'put', `/apps/${id}/brief`, edited).expect(200);
    expect(put.body.brief.goal).toBe('Book a table');
    await send(a, 'put', `/apps/${id}/brief`, { ...edited, pages: [] }).expect(422);

    answer = 'On it.\n<<<FILE index.html>>>\n<p>hi</p>\n<<<END>>>\n';
    await build(a, id, 'a website for my bakery').expect(200);
    const prompt = String(seen.at(-1)!.messages[0]!.content);
    expect(prompt).toContain('Approved plan');
    expect(prompt).toContain('Book a table');
    expect(seen.at(-1)!.model).toBe('builder');
    await send(b, 'post', `/apps/${id}/plan`, { request: 'hack' }).expect(404);
    await send(b, 'put', `/apps/${id}/brief`, planAnswer).expect(404);
  });
  it('puts an app online at a unique address, keeps it, updates it, and takes it offline', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Sunrise Bakery' }).expect(200)).body.id as string;
    await send(a, 'post', `/apps/${id}/publish`).expect(409); // nothing built yet
    answer =
      'A page.\n<<<FILE index.html>>>\n<head><link rel=stylesheet href=style.css></head><a href="#top">top</a><a href="about.html">about</a>\n<<<END>>>\n' +
      '<<<FILE about.html>>>\n<p>About us</p>\n<<<END>>>\n<<<FILE style.css>>>\nbody{color:red}\n<<<END>>>\n';
    await build(a, id, 'a bakery').expect(200);

    const preview = (await get(a, `/apps/${id}/address`).expect(200)).body as {
      handle: string;
      slug: string;
      fixed: boolean;
    };
    expect(preview).toMatchObject({ slug: 'sunrise-bakery', fixed: false });
    await get(b, `/apps/${id}/address`).expect(404);
    const first = await send(a, 'post', `/apps/${id}/publish`).expect(200);
    const live = first.body.live as {
      path: string;
      handle: string;
      slug: string;
      online: boolean;
      version: number;
      behind: boolean;
    };
    expect(live.slug).toBe('sunrise-bakery');
    expect(live.path).toBe(`/${live.handle}/sunrise-bakery`);
    expect(live).toMatchObject({ online: true, version: 1, behind: false });
    expect(live.handle).toBe(preview.handle); // what we showed is what they got
    expect((await get(a, `/apps/${id}/address`).expect(200)).body).toMatchObject({
      slug: live.slug,
      fixed: true,
    });

    // visitors need no sign-in
    const home = await api().get(`/api/sites${live.path}`).expect(200);
    expect(home.headers['content-type']).toContain('text/html');
    expect(home.headers['content-security-policy']).toMatch(/^sandbox /);
    expect(home.headers['content-security-policy']).not.toContain('allow-same-origin');
    expect(home.text).toContain(`<base href="/${live.handle}/sunrise-bakery/"`);
    const css = await api().get(`/api/sites${live.path}/style.css`).expect(200);
    expect(css.headers['content-type']).toContain('text/css');
    expect(css.text).toContain('color:red');
    expect((await api().get(`/api/sites${live.path}/about`).expect(200)).text).toContain('About us');
    expect((await api().get(`/api/sites${live.path.toUpperCase()}`).expect(200)).text).toContain('base href');
    const missing = await api().get(`/api/sites${live.path}/nope.html`).expect(404);
    expect(missing.text).toContain('Page not found');
    await api().get(`/api/sites/${live.handle}/other-site`).expect(404);

    // edits are not live until updated
    await send(a, 'put', `/apps/${id}/files`, { path: 'about.html', content: '<p>New about</p>' }).expect(
      200,
    );
    expect((await get(a, `/apps/${id}`).expect(200)).body.live).toMatchObject({ behind: true, version: 1 });
    expect((await api().get(`/api/sites${live.path}/about.html`).expect(200)).text).toContain('About us');
    const again = await send(a, 'post', `/apps/${id}/publish`).expect(200);
    expect(again.body.live).toMatchObject({ path: live.path, version: 2, behind: false });
    expect((await api().get(`/api/sites${live.path}/about.html`).expect(200)).text).toContain('New about');
    const listed = (await get(a, '/apps').expect(200)).body.find((x: { id: string }) => x.id === id);
    expect(listed.live.path).toBe(live.path);

    // someone else can't touch it, and gets their own handle and address
    await send(b, 'post', `/apps/${id}/publish`).expect(404);
    await send(b, 'delete', `/apps/${id}/publish`).expect(404);

    // offline: the address is kept
    const off = await send(a, 'delete', `/apps/${id}/publish`).expect(200);
    expect(off.body.live).toMatchObject({ path: live.path, online: false });
    const gone = await api().get(`/api/sites${live.path}`).expect(404);
    expect(gone.text).toContain('isn’t online');
    const back = await send(a, 'post', `/apps/${id}/publish`).expect(200);
    expect(back.body.live).toMatchObject({ path: live.path, online: true });
    await api().get(`/api/sites${live.path}`).expect(200);

    // deleting the app frees the address
    await send(a, 'delete', `/apps/${id}`).expect(204);
    await api().get(`/api/sites${live.path}`).expect(404);
  });

  it('gives every app its own address, lets you choose one, and rejects bad or taken ones', async () => {
    const make = async (name: string) => {
      const id = (await send(b, 'post', '/apps', { name }).expect(200)).body.id as string;
      answer = 'x\n<<<FILE index.html>>>\n<p>hi</p>\n<<<END>>>\n';
      await build(b, id, 'x').expect(200);
      return id;
    };
    const one = await make('My Shop');
    const two = await make('My Shop');
    const p1 = (await send(b, 'post', `/apps/${one}/publish`).expect(200)).body.live.path as string;
    const p2 = (await send(b, 'post', `/apps/${two}/publish`).expect(200)).body.live.path as string;
    expect(p1.endsWith('/my-shop')).toBe(true);
    expect(p2.endsWith('/my-shop-2')).toBe(true);
    expect(p1.split('/')[1]).toBe(p2.split('/')[1]);

    const three = await make('Third');
    await send(b, 'post', `/apps/${three}/publish`, { slug: 'My Shop!' }).expect(400);
    await send(b, 'post', `/apps/${three}/publish`, { slug: 'my-shop' }).expect(409);
    const ok = await send(b, 'post', `/apps/${three}/publish`, { slug: 'Cakes-4-U' }).expect(200);
    expect(ok.body.live.slug).toBe('cakes-4-u');

    // a different person can use the same project name under their own handle
    const x = (await send(a, 'post', '/apps', { name: 'My Shop' }).expect(200)).body.id as string;
    answer = 'x\n<<<FILE index.html>>>\n<p>mine</p>\n<<<END>>>\n';
    await build(a, x, 'x').expect(200);
    const px = (await send(a, 'post', `/apps/${x}/publish`).expect(200)).body.live.path as string;
    expect(px.endsWith('/my-shop')).toBe(true);
    expect(px).not.toBe(p1);
  });

  it('shows a phone app in a phone-sized frame at its address, and the app itself with ?app=1', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Habits', kind: 'mobile' }).expect(200)).body
      .id as string;
    answer = 'An app.\n<<<FILE index.html>>>\n<head></head><h1>Today</h1>\n<<<END>>>\n';
    await build(a, id, 'a habit tracker').expect(200);
    const live = (await send(a, 'post', `/apps/${id}/publish`).expect(200)).body.live as {
      handle: string;
      slug: string;
    };
    const frame = await api().get(`/api/sites/${live.handle}/${live.slug}`).expect(200);
    expect(frame.text).toContain(`<iframe src="/${live.handle}/${live.slug}?app=1"`);
    expect(frame.text).not.toContain('<h1>Today</h1>');
    const app = await api().get(`/api/sites/${live.handle}/${live.slug}?app=1`).expect(200);
    expect(app.text).toContain('<h1>Today</h1>');
    expect((await api().get(`/api/sites/${live.handle}/${live.slug}/index.html`).expect(200)).text).toContain(
      '<h1>Today</h1>',
    );
  });

  it('takes pictures the person uploads, shows them to the builder, and serves them online and in the zip', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Crumb' }).expect(200)).body.id as string;
    // A real (tiny) PNG; its bytes say what it is, whatever its name.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const up = await send(a, 'post', `/apps/${id}/assets`, {
      name: 'Shop Front.JPG',
      data: png.toString('base64'),
      width: 1600,
      height: 900,
    }).expect(200);
    expect(up.body).toMatchObject({ name: 'Shop Front.JPG', type: 'image/png', width: 1600, height: 900 });
    const path = up.body.path as string;
    expect(path).toMatch(/^images\/shop-front-[a-f0-9]{4}\.png$/);
    // Not a picture, or someone else's app: refused.
    await send(a, 'post', `/apps/${id}/assets`, {
      name: 'x.png',
      data: Buffer.from('<script>alert(1)</script>').toString('base64'),
    }).expect(422);
    await send(b, 'post', `/apps/${id}/assets`, { name: 'x.png', data: png.toString('base64') }).expect(404);
    const pic = await get(a, `/apps/${id}/assets/${path.slice('images/'.length)}`).expect(200);
    expect(pic.headers['content-type']).toBe('image/png');
    await get(b, `/apps/${id}/assets/${path.slice('images/'.length)}`).expect(404);

    answer = `Built.\n<<<FILE index.html>>>\n<head></head><h1>Crumb</h1><img src="${path}" alt="The shop">\n<<<END>>>\n<<<FILE ${path}>>>\nnot a picture\n<<<END>>>\n`;
    const text = (await build(a, id, 'a bakery site')).body as string;
    // The builder saw the picture (a first build is shown all of them) and its path in the prompt…
    const req = seen.at(-1)!.messages[0]!.content as Array<{
      type: string;
      text?: string;
      mediaType?: string;
    }>;
    expect(req.map((p) => p.type)).toEqual(['text', 'image']);
    expect(req[0]!.text).toContain(`- ${path}: "Shop Front.JPG", 1600×900`);
    expect(req[1]!.mediaType).toBe('image/png');
    // …and couldn't write over it.
    expect(text).toContain('event: file-skipped');
    const one = (await get(a, `/apps/${id}`).expect(200)).body;
    expect(one.files.map((f: { path: string }) => f.path)).toEqual(['index.html']);
    expect(one.assets).toEqual([expect.objectContaining({ path, name: 'Shop Front.JPG' })]);

    // A change with the picture attached: shown again, and kept on the step.
    answer =
      'Using it.\n<<<EDIT index.html>>>\n<<<FIND>>>\n<h1>Crumb</h1>\n<<<REPLACE>>>\n<h1>Crumb &amp; Co</h1>\n<<<END>>>\n';
    await api()
      .post(`/api/apps/${id}/build`)
      .set(origin)
      .set('cookie', a)
      .send({ request: 'use my photo in the hero', images: [path] })
      .expect(200);
    const again = seen.at(-1)!.messages[0]!.content as Array<{ type: string; text?: string }>;
    expect(again.map((p) => p.type)).toEqual(['text', 'image']);
    expect(again[0]!.text).toContain(`Attached to this request (shown below): ${path}`);
    const two = (await get(a, `/apps/${id}`).expect(200)).body;
    expect(two.steps.at(-1)).toMatchObject({ request: 'use my photo in the hero', images: [path] });
    // A change without pictures doesn't send them again.
    answer =
      'Done.\n<<<EDIT index.html>>>\n<<<FIND>>>\n<h1>Crumb &amp; Co</h1>\n<<<REPLACE>>>\n<h1>Crumb and Co</h1>\n<<<END>>>\n';
    await build(a, id, 'say and').expect(200);
    expect(typeof seen.at(-1)!.messages[0]!.content).toBe('string');

    // Online and in the zip.
    const live = (await send(a, 'post', `/apps/${id}/publish`).expect(200)).body.live as {
      handle: string;
      slug: string;
    };
    const served = await api()
      .get(`/api/sites/${live.handle}/${live.slug}/${path}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect((served.body as Buffer).equals(png)).toBe(true);
    const zip = await get(a, `/apps/${id}/zip`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const names = Object.keys(unzipSync(new Uint8Array(zip.body as Buffer)));
    expect(names).toContainEqual(expect.stringMatching(new RegExp(`/${path.replace(/[.]/g, '\\.')}$`)));
  });

  it('refuses to put an app online when it has no page', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Only code' }).expect(200)).body.id as string;
    answer = 'x\n<<<FILE app.js>>>\nlet a=1\n<<<END>>>\n';
    await build(a, id, 'x').expect(200);
    const r = await send(a, 'post', `/apps/${id}/publish`).expect(409);
    expect(JSON.stringify(r.body)).toContain('.html');
  });

  it('takes the new name when a change renames the site, and not on the first build', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Tech Niche' }).expect(200)).body.id as string;
    answer = 'x\n<<<FILE index.html>>>\n<title>Fresh Tech - blog</title><p>hi</p>\n<<<END>>>\n';
    await build(a, id, 'a blog').expect(200);
    expect((await get(a, `/apps/${id}`).expect(200)).body.name).toBe('Tech Niche'); // first build keeps the name
    answer = 'y\n<<<FILE index.html>>>\n<title>Kash Tech</title><p>hi</p>\n<<<END>>>\n';
    await build(a, id, 'change the name to Kash Tech').expect(200);
    expect((await get(a, `/apps/${id}`).expect(200)).body.name).toBe('Kash Tech');
    answer = 'z\n<<<FILE app.js>>>\nlet a=1\n<<<END>>>\n';
    await build(a, id, 'add js').expect(200);
    expect((await get(a, `/apps/${id}`).expect(200)).body.name).toBe('Kash Tech');
  });

  it('pauses a first build that runs out of credits, then finishes it after paying', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Broke' }).expect(200)).body.id as string;
    queue.push(NO_CREDITS);
    const text = (await build(a, id, 'a bakery site').expect(200)).body as string;
    expect(text).toContain('event: error');
    expect(text).toContain('"code":"insufficient_credits"');
    expect(text).toContain('"credits":{"needed":30,"available":5}');
    const one = await get(a, `/apps/${id}`).expect(200);
    expect(one.body).toMatchObject({ status: 'paused', pending: { what: ['Build the whole website'] } });
    expect(one.body.files).toEqual([]);
    // The page asks what it costs before showing the "not enough" card.
    const est = await get(a, `/apps/${id}/estimate`).expect(200);
    expect(est.body.build).toBeGreaterThan(0);
    expect(est.body.finish).toBe(est.body.build);
    expect(typeof est.body.balance).toBe('number');

    answer =
      'Done.\n<<<FILE index.html>>>\n<h1>Sunrise Bakery</h1><p>Fresh bread every morning in Lahore.</p>\n<<<END>>>\n';
    const n = seen.length;
    await build(a, id, { resume: true }).expect(200);
    expect(String(seen[n]!.messages[0]!.content)).toContain('a bakery site');
    const two = await get(a, `/apps/${id}`).expect(200);
    expect(two.body).toMatchObject({ status: 'ready', pending: null, error: null });
    expect(two.body.steps.at(-1).request).toBe('Finish building');
    // Nothing left to finish now.
    await send(a, 'post', `/apps/${id}/build`, { resume: true }).expect(409);
  });

  it('keeps what was written when credits run out halfway, and carries on from that step', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Half' }).expect(200)).body.id as string;
    queue.push(
      `Building.\n<<<FILE README.md>>>\n# Half\n<<<END>>>\n<<<FILE index.html>>>\n<h1>Fre`,
      NO_CREDITS,
    );
    await build(a, id, 'build it').expect(200);
    const one = await get(a, `/apps/${id}`).expect(200);
    expect(one.body.status).toBe('paused');
    expect(one.body.pending.what).toEqual(['Write index.html', 'Check every page']);
    expect(one.body.files.map((f: { path: string }) => f.path)).toEqual(['README.md']);
    expect(one.body.error).toContain('ran out of credits');

    queue.push(
      `Again.\n<<<FILE index.html>>>\n<h1>Fresh bread daily</h1><p>Sourdough and cakes baked every morning.</p>\n<<<END>>>`,
    );
    const n = seen.length;
    await build(a, id, { resume: true }).expect(200);
    expect(String(seen[n]!.messages[0]!.content)).toContain('cut off while writing index.html');
    const two = await get(a, `/apps/${id}`).expect(200);
    expect(two.body.status).toBe('ready');
    expect(two.body.files.map((f: { path: string }) => f.path).sort()).toEqual(['README.md', 'index.html']);
  });

  it('leaves a finished site as it was when a change needs more credits than are left', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Change' }).expect(200)).body.id as string;
    answer =
      'Done.\n<<<FILE index.html>>>\n<h1>Sunrise Bakery</h1><p>Fresh bread every morning in Lahore.</p>\n<<<END>>>\n';
    await build(a, id, 'a bakery site').expect(200);
    queue.push(NO_CREDITS);
    const text = (await build(a, id, 'add a gallery page').expect(200)).body as string;
    expect(text).toContain('This change needs about 30 credits and you have 5.');
    const one = await get(a, `/apps/${id}`).expect(200);
    expect(one.body).toMatchObject({ status: 'ready', error: null, pending: null });
    expect(one.body.steps).toHaveLength(1);
  });

  it('charges builds by size: the hold follows what the pass should write', async () => {
    const id = (await send(a, 'post', '/apps', { name: 'Meter' }).expect(200)).body.id as string;
    answer =
      'Done.\n<<<FILE index.html>>>\n<h1>Sunrise Bakery</h1><p>Fresh bread every morning in Lahore.</p>\n<<<END>>>\n';
    await build(a, id, 'a bakery site').expect(200);
    const req = seen.at(-1)!;
    const sonnet = { credits: 2 } as never;
    expect(req.meter).toBeDefined();
    // A new one-page site: about 8,500 tokens expected → a hold in the teens, never the old flat 2.
    expect(req.meter!.hold(sonnet)).toBeGreaterThanOrEqual(12);
    expect(req.meter!.charge(sonnet, { inputTokens: 10_000, outputTokens: 16_000 })).toBe(27);
    expect(req.meter!.charge(sonnet, { inputTokens: 10, outputTokens: 10 })).toBe(2);
  });
});
