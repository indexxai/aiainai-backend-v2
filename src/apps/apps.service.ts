import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AppError } from '../common/api-error.js';
import { liveRuns, runKey } from '../common/live-runs.js';
import { scoped } from '../database/scoped.js';
import { AppBuild, type AppBuildProgress, type AppKind } from '../database/schemas/app-build.schema.js';
import type { Plan } from '../database/schemas/workspace.schema.js';
import type { AppEstimateDto } from './apps.dto.js';
import { estimates, expectedBuildOut, expectedChangeOut, passCredits, tokensOf } from './apps.pricing.js';
import { BUILDER } from '../models/models.logic.js';
import { GatewayService } from '../gateway/gateway.service.js';
import type { SseEvent } from '../chats/sse.js';
import type {
  AddressDto,
  AppBuildStateDto,
  AppDto,
  AppProgressDto,
  AppSummaryDto,
  LiveDto,
  PlanResultDto,
} from './apps.dto.js';
import { UserProfile } from '../database/schemas/user-profile.schema.js';
import {
  firstFree,
  handleBase,
  sameFiles,
  slugBase,
  validSlug,
  RESERVED,
  resolveFile,
  entryOf,
  injectBase,
  phoneFramePage,
  contentType,
} from './apps.publish.js';
import { PLAN_SYSTEM, fromPlanOutput, planOutputSchema, planPrompt, type Brief } from './apps.brief.js';
import {
  systemFor,
  BuildParser,
  MAX_APPS,
  buildPrompt,
  cleanPath,
  applyEdits,
  autoFix,
  looksPartial,
  navPages,
  planFidelity,
  qualityIssues,
  upsertFile,
  titleOf,
  zipApp,
  type AppFile,
} from './apps.logic.js';

export interface AppActor {
  userId: string;
  workspaceId: Types.ObjectId;
  plan: Plan;
}

type Lean = AppBuild & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

const isDuplicate = (err: unknown) => (err as { code?: number } | null)?.code === 11000;
const notFound = () => new AppError('not_found', 'We can’t find that app.', HttpStatus.NOT_FOUND);
/** A build that hasn't moved for this long is treated as dead (server restarted mid-build). */
const STALE_MS = 5 * 60_000;

@Injectable()
export class AppsService {
  private readonly logger = new Logger(AppsService.name);

  constructor(
    @InjectModel(AppBuild.name) private readonly apps: Model<AppBuild>,
    @InjectModel(UserProfile.name) private readonly profiles: Model<UserProfile>,
    private readonly gateway: GatewayService,
  ) {}

  private liveOf(a: Lean): LiveDto | null {
    if (!a.publishedOwner || !a.publishedSlug) return null;
    return {
      path: `/${a.publishedOwner}/${a.publishedSlug}`,
      handle: a.publishedOwner,
      slug: a.publishedSlug,
      online: !!a.live,
      version: a.live?.version ?? 0,
      publishedAt: a.live?.at ? new Date(a.live.at).toISOString() : null,
      behind: !!a.live && !sameFiles(a.files, a.live.files),
    };
  }

  private summary(a: Lean): AppSummaryDto {
    return {
      id: a._id.toHexString(),
      name: a.name,
      kind: a.kind ?? 'website',
      status: a.status,
      fileCount: a.files.length,
      credits: a.credits,
      updatedAt: a.updatedAt.toISOString(),
      live: this.liveOf(a),
    };
  }

  private dto(a: Lean): AppDto {
    return {
      ...this.summary(a),
      files: a.files.map((f) => ({ path: f.path, content: f.content })),
      steps: a.steps.map((s) => ({
        request: s.request,
        note: s.note,
        changed: s.changed,
        removed: s.removed,
        at: s.at.toISOString(),
      })),
      error: a.error ?? null,
      brief: a.brief ?? null,
      pending: a.status === 'paused' && a.pending ? { what: a.pending.what } : null,
      progress: progressDto(a),
    };
  }

