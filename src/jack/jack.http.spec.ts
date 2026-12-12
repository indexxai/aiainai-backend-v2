import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GatewayService } from '../gateway/gateway.service.js';
import { createMemoryApp } from '../testing/memory-app.js';
import { cleanPlan } from './jack.logic.js';

/** Jack's tools in a conversation, through the real HTTP API (in-memory storage, stand-in model). */
describe('Jack uses his tools in a conversation', () => {
  let app: INestApplication;
  let cookie = '';
  const codes: Record<string, string> = {};
  const api = () => request(app.getHttpServer());
  const origin = { origin: 'http://localhost:3000' };

  const sse = (path: string, body: object) =>
    api()
      .post(`/api${path}`)
      .set('cookie', cookie)
      .set(origin)
      .send(body)
      .buffer(true)
      .parse((res, cb) => {
        let d = '';
        res.on('data', (c: Buffer) => (d += c.toString()));
        res.on('end', () => cb(null, d));
      })
      .then((r) =>
        String(r.body)
          .split('\n\n')
          .filter((b) => b.startsWith('event:'))
          .map((b) => {
            const [e, data] = b.split('\n');
            return { event: e!.slice(7), data: JSON.parse(data!.slice(6)) };
          }),
      );

  beforeAll(async () => {
    app = await createMemoryApp({
      credits: 200,
      demoDelayMs: 0,
      demoImageDelayMs: 50,
      onCode: (e, c) => (codes[e] = c),
    });
    await app.init();
    const email = 'jack@example.com';
    const password = 'correct-horse-9';
    await api()
      .post('/api/auth/sign-up/email')
      .set(origin)
      .send({ name: 'Indexx', email, password })
      .expect(200);
    await new Promise((r) => setTimeout(r, 20));
    await api()
      .post('/api/auth/email-otp/verify-email')
      .set(origin)
      .send({ email, otp: codes[email] })
      .expect(200);
    const signIn = await api()
      .post('/api/auth/sign-in/email')
      .set(origin)
      .send({ email, password })
      .expect(200);
    cookie = (signIn.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
  });

  afterAll(async () => app?.close());

  it('starts a document and images, says so, and the plan follows them to done', async () => {
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    const events = await sse(`/chats/${chat.body.id}/messages`, {
      text: 'Write a trip checklist document for Dubai and make 2 poster images of the skyline',
    });
    const names = events.map((e) => e.event);
    expect(names.slice(0, 2)).toEqual(['ready', 'plan']);
    expect(names.at(-1)).toBe('done');
    const plan = events.find((e) => e.event === 'plan')!.data.steps;
    expect(plan.map((s: { tool: string }) => s.tool)).toEqual(['doc', 'image']);
    expect(plan[0]).toMatchObject({ status: 'running', detail: 'Writing in AI Docs' });
    expect(plan[0].href).toMatch(/^\/docs\/[a-f0-9]{24}$/);
    expect(plan[1]).toMatchObject({ status: 'running', href: expect.stringMatching(/^\/image\//) });

    const done = events.at(-1)!.data.message;
    expect(done.content.length).toBeGreaterThan(0);
    expect(done.plan).toHaveLength(2);

    // The document and images keep going after the answer; the conversation shows them finished.
    let steps: { tool: string; status: string; detail: string }[] = [];
    for (let i = 0; i < 60; i++) {
      const detail = await api().get(`/api/chats/${chat.body.id}`).set('cookie', cookie).expect(200);
      steps = detail.body.messages.at(-1).plan;
      if (steps.every((s) => s.status === 'done')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(steps).toEqual([
      expect.objectContaining({ tool: 'doc', status: 'done', detail: 'Ready to edit in AI Docs' }),
      expect.objectContaining({ tool: 'image', status: 'done', detail: '2 pictures ready' }),
    ]);

    // They are in AI Docs and AI Image like anything else, marked as made by Jack.
    const docs = (await app.get(getModelToken('DocumentRecord')).find({}).lean()) as { madeBy?: string }[];
    expect(docs.map((d) => d.madeBy)).toEqual(['jack']);
    const imgs = (await app.get(getModelToken('ImageGeneration')).find({}).lean()) as { madeBy?: string }[];
    expect(imgs.map((d) => d.madeBy)).toEqual(['jack']);
  });

  /** Wait for the latest answer's image step to finish, and return it. */
  const pictures = async (chatId: string) => {
    for (let i = 0; i < 80; i++) {
      const d = await api().get(`/api/chats/${chatId}`).set('cookie', cookie).expect(200);
      const step = d.body.messages.at(-1).plan.find((s: { tool: string }) => s.tool === 'image');
      if (step && step.status !== 'running') return { step, messages: d.body.messages };
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('the pictures never finished');
  };
  type Pic = { index: number; status: string; url: string | null; thumbUrl: string | null };
  const gens = () =>
    app.get(getModelToken('ImageGeneration')).find({}).sort({ createdAt: 1, _id: 1 }).lean() as Promise<
      { _id: unknown; kind: string; prompt: string; source?: { id: unknown; index: number } }[]
    >;

  it('shows the pictures right in the chat, ready to open, copy and download', async () => {
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    const events = await sse(`/chats/${chat.body.id}/messages`, {
      text: 'Make 2 pictures of a cat on a sofa',
    });
    const first = events.find((e) => e.event === 'plan')!.data.steps[0];
    // While they are coming: a place for each, in the right shape, nothing to open yet.
    expect(first).toMatchObject({
      tool: 'image',
      status: 'running',
      ratio: '1:1',
      imageId: expect.any(String),
    });
    expect(first.images).toHaveLength(2);
    expect(first.detail).toBe('Making 2 pictures…');
    // The answer tells the person where they appear.
    expect(events.at(-1)!.data.message.status).toBe('complete');

    const { step } = await pictures(chat.body.id);
    expect(step).toMatchObject({
      status: 'done',
      detail: '2 pictures ready',
      href: `/image/${step.imageId}`,
    });
    expect(step.images.map((i: Pic) => i.status)).toEqual(['done', 'done']);
    for (const img of step.images as Pic[]) {
      expect(img.url).toBe(`/api/images/${step.imageId}/files/${img.index}`);
      const full = await api().get(img.url!).set('cookie', cookie).expect(200);
      expect(full.headers['content-type']).toBe('image/png');
      await api().get(img.thumbUrl!).set('cookie', cookie).expect(200);
      const dl = await api().get(`${img.url}?download=1`).set('cookie', cookie).expect(200);
      expect(dl.headers['content-disposition']).toMatch(/^attachment; filename=".+-\d\.png"$/);
    }
    // Someone else can't open them.
    await api().get(step.images[0].url).expect(401);
  });

  /** The account's plan (GPT Image, which takes a picture to change, is on paid plans). */
  const setPlan = (plan: string) => app.get(getModelToken('Workspace')).updateMany({}, { $set: { plan } });

  it('changes the picture picked with its Change button, keeping the first one', async () => {
    await setPlan('plus');
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make 2 pictures of a lighthouse at dusk' });
    const { step: made } = await pictures(chat.body.id);
    const events = await sse(`/chats/${chat.body.id}/messages`, {
      text: 'Make the sky purple and add a few stars',
      changeImage: { id: made.imageId, index: 1 },
    });
    expect(events.map((e) => e.event)).not.toContain('error');
    const ready = events.find((e) => e.event === 'ready')!.data;
    // The person's message shows which picture it is about.
    expect(ready.userMessage.changeOf).toEqual({
      imageId: made.imageId,
      index: 1,
      thumbUrl: `/api/images/${made.imageId}/files/1?variant=thumb`,
    });
    const plan = events.find((e) => e.event === 'plan')!.data.steps;
    // Only the change: no other tools, one picture.
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ tool: 'image', status: 'running', detail: 'Changing the picture…' });
    expect(plan[0].images).toHaveLength(1);

    const { step, messages } = await pictures(chat.body.id);
    expect(step).toMatchObject({ status: 'done', detail: 'Changed · the earlier picture is kept' });
    expect(step.imageId).not.toBe(made.imageId);
    // The picture went to the model with the request.
    const all = await gens();
    const changed = all.find((g) => String(g._id) === step.imageId)!;
    expect(changed).toMatchObject({ kind: 'edit', prompt: 'Make the sky purple and add a few stars' });
    expect(changed.source).toMatchObject({ index: 1 });
    expect(String(changed.source!.id)).toBe(made.imageId);
    // The first pictures are still there in the chat.
    expect(messages[1].plan[0].images.map((i: Pic) => i.status)).toEqual(['done', 'done']);
    await setPlan('free');
  });

  it('changes the latest picture when asked in words ("make it …")', async () => {
    await setPlan('plus');
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make a picture of a red bicycle' });
    const { step: made } = await pictures(chat.body.id);
    const events = await sse(`/chats/${chat.body.id}/messages`, { text: 'Make it blue instead' });
    const plan = events.find((e) => e.event === 'plan')!.data.steps;
    expect(plan[0]).toMatchObject({ tool: 'image', detail: 'Changing the picture…' });
    const { step } = await pictures(chat.body.id);
    const changed = (await gens()).find((g) => String(g._id) === step.imageId)!;
    expect(changed.kind).toBe('edit');
    expect(String(changed.source!.id)).toBe(made.imageId);
    await setPlan('free');
  });

  it('on a plan without a model that takes pictures, makes a new one from the first one’s words and the change', async () => {
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make a picture of a green tractor' });
    const { step: made } = await pictures(chat.body.id);
    await sse(`/chats/${chat.body.id}/messages`, {
      text: 'Add a farmer next to it',
      changeImage: { id: made.imageId, index: 0 },
    });
    const { step } = await pictures(chat.body.id);
    expect(step.status).toBe('done');
    const changed = (await gens()).find((g) => String(g._id) === step.imageId)!;
    expect(changed).toMatchObject({
      kind: 'generate',
      prompt: 'Make a picture of a green tractor\nChange: Add a farmer next to it',
    });
  });

  it('makes a new picture when asked to change one but the chat has none', async () => {
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    const events = await sse(`/chats/${chat.body.id}/messages`, { text: 'Make it look like a watercolour' });
    const plan = events.find((e) => e.event === 'plan')!.data.steps;
    expect(plan[0]).toMatchObject({ tool: 'image', status: 'running' });
    expect(plan[0].detail).toBe('Making 1 picture…');
    const { step } = await pictures(chat.body.id);
    expect(step.status).toBe('done');
    expect((await gens()).find((g) => String(g._id) === step.imageId)!.kind).toBe('generate');
  });

  it('refuses to change a picture that isn’t there, or without saying what to change', async () => {
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make a picture of a mountain lake' });
    const { step: made } = await pictures(chat.body.id);
    const send = (body: object) =>
      api().post(`/api/chats/${chat.body.id}/messages`).set('cookie', cookie).set(origin).send(body);
    // No words: nothing to do.
    const empty = await send({ text: '  ', changeImage: { id: made.imageId, index: 0 } }).expect(422);
    expect(empty.body.error.message).toBe('Say what to change in the picture.');
    // A picture that was never made, one past the end, and one deleted in AI Image.
    for (const pic of [
      { id: 'a'.repeat(24), index: 0 },
      { id: made.imageId, index: 3 },
    ]) {
      const r = await send({ text: 'Make it snowy', changeImage: pic }).expect(404);
      expect(r.body.error.message).toBe('That picture isn’t there any more. Ask for a new one instead.');
    }
    await api().delete(`/api/images/${made.imageId}`).set('cookie', cookie).set(origin).expect(204);
    await send({ text: 'Make it snowy', changeImage: { id: made.imageId, index: 0 } }).expect(404);
    // Not an id at all.
    await send({ text: 'Make it snowy', changeImage: { id: 'x', index: 0 } }).expect(422);
    // The chat still shows the deleted picture's card, plainly.
    const d = await api().get(`/api/chats/${chat.body.id}`).set('cookie', cookie).expect(200);
    expect(d.body.messages[1].plan[0]).toMatchObject({
      status: 'failed',
      detail: 'These pictures were deleted',
      href: null,
    });
    // Nothing was saved for the refused messages.
    expect(d.body.messages).toHaveLength(2);
  });

  /** Attach pictures (told apart by their width: 300, 301, …) and files to a chat message. */
  const upload = async (name: string, bytes: Buffer, type: string) =>
    (
      await api()
        .post(`/api/files?name=${encodeURIComponent(name)}`)
        .set('cookie', cookie)
        .set(origin)
        .set('content-type', type)
        .send(bytes)
        .expect(200)
    ).body.id as string;
  const photo = (i: number, format: 'png' | 'jpeg' | 'gif' = 'png') =>
    sharp({
      create: {
        width: 300 + i,
        height: 200,
        channels: 3,
        background: ['#c33', '#3c3', '#33c', '#cc3', '#3cc'][i]!,
      },
    })
      .toFormat(format)
      .toBuffer();
  const sentToModel = () => vi.spyOn(app.get(GatewayService), 'imageBatch');
  const widths = (imgs: { bytes: Buffer }[] = []) =>
    Promise.all(imgs.map(async (im) => (await sharp(im.bytes).metadata()).width));

  it('uses 1, 2, 3 or 4 pictures attached in the chat to make the new one, in order', async () => {
    await setPlan('plus');
    const sent = sentToModel();
    for (let n = 1; n <= 4; n++) {
      sent.mockClear();
      const ids = [];
      for (let i = 0; i < n; i++) ids.push(await upload(`photo-${i + 1}.png`, await photo(i), 'image/png'));
      const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
      const events = await sse(`/chats/${chat.body.id}/messages`, {
        text: 'Make a poster picture with these on a beach at sunset',
        fileIds: ids,
      });
      const plan = events.find((e) => e.event === 'plan')!.data.steps;
      expect(plan[0].detail).toBe(`Making 1 picture… · using your ${n === 1 ? 'picture' : `${n} pictures`}`);
      const { step } = await pictures(chat.body.id);
      expect(step).toMatchObject({
        status: 'done',
        detail: `1 picture ready · using your ${n === 1 ? 'picture' : `${n} pictures`}`,
      });
      // Every picture reaches the image model, in the order attached, with the words.
      const req = sent.mock.calls[0]![0];
      expect(await widths(req.images)).toEqual([300, 301, 302, 303].slice(0, n));
      expect(req.prompt).toContain(
        n === 1
          ? 'A picture from the person is attached.'
          : `${n} pictures from the person are attached, in this order`,
      );
      expect(req.prompt).toContain('Make a poster picture with these on a beach at sunset');
      // AI Image lists them as the references used.
      const g = await api().get(`/api/images/${step.imageId}`).set('cookie', cookie).expect(200);
      expect(g.body.references.map((r: { name: string }) => r.name)).toEqual(
        Array.from({ length: n }, (_, i) => `photo-${i + 1}.png`),
      );
    }
    sent.mockRestore();
    await setPlan('free');
  });

  it('uses the first 4 of 5 pictures, reads JPG and GIF, and ignores attached documents', async () => {
    await setPlan('plus');
    const sent = sentToModel();
    const ids = [
      await upload('notes.txt', Buffer.from('Brand colours: teal and white'), 'text/plain'),
      await upload('a.jpg', await photo(0, 'jpeg'), 'image/jpeg'),
      await upload('b.gif', await photo(1, 'gif'), 'image/gif'),
      await upload('c.png', await photo(2), 'image/png'),
      await upload('d.png', await photo(3), 'image/png'),
    ];
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make a picture combining these', fileIds: ids });
    let { step } = await pictures(chat.body.id);
    expect(step.detail).toBe('1 picture ready · using your 4 pictures');
    expect(await widths(sent.mock.calls[0]![0].images)).toEqual([300, 301, 302, 303]);

    // Five pictures: the first four are used, and it says so.
    sent.mockClear();
    const five = [];
    for (let i = 0; i < 5; i++) five.push(await upload(`p${i}.png`, await photo(i), 'image/png'));
    const chat2 = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat2.body.id}/messages`, {
      text: 'Make a picture from all of these',
      fileIds: five,
    });
    ({ step } = await pictures(chat2.body.id));
    expect(step.detail).toBe('1 picture ready · using the first 4 of your 5 pictures');
    expect(await widths(sent.mock.calls[0]![0].images)).toEqual([300, 301, 302, 303]);
    sent.mockRestore();
    await setPlan('free');
  });

  it('Change with pictures attached sends the picture and the added ones', async () => {
    await setPlan('plus');
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make a picture of an empty shop window' });
    const { step: made } = await pictures(chat.body.id);
    const sent = sentToModel();
    const logo = await upload('logo.png', await photo(2), 'image/png');
    const events = await sse(`/chats/${chat.body.id}/messages`, {
      text: 'Put my logo on the glass',
      changeImage: { id: made.imageId, index: 0 },
      fileIds: [logo],
    });
    expect(events.find((e) => e.event === 'plan')!.data.steps[0].detail).toBe(
      'Changing the picture… · using your picture',
    );
    await pictures(chat.body.id);
    const req = sent.mock.calls[0]![0];
    expect(await widths(req.images)).toEqual([1024, 302]);
    expect(req.prompt).toMatch(/^Change the first attached image as asked: Put my logo on the glass\./);
    expect(req.prompt).toContain('The other image is a picture the person added');
    sent.mockRestore();
    await setPlan('free');
  });

  it('on a plan without a model that takes pictures, describes the attached pictures in the words', async () => {
    const sent = sentToModel();
    const ids = [
      await upload('x.png', await photo(0), 'image/png'),
      await upload('y.png', await photo(1), 'image/png'),
    ];
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    await sse(`/chats/${chat.body.id}/messages`, { text: 'Make a picture like these', fileIds: ids });
    const { step } = await pictures(chat.body.id);
    expect(step).toMatchObject({
      status: 'done',
      detail: '1 picture ready · from a description of your pictures',
    });
    const req = sent.mock.calls[0]![0];
    expect(req.images ?? []).toHaveLength(0);
    expect(req.prompt).toContain("The person's pictures, described:");
    expect(req.prompt).toMatch(/Picture 1: Sample description/);
    expect(req.prompt).toMatch(/Picture 2: Sample description/);
    sent.mockRestore();
  });

  it('answers about an attached picture without making one when no picture is asked for', async () => {
    const id = await upload('receipt.png', await photo(0), 'image/png');
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    const events = await sse(`/chats/${chat.body.id}/messages`, {
      text: 'What does this say?',
      fileIds: [id],
    });
    expect(events.map((e) => e.event)).not.toContain('plan');
  });

  it('answers plainly when no tool is needed', async () => {
    const chat = await api().post('/api/chats').set('cookie', cookie).set(origin).send({}).expect(200);
    const events = await sse(`/chats/${chat.body.id}/messages`, { text: 'What is the capital of France?' });
    expect(events.map((e) => e.event)).not.toContain('plan');
    expect(events.at(-1)!.data.message.plan).toEqual([]);
  });

  it('keeps tools that aren’t connected out of the plan, and each tool at most once', () => {
    const step = (tool: 'doc' | 'image' | 'email') => ({
      tool,
      title: 'x',
      brief: 'y',
      docType: 'other' as const,
      count: 1,
      to: '',
      when: '',
      fromImage: false,
    });
    const none = { calendar: false, email: false, browser: false, drive: false, slack: false };
    expect(cleanPlan({ jackSteps: [step('email'), step('doc'), step('doc')] }, none)).toEqual([step('doc')]);
    expect(cleanPlan({ jackSteps: [step('email')] }, { ...none, email: true })).toEqual([step('email')]);
  });
});
