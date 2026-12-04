import type { INestApplication } from '@nestjs/common';
import { unzipSync, strFromU8 } from 'fflate';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GatewayService, type GatewayEvent, type GatewayRequest } from '../gateway/gateway.service.js';
import { createMemoryApp } from '../testing/memory-app.js';

/** Apps over HTTP: build file by file, history, hand edits, zip, and who can see what. */
describe('apps over HTTP', () => {
  let app: INestApplication;
  const codes: Record<string, string> = {};
  const origin = { origin: 'http://localhost:3000' };
  const api = () => request(app.getHttpServer());
  const seen: GatewayRequest[] = [];
  let answer = '';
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
  const build = (cookie: string, id: string, request: string) =>
    api()
      .post(`/api/apps/${id}/build`)
      .set(origin)
      .set('cookie', cookie)
      .send({ request })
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
      for (let i = 0; i < answer.length; i += 9) yield { type: 'text', delta: answer.slice(i, i + 9) };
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
      'A counter.\n<<<FILE index.html>>>\n<button id=b>0</button>\n<script src=app.js></script>\n<<<END>>>\n<<<FILE app.js>>>\nlet n=0;\n<<<END>>>\n';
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
    expect(seen.at(-1)!.model).toBe('best');
    await send(b, 'post', `/apps/${id}/plan`, { request: 'hack' }).expect(404);
    await send(b, 'put', `/apps/${id}/brief`, planAnswer).expect(404);
  });
});