  /** A light check-in on a build (no file contents): what Jack is doing now and which files are saved. */
  async buildState(actor: AppActor, id: string): Promise<AppBuildStateDto> {
    const a = await this.find(actor, id);
    return {
      status: a.status,
      error: a.error ?? null,
      progress: progressDto(a),
      files: a.files.map((f) => ({ path: f.path, size: f.content.length })),
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  /** About what building, changing or finishing costs now, and what the account has. */
  async estimate(actor: AppActor, id: string, balance: number): Promise<AppEstimateDto> {
    const a = await this.find(actor, id);
    const model = (await this.gateway.modelFor(BUILDER, actor.plan)) ?? { credits: 2 };
    const e = estimates(model, { kind: a.kind ?? 'website', brief: a.brief, files: a.files });
    const finish =
      a.status === 'paused' && a.pending
        ? a.files.length
          ? passCredits(model, {
              outputTokens: (a.pending.what[0] ?? '').startsWith('Write ')
                ? 10_000
                : expectedChangeOut(a.files),
              inputTokens: 6_000 + tokensOf(a.files.reduce((s, f) => s + f.content.length, 0)),
            })
          : e.build
        : null;
    return { balance, build: e.build, change: e.change, finish };
  }

  private async find(actor: AppActor, id: string): Promise<Lean> {
    if (!Types.ObjectId.isValid(id)) throw notFound();
    const a = await this.apps
      .findOne(scoped<AppBuild>(actor.workspaceId, { _id: new Types.ObjectId(id) }))
      .lean<Lean>();
    if (!a) throw notFound();
    return a;
  }

  async list(actor: AppActor): Promise<AppSummaryDto[]> {
    const rows = await this.apps
      .find(scoped<AppBuild>(actor.workspaceId), {
        name: 1,
        kind: 1,
        status: 1,
        credits: 1,
        updatedAt: 1,
        files: 1,
        publishedOwner: 1,
        publishedSlug: 1,
        live: 1,
      })
      .sort({ updatedAt: -1 })
      .limit(MAX_APPS)
      .lean<Lean[]>();
    return rows.map((a) => this.summary(a));
  }

  async create(actor: AppActor, name: string, kind: AppKind = 'website'): Promise<AppDto> {
    if ((await this.apps.countDocuments(scoped<AppBuild>(actor.workspaceId))) >= MAX_APPS)
      throw new AppError(
        'conflict',
        `You can have ${MAX_APPS} apps in a space. Delete one to start another.`,
        HttpStatus.CONFLICT,
      );
    const doc = await this.apps.create({
      workspaceId: actor.workspaceId,
      createdBy: actor.userId,
      name: name.trim(),
      kind,
    });
    return this.dto(doc.toObject() as unknown as Lean);
  }

  async detail(actor: AppActor, id: string): Promise<AppDto> {
    return this.dto(await this.find(actor, id));
  }

  async remove(actor: AppActor, id: string): Promise<void> {
    const a = await this.find(actor, id);
    liveRuns.stop(runKey.app(id));
    await this.apps.updateOne(
      { _id: a._id },
      { $set: { deletedAt: new Date(), live: null }, $unset: { publishedOwner: '', publishedSlug: '' } },
    );
  }

  /** The person's handle: made from their name on the first publish, then kept. */
  private async handleFor(user: { id: string; name: string; email: string }): Promise<string> {
    const profile = await this.profiles.findOne({ userId: user.id }).lean<{ handle?: string }>();
    if (profile?.handle) return profile.handle;
    const taken = async (h: string) =>
      RESERVED.has(h) || !!(await this.profiles.findOne({ handle: h }, { _id: 1 }).lean());
    for (let attempt = 0; attempt < 5; attempt++) {
      const handle = await firstFree(handleBase(user.name, user.email), taken);
      try {
        await this.profiles.updateOne({ userId: user.id }, { $set: { handle } });
        const saved = await this.profiles.findOne({ userId: user.id }).lean<{ handle?: string }>();
        if (saved?.handle) return saved.handle;
      } catch (err) {
        if (!isDuplicate(err)) throw err;
      }
    }
    throw new AppError('conflict', 'We couldn’t pick an address for you. Try again.', HttpStatus.CONFLICT);
  }

  /** The address the app would get (or already has), without claiming anything. */
  async address(
    actor: AppActor,
    user: { id: string; name: string; email: string },
    id: string,
  ): Promise<AddressDto> {
    const a = await this.find(actor, id);
    if (a.publishedOwner && a.publishedSlug)
      return { handle: a.publishedOwner, slug: a.publishedSlug, fixed: true };
    const profile = await this.profiles.findOne({ userId: user.id }).lean<{ handle?: string }>();
    const handle =
      profile?.handle ??
      (await firstFree(
        handleBase(user.name, user.email),
        async (h) => RESERVED.has(h) || !!(await this.profiles.findOne({ handle: h }, { _id: 1 }).lean()),
      ));
    const slug = await firstFree(
      slugBase(a.name),
      async (s) =>
        !!(await this.apps.findOne({ publishedOwner: handle, publishedSlug: s }, { _id: 1 }).lean()),
    );
    return { handle, slug, fixed: false };
  }

  /**
   * Puts the app online at /<handle>/<project> (or updates what is online). The first time picks the
   * address and keeps it; later calls only refresh the live copy.
   */
  async publish(
    actor: AppActor,
    user: { id: string; name: string; email: string },
    id: string,
    wantSlug?: string,
  ): Promise<AppDto> {
    const a = await this.find(actor, id);
    this.assertNotBuilding(a);
    if (!a.files.length)
      throw new AppError(
        'conflict',
        'Nothing to put online yet. Ask Jack to build something first.',
        HttpStatus.CONFLICT,
      );
    if (!resolveFile(a.files, ''))
      throw new AppError(
        'conflict',
        'A website needs a page (an .html file) to put online.',
        HttpStatus.CONFLICT,
      );
    let owner = a.publishedOwner;
    let slug = a.publishedSlug;
    if (!owner || !slug) {
      owner = await this.handleFor(user);
      if (wantSlug !== undefined && wantSlug !== '') {
        if (!validSlug(wantSlug))
          throw new AppError(
            'bad_request',
            'Use 3 to 40 lowercase letters, numbers or single hyphens for the address.',
            HttpStatus.BAD_REQUEST,
          );
        const clash = await this.apps
          .findOne({ publishedOwner: owner, publishedSlug: wantSlug }, { _id: 1 })
          .lean();
        if (RESERVED.has(wantSlug))
          throw new AppError(
            'conflict',
            'That address is kept for Jack’s own pages. Pick another.',
            HttpStatus.CONFLICT,
          );
        if (clash)
          throw new AppError('conflict', 'You already use that address. Pick another.', HttpStatus.CONFLICT);
        slug = wantSlug;
      } else {
        const o = owner;
        slug = await firstFree(
          slugBase(a.name),
          async (s) =>
            !!(await this.apps.findOne({ publishedOwner: o, publishedSlug: s }, { _id: 1 }).lean()),
        );
      }
    }
    const version = (a.live?.version ?? 0) + 1;
    try {
      await this.apps.updateOne(
        { _id: a._id },
        {
          $set: {
            publishedOwner: owner,
            publishedSlug: slug,
            live: {
              files: a.files.map((f) => ({ path: f.path, content: f.content })),
              version,
              at: new Date(),
            },
          },
        },
      );
    } catch (err) {
      if (isDuplicate(err))
        throw new AppError('conflict', 'That address was just taken. Try again.', HttpStatus.CONFLICT);
      throw err;
    }
    return this.detail(actor, id);
  }

  /** Takes the site offline. The address stays yours, so putting it online again gives the same link. */
  async unpublish(actor: AppActor, id: string): Promise<AppDto> {
    const a = await this.find(actor, id);
    await this.apps.updateOne({ _id: a._id }, { $set: { live: null } });
    return this.detail(actor, id);
  }

  /** What a visitor gets at /<handle>/<project>/<rest>: the file, how to label it, or null. */
  async site(
    handle: string,
    slug: string,
    rest: string,
    /** The visitor asked for the phone app itself, not its frame (see phoneFramePage). */
    inApp = true,
  ): Promise<{ body: string; type: string; frame?: true } | { missing: 'site' | 'file' }> {
    const a = await this.apps
      .findOne({ publishedOwner: handle, publishedSlug: slug, deletedAt: null })
      .lean<Lean>();
    if (!a?.live) return { missing: 'site' };
    const file = resolveFile(a.live.files, rest);
    if (!file) return { missing: 'file' };
    // A phone app's front door, opened on a computer: show it in a phone-sized frame.
    if (a.kind === 'mobile' && !inApp && file.path === entryOf(a.live.files))
      return { body: phoneFramePage(a.name, handle, slug), type: 'text/html; charset=utf-8', frame: true };
    const type = contentType(file.path);
    const body = type.startsWith('text/html') ? injectBase(file.content, handle, slug) : file.content;
    return { body, type };
  }

  /**
   * Before any code: Jack works out what the person needs, in plain words (who it is for, the
   * pages, the look). The plan is saved on the app and shown for approval; the build follows it.
   * A brand-new app also takes the plan's friendly name.
   */
  async plan(
    actor: AppActor,
    id: string,
    input: { request: string; model?: string },
    signal: AbortSignal,
    requestId?: string,
  ): Promise<PlanResultDto> {
    const a = await this.find(actor, id);
    this.assertNotBuilding(a);
    const result = await this.gateway.object({
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      plan: actor.plan,
      tool: 'apps',
      model: input.model ?? BUILDER,
      system: PLAN_SYSTEM,
      messages: [
        {
          role: 'user',
          content: planPrompt(a.kind === 'mobile' ? 'mobile' : 'website', input.request, a.brief),
        },
      ],
      schema: planOutputSchema,
      key: `app-plan:${id}:${new Types.ObjectId().toHexString()}`,
      ref: { kind: 'app', id },
      requestId,
      abortSignal: signal,
      maxOutputTokens: 2_500,
    });
    const brief = fromPlanOutput(result.object);
    const $set: Record<string, unknown> = { brief };
    if (!a.files.length) $set.name = brief.name.slice(0, 120);
    await this.apps.updateOne({ _id: a._id }, { $set, $inc: { credits: result.credits } });
    return { brief, name: ($set.name as string | undefined) ?? a.name, credits: result.credits };
  }

  /** The person changed the plan (a colour, a page); Jack builds from this version. */
  async saveBrief(actor: AppActor, id: string, brief: Brief): Promise<AppDto> {
    const a = await this.find(actor, id);
    this.assertNotBuilding(a);
    const $set: Record<string, unknown> = { brief };
    if (!a.files.length) $set.name = brief.name.slice(0, 120);
    await this.apps.updateOne({ _id: a._id }, { $set });
    return this.detail(actor, id);
  }

  /** The person edits a file by hand (or adds one). Not allowed while Jack is writing. */
  async saveFile(actor: AppActor, id: string, rawPath: string, content: string): Promise<AppDto> {
    const a = await this.find(actor, id);
    this.assertNotBuilding(a);
    const path = cleanPath(rawPath);
    if (!path)
      throw new AppError(
        'bad_request',
        'Use a simple file name like app.js or css/style.css.',
        HttpStatus.BAD_REQUEST,
      );
    const files: AppFile[] = a.files.map((f) => ({ ...f }));
    const problem = upsertFile(files, path, content);
    if (problem) throw new AppError('payload_too_large', problem, HttpStatus.PAYLOAD_TOO_LARGE);
    await this.apps.updateOne({ _id: a._id }, { $set: { files } });
    return this.detail(actor, id);
  }

  async removeFile(actor: AppActor, id: string, rawPath: string): Promise<AppDto> {
    const a = await this.find(actor, id);
    this.assertNotBuilding(a);
    await this.apps.updateOne({ _id: a._id }, { $pull: { files: { path: rawPath } } });
    return this.detail(actor, id);
  }

  async zip(actor: AppActor, id: string): Promise<{ name: string; data: Uint8Array }> {
    const a = await this.find(actor, id);
    if (!a.files.length)
      throw new AppError(
        'conflict',
        'This app has no files yet. Ask Jack to build something first.',
        HttpStatus.CONFLICT,
      );
    return { name: a.name, data: zipApp(a.name, a.files) };
  }

  async stop(actor: AppActor, id: string): Promise<{ stopped: boolean }> {
    const a = await this.find(actor, id);
    if (liveRuns.stop(runKey.app(id))) return { stopped: true };
    if (a.status !== 'building') return { stopped: false };
    await this.apps.updateOne({ _id: a._id, status: 'building' }, { $set: { status: 'stopped' } });
    return { stopped: true };
  }

  private assertNotBuilding(a: Lean) {
    if (a.status === 'building' && Date.now() - a.updatedAt.getTime() < STALE_MS)
      throw new AppError(
        'conflict',
        'Jack is still building this app. Wait or stop it first.',
        HttpStatus.CONFLICT,
      );
  }

  /** Claims the app for a build (one at a time). */
  async prepareBuild(actor: AppActor, id: string, opts: { resume?: boolean } = {}): Promise<Lean> {
    const a = await this.find(actor, id);
    this.assertNotBuilding(a);
    if (opts.resume && (a.status !== 'paused' || !a.pending))
      throw new AppError('conflict', 'There is nothing left to finish here.', HttpStatus.CONFLICT);
    const claimed = await this.apps
      .findOneAndUpdate(
        { _id: a._id, updatedAt: a.updatedAt },
        { $set: { status: 'building', error: null } },
        { returnDocument: 'after' },
      )
      .lean<Lean>();
    if (!claimed)
      throw new AppError(
        'conflict',
        'Jack is still building this app. Wait or stop it first.',
        HttpStatus.CONFLICT,
      );
    return claimed;
  }

  /**
   * Jack builds or changes the app. Each file is saved the moment it is complete, so a stop
   * or a crash keeps everything finished so far, and the step list says which files changed.
   */
  async *build(
    actor: AppActor,
    app: Lean,
    input: { request?: string; model?: string; resume?: boolean },
    signal: AbortSignal,
    requestId?: string,
  ): AsyncGenerator<SseEvent> {
    const id = app._id;
    // Carrying on after running out of credits: the step that was left, as it was.
    const resuming = !!input.resume && !!app.pending;
    const request = resuming ? app.pending!.request : (input.request ?? '').trim();
    const fresh = app.files.length === 0;
    /** The step about to run: what to ask again, and what's left, if credits run out before it. */
    let stage: { request: string; what: string[] } = resuming
      ? { request: app.pending!.request, what: app.pending!.what }
      : {
          request,
          what: fresh ? [app.kind === 'mobile' ? 'Build the whole app' : 'Build the whole website'] : [],
        };
    let short: { needed: number; available: number } | null = null;
    const files: AppFile[] = app.files.map((f) => ({ ...f }));
    const changed: string[] = [];
    const removed: string[] = [];
    const notes: string[] = [];
    let finished = false;
    /** Files whose edit couldn't be placed (FIND didn't match): written whole in one more go. */
    const unplaced: string[] = [];
    let charged = 0;
    let error: { code: string; message: string } | null = null;

    // What Jack is doing right now, saved every couple of seconds: the page follows a build with
    // short requests when its stream is cut (proxies such as Netlify's end long requests).
    const live: Omit<AppBuildProgress, 'at'> = {
      step: '',
      path: null,
      text: '',
      note: '',
      startedAt: new Date(),
    };
    let savedAt = 0;
    const saveProgress = async (force = false) => {
      if (!force && Date.now() - savedAt < PROGRESS_EVERY_MS) return;
      savedAt = Date.now();
      await this.apps
        .updateOne({ _id: id, status: 'building' }, { $set: { progress: { ...live, at: new Date() } } })
        .catch((err: unknown) =>
          this.logger.warn({ err, app: id.toHexString() }, 'Saving build progress failed'),
        );
    };
    const beginStep = async function* (this: AppsService, step: string): AsyncGenerator<SseEvent> {
      live.step = step;
      live.note = '';
      await saveProgress(true);
      yield { event: 'step', data: { text: step } };
    }.bind(this);

    const apply = async function* (
      this: AppsService,
      events: ReturnType<BuildParser['push']>,
    ): AsyncGenerator<SseEvent> {
      for (const e of events) {
        if (e.type === 'note') {
          notes.push(e.text);
          live.note = (live.note + e.text).slice(0, 600);
          await saveProgress();
          yield { event: 'note', data: { text: e.text } };
        } else if (e.type === 'file-start') {
          live.path = e.path;
          live.text = '';
          await saveProgress(true);
          yield { event: 'file-start', data: { path: e.path } };
        } else if (e.type === 'file-delta') {
          live.text += e.text;
          await saveProgress();
          yield { event: 'file-delta', data: { path: e.path, text: e.text } };
        } else if (e.type === 'edit-start') {
          live.path = null;
          live.text = '';
          yield { event: 'file-edit', data: { path: e.path } };
        } else if (e.type === 'edit') {
          const before = files.find((f) => f.path === e.path)?.content;
          const content = before === undefined ? null : applyEdits(before, e.edits);
          if (content === null) {
            // FIND didn't match the file: that file gets written whole in one more go.
            if (!unplaced.includes(e.path)) unplaced.push(e.path);
            this.logger.warn(
              { app: id.toHexString(), path: e.path, pairs: e.edits.length },
              'Edit did not match',
            );
            continue;
          }
          const text = content.replace(/\n$/, '') + '\n';
          upsertFile(files, e.path, text);
          if (!changed.includes(e.path)) changed.push(e.path);
          savedAt = Date.now();
          await this.apps.updateOne({ _id: id }, { $set: { files, progress: { ...live, at: new Date() } } });
          yield { event: 'file-end', data: { path: e.path, content: text } };
        } else if (e.type === 'file-end') {
          const content = e.content.replace(/\n$/, '') + '\n';
          const before = files.find((f) => f.path === e.path)?.content;
          const problem = looksPartial(before, content)
            ? 'Jack sent only part of this file, so the full previous version was kept. Ask again if that change is missing.'
            : upsertFile(files, e.path, content);
          live.path = null;
          live.text = '';
          if (problem) {
            yield { event: 'file-skipped', data: { path: e.path, reason: problem } };
          } else {
            if (!changed.includes(e.path)) changed.push(e.path);
            savedAt = Date.now();
            await this.apps.updateOne(
              { _id: id },
              { $set: { files, progress: { ...live, at: new Date() } } },
            );
            yield { event: 'file-end', data: { path: e.path, content } };
          }
        } else {
          const i = files.findIndex((f) => f.path === e.path);
          if (i >= 0) {
            files.splice(i, 1);
            removed.push(e.path);
            await this.apps.updateOne({ _id: id }, { $set: { files } });
            yield { event: 'file-removed', data: { path: e.path } };
          }
        }
      }
    }.bind(this);

    const seed = randomBytes(3).toString('hex');
    let cut: string | null = null;
    // One model pass: the request goes to the builder and its files are saved as they complete.
    const pass = async function* (
      this: AppsService,
      request: string,
      expectedOut: number,
    ): AsyncGenerator<SseEvent> {
      const parser = new BuildParser();
      const prompt = buildPrompt(files, request, app.brief, seed);
      const read = tokensOf(prompt.length + (systemFor(app.kind)?.length ?? 0));
      finished = false;
      const started = Date.now();
      let model = '';
      let end: { outputTokens: number; finishReason?: string } = { outputTokens: 0 };
      for await (const e of this.gateway.stream({
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        plan: actor.plan,
        tool: 'apps',
        model: input.model ?? BUILDER,
        system: systemFor(app.kind),
        messages: [{ role: 'user', content: prompt }],
        key: `app:${id.toHexString()}:${new Types.ObjectId().toHexString()}`,
        ref: { kind: 'app', id: id.toHexString() },
        requestId,
        abortSignal: signal,
        // A new site is asked to stay near 60k characters (~16k tokens). The provider reserves credit for
        // the whole allowance up front, so it is not larger than needed; a cut-off file gets one more go.
        maxOutputTokens: 24_000,
        // Writing code, a model is never quiet for long: a minute of nothing means it has stalled.
        idleMs: BUILD_IDLE_MS,
        // Charged by size: what this pass is expected to write is held, what it really used is charged.
        meter: {
          hold: (m) => passCredits(m, { outputTokens: expectedOut, inputTokens: read }),
          charge: (m, used) => passCredits(m, used),
        },
      })) {
        if (e.type === 'start') {
          model = e.model.key;
          yield {
            event: 'model',
            data: { model: e.model.key, modelName: e.model.name, auto: e.auto, credits: e.credits },
          };
        } else if (e.type === 'text') {
          yield* apply(parser.push(e.delta));
        } else {
          charged += e.credits;
          finished = e.outcome === 'ok';
          end = { outputTokens: e.usage.outputTokens, finishReason: e.finishReason };
        }
      }
      // A file still open when the answer ended was cut off (out of room): it is not saved.
      cut = parser.open;
      yield* apply(parser.finish());
      const line = {
        app: id.toHexString(),
        model,
        seconds: Math.round((Date.now() - started) / 1000),
        ...end,
        cut,
        requestId,
      };
      if (unplaced.length) this.logger.warn({ ...line, unplaced }, 'Some edits could not be placed');
      if (cut) this.logger.warn(line, 'Build answer was cut off mid-file');
      else this.logger.log(line, 'Build pass finished');
    }.bind(this);

    const noun = app.kind === 'mobile' ? 'app' : 'website';
    try {
      yield* beginStep(
        resuming ? 'Finishing the build' : fresh ? `Building the whole ${noun}` : 'Making your change',
      );
      yield* pass(request, fresh ? expectedBuildOut(app.brief, app.kind) : expectedChangeOut(files));
      // Ran out of room mid-file: one more go for that file, written more compactly.
      if (cut) {
        const file = cut;
        stage = {
          request: `Your last answer was cut off while writing ${file}, so ${file} was not saved. Write ${file} again, complete from its first line to its last and more compactly (shorter copy, fewer repeated blocks, no comments), then any other files you had not written yet. Keep everything else exactly as it is.`,
          what: [`Write ${file}`, 'Check every page'],
        };
        yield* beginStep(`Finishing ${file}`);
        yield* pass(stage.request, 10_000);
      }
      // An edit that couldn't be placed: that file, written whole, with the change.
      if (unplaced.length && !error) {
        const list = unplaced.splice(0).join(', ');
        stage = {
          request: `${request}\n\nYour last answer's edits to ${list} could not be applied, because their FIND text did not match the current file exactly. Write ${list} again WHOLE with <<<FILE>>> blocks, with that change made, complete from the first line to the last. Keep everything else exactly as it is.`,
          what: [`Update ${list}`],
        };
        yield* beginStep(`Updating ${list}`);
        yield* pass(stage.request, expectedChangeOut(files.filter((f) => list.split(', ').includes(f.path))));
      }
      // The approved plan is the whole site. If the builder added pages nobody asked for (or left one
      // out), it gets one more go with the exact list, so the person never has to ask twice.
      // Only on the first build from the plan: a later chat change may add or remove pages on purpose.
      const pages = app.kind === 'mobile' || !fresh ? [] : (app.brief?.pages.map((p) => p.name) ?? []);
      const gap = finished && pages.length ? planFidelity(files, pages) : null;
      const pageFix =
        gap && (gap.extra.length || gap.missing.length)
          ? [
              `Fix the pages. The approved plan has exactly these pages: ${pages.join(', ')}.`,
              gap.extra.length
                ? `Remove these, which are not in the plan (their header link and their whole section): ${gap.extra.join(', ')}.`
                : '',
              gap.missing.length
                ? `Add these planned pages, each with a header link and a section: ${gap.missing.join(', ')}.`
                : '',
            ]
              .filter(Boolean)
              .join(' ')
          : '';
      // Small things are fixed in code straight away (an old © year…), with no extra round with the AI.
      if (finished) {
        const fixed = autoFix(files);
        if (fixed.length) {
          await this.apps.updateOne({ _id: id }, { $set: { files } });
          for (const path of fixed) {
            if (!changed.includes(path)) changed.push(path);
            yield { event: 'file-end', data: { path, content: files.find((f) => f.path === path)!.content } };
          }
        }
      }
      // Problems anyone would notice (grey labelled boxes, dead buttons, a phone menu that never opens)
      // that this build brought in, fixed in the same one extra go.
      const had = new Set(qualityIssues(app.files));
      const issues = finished ? qualityIssues(files).filter((i) => !had.has(i)) : [];
      if (pageFix || issues.length) {
        const fix = [
          pageFix,
          issues.length ? `Fix these problems in the site:\n${issues.map((i) => `- ${i}`).join('\n')}` : '',
          'Keep everything else exactly as it is: send only the changed parts with EDIT blocks.',
        ]
          .filter(Boolean)
          .join('\n\n');
        stage = { request: fix, what: ['Check every page and fix what’s off'] };
        yield* beginStep('Checking every page and fixing what’s off');
        yield* pass(fix, expectedChangeOut(files));
      }
    } catch (err) {
      if (err instanceof AppError && err.code === 'insufficient_credits') {
        const d = (err.details ?? {}) as { needed?: number; available?: number };
        short = { needed: d.needed ?? 0, available: d.available ?? 0 };
      }
      error = short
        ? {
            code: 'insufficient_credits',
            message:
              changed.length || removed.length || resuming || fresh
                ? 'You ran out of credits. Everything so far is saved: add credits and Jack carries on from here.'
                : `This change needs about ${short.needed} credits and you have ${short.available}.`,
          }
        : err instanceof AppError
          ? { code: err.code, message: err.message }
          : {
              code: 'service_unavailable',
              message: 'Building stopped because the model didn’t answer. No credits were used.',
            };
      if (!(err instanceof AppError)) this.logger.error({ err, requestId }, 'App build failed');
    }

    // Still cut off after the extra go, and that file does not exist at all: say so plainly.
    if (!error && cut && !files.some((f) => f.path === cut))
      error = {
        code: 'incomplete',
        message: `Jack ran out of room while writing ${cut}, so it was not saved. Ask Jack to "finish ${cut}" to complete it.`,
      };
    // Out of credits: a build pauses (it carries on after paying); a change that never started
    // leaves the site as it was.
    const paused = !!short && (changed.length > 0 || removed.length > 0 || resuming || fresh);
    const status = paused
      ? 'paused'
      : short
        ? fresh
          ? 'idle'
          : 'ready'
        : error
          ? changed.length || removed.length
            ? 'stopped'
            : 'failed'
          : finished
            ? 'ready'
            : 'stopped';
    const step =
      changed.length || removed.length
        ? {
            request: resuming ? 'Finish building' : request,
            note: notes.join('').trim().slice(0, 600),
            changed,
            removed,
            at: new Date(),
          }
        : null;
    // The person renamed the site (its page title changed): the app takes the new name everywhere.
    const before = titleOf(app.files);
    const after = titleOf(files);
    const renamed = before && after && after !== before && after !== app.name ? after : null;
    // A chat change that added or removed pages: the plan follows, so later changes build on it.
    const nav = app.kind === 'website' && app.brief && app.files.length && finished ? navPages(files) : null;
    const low = (x: string) => x.toLowerCase();
    const planPages =
      nav && app.brief && nav.map(low).join('|') !== app.brief.pages.map((p) => low(p.name)).join('|')
        ? nav.map((name) => ({
            name: name.slice(0, 60),
            what: app.brief!.pages.find((p) => low(p.name) === low(name))?.what ?? 'Added in the chat',
          }))
        : null;
    const planSections =
      planPages && app.brief?.sections
        ? planPages.map((p) => ({
            page: p.name.slice(0, 40),
            blocks: app.brief!.sections!.find((x) => low(x.page) === low(p.name))?.blocks ?? [
              p.what.slice(0, 80),
            ],
          }))
        : null;
    const saved = await this.apps
      .findOneAndUpdate(
        { _id: id },
        {
          $set: {
            status,
            progress: null,
            error: short && !paused ? null : (error?.message ?? null),
            pending: paused ? stage : null,
            ...(renamed && { name: renamed.slice(0, 120) }),
            ...(renamed && app.brief && { 'brief.name': renamed.slice(0, 120) }),
            ...(planPages && { 'brief.pages': planPages }),
            ...(planSections && { 'brief.sections': planSections }),
          },
          $inc: { credits: charged },
          ...(step && { $push: { steps: step } }),
        },
        { returnDocument: 'after' },
      )
      .lean<Lean>();
    if (!saved) return;
    yield error
      ? { event: 'error', data: { ...error, ...(short ? { credits: short } : {}), app: this.dto(saved) } }
      : { event: 'done', data: { app: this.dto(saved) } };
  }
}

/** A build gives up on a model that sends nothing for this long (MODEL_IDLE_MS still wins if shorter). */
const BUILD_IDLE_MS = 60_000;

/** How often a running build's progress is saved for the page to check in on. */
const PROGRESS_EVERY_MS = 1500;

function progressDto(a: { status: string; progress?: AppBuildProgress | null }): AppProgressDto | null {
  const p = a.status === 'building' ? a.progress : null;
  if (!p) return null;
  return {
    step: p.step,
    path: p.path,
    text: p.text,
    note: p.note,
    startedAt: new Date(p.startedAt).toISOString(),
    at: new Date(p.at).toISOString(),
  };
}
