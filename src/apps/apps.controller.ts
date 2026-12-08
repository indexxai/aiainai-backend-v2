import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, type SessionUser } from '../auth/auth.decorators.js';
import { ApiErrorResponse } from '../common/api-error.js';
import { runKey } from '../common/live-runs.js';
import { parseInput } from '../common/validation.js';
import { requestIdOf, sendSse } from '../chats/sse.js';
import { briefSchema } from './apps.brief.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  AddressDto,
  AddAppAssetDto,
  AppAssetDto,
  AppBuildStateDto,
  AppDto,
  AppEstimateDto,
  AppSummaryDto,
  BriefDto,
  BuildAppDto,
  CreateAppDto,
  PlanAppDto,
  PlanResultDto,
  PublishAppDto,
  SaveAppFileDto,
  StopAppResultDto,
} from './apps.dto.js';
import { CreditsService } from '../credits/credits.service.js';
import { AppsService, type AppActor } from './apps.service.js';

const name = z.string().trim().min(1, 'Give the app a name').max(120);
const createInput = z.object({ name, kind: z.enum(['website', 'mobile']).default('website') }).strict();
const buildInput = z
  .object({
    request: z.string().trim().min(1, 'Say what to build').max(4000).optional(),
    resume: z.boolean().optional(),
    model: z.string().trim().min(1).max(64).optional(),
    images: z
      .array(z.string().regex(/^images\/[a-z0-9-]+\.(?:png|jpg|webp|gif)$/))
      .max(10)
      .optional(),
  })
  .strict()
  .refine((v) => v.resume || v.request, { message: 'Say what to build', path: ['request'] });
const assetInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    // base64 of at most 3 MB
    data: z.string().min(16).max(4_200_000),
    width: z.number().int().min(0).max(20_000).optional(),
    height: z.number().int().min(0).max(20_000).optional(),
  })
  .strict();
const planInput = z
  .object({
    request: z.string().trim().min(1, 'Say what you want').max(4000),
    model: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
const fileInput = z.object({ path: z.string().max(120), content: z.string().max(200_000) }).strict();
const publishInput = z.object({ slug: z.string().trim().toLowerCase().max(40).optional() }).strict();
const pathQuery = z.object({ path: z.string().min(1).max(120) });

/** Mini apps Jack builds: files, step-by-step changes, and a zip of the whole project. */
@ApiTags('apps')
@ApiUnauthorizedResponse({ type: ApiErrorResponse })
@Controller('apps')
export class AppsController {
  constructor(
    private readonly apps: AppsService,
    private readonly workspaces: WorkspacesService,
    private readonly credits: CreditsService,
  ) {}

  private async actor(user: SessionUser): Promise<AppActor> {
    const { workspace, billing } = await this.workspaces.forRequest(user);
    return { userId: user.id, workspaceId: workspace._id, plan: billing.plan };
  }

  @Get()
  @ApiOperation({ summary: 'Apps in this space, most recently changed first' })
  @ApiOkResponse({ type: [AppSummaryDto] })
  async list(@CurrentUser() user: SessionUser): Promise<AppSummaryDto[]> {
    return this.apps.list(await this.actor(user));
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Start an empty app' })
  @ApiBody({ type: CreateAppDto })
  @ApiOkResponse({ type: AppDto })
  async create(@CurrentUser() user: SessionUser, @Body() body: unknown): Promise<AppDto> {
    const input = parseInput(createInput, body ?? {});
    return this.apps.create(await this.actor(user), input.name, input.kind);
  }

  @Get(':id')
  @ApiOperation({ summary: 'An app with its files and the history of changes' })
  @ApiOkResponse({ type: AppDto })
  @ApiNotFoundResponse({ type: ApiErrorResponse })
  async detail(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<AppDto> {
    return this.apps.detail(await this.actor(user), id);
  }

  @Get(':id/progress')
  @ApiOperation({
    summary: 'A light check-in on a build: what Jack is writing now, and which files are saved',
    description:
      'For following a build with short requests: the page uses it when the build stream is cut ' +
      '(proxies end long requests), and when it opens an app that is still building.',
  })
  @ApiOkResponse({ type: AppBuildStateDto })
  @ApiNotFoundResponse({ type: ApiErrorResponse })
  async progress(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<AppBuildStateDto> {
    return this.apps.buildState(await this.actor(user), id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an app' })
  @ApiNoContentResponse()
  async remove(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<void> {
    await this.apps.remove(await this.actor(user), id);
  }

  @Put(':id/files')
  @ApiOperation({ summary: 'Save a file you edited (or add a new one)' })
  @ApiBody({ type: SaveAppFileDto })
  @ApiOkResponse({ type: AppDto })
  @ApiConflictResponse({ type: ApiErrorResponse })
  async saveFile(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppDto> {
    const v = parseInput(fileInput, body ?? {});
    return this.apps.saveFile(await this.actor(user), id, v.path, v.content);
  }

  @Delete(':id/files')
  @ApiOperation({ summary: 'Delete one file (`?path=`)' })
  @ApiOkResponse({ type: AppDto })
  async removeFile(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<AppDto> {
    const { path } = parseInput(pathQuery, req.query);
    return this.apps.removeFile(await this.actor(user), id, path);
  }

  @Get(':id/zip')
  @ApiOperation({ summary: 'Download the whole project as a .zip' })
  @ApiProduces('application/zip')
  @ApiOkResponse({ description: 'The zip file' })
  @ApiConflictResponse({ type: ApiErrorResponse })
  async zip(@CurrentUser() user: SessionUser, @Param('id') id: string, @Res() res: Response): Promise<void> {
    const { name: n, data } = await this.apps.zip(await this.actor(user), id);
    const file =
      n
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'app';
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${file}.zip"`);
    res.setHeader('Content-Length', String(data.byteLength));
    res.end(Buffer.from(data));
  }

  @Post(':id/plan')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Jack works out the requirements first, in plain words',
    description:
      'Turns the idea into a plan anyone can read (what it is, who it is for, pages, features, look and colours, ' +
      'choices made for them). Saved on the app; the next build follows it. Send again with changes to refine it.',
  })
  @ApiBody({ type: PlanAppDto })
  @ApiOkResponse({ type: PlanResultDto })
  @ApiConflictResponse({ type: ApiErrorResponse })
  async plan(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanResultDto> {
    const input = parseInput(planInput, body ?? {});
    const ctrl = new AbortController();
    res.on('close', () => !res.writableFinished && ctrl.abort());
    return this.apps.plan(await this.actor(user), id, input, ctrl.signal, requestIdOf(req, res));
  }

  @Put(':id/brief')
  @ApiOperation({ summary: 'Save the plan after the person changed it' })
  @ApiBody({ type: BriefDto })
  @ApiOkResponse({ type: AppDto })
  @ApiConflictResponse({ type: ApiErrorResponse })
  async saveBrief(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppDto> {
    return this.apps.saveBrief(await this.actor(user), id, parseInput(briefSchema, body ?? {}));
  }

  @Post(':id/build')
  @ApiOperation({
    summary: 'Ask Jack to build or change the app, streamed file by file',
    description:
      'text/event-stream: `step` {text} → `model` → `note` {text} → `file-start` {path} → `file-delta` {path,text}… → ' +
      '`file-end` {path,content} (saved) | `file-removed` {path} … → `done` | `error` {app}. ' +
      'Building goes on if the page closes or the stream is cut; follow it with `GET /api/apps/{id}/progress`. ' +
      'Stop with `POST /api/apps/{id}/stop`: finished files are kept.',
  })
  @ApiBody({ type: BuildAppDto })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'Event stream' })
  @ApiConflictResponse({ type: ApiErrorResponse })
  async build(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const input = parseInput(buildInput, body ?? {});
    const actor = await this.actor(user);
    const app = await this.apps.prepareBuild(actor, id, { resume: input.resume });
    const requestId = requestIdOf(req, res);
    await sendSse(req, res, runKey.app(id), (signal) =>
      this.apps.build(actor, app, input, signal, requestId),
    );
  }

  @Post(':id/assets')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Upload a picture for the app (PNG, JPEG, WebP or GIF, up to 3 MB)',
    description:
      'It goes into the project under images/ and is never changed. Mention its path in `images` when ' +
      'asking Jack to build or change, so Jack sees it and uses it ("use this photo in the hero").',
  })
  @ApiBody({ type: AddAppAssetDto })
  @ApiOkResponse({ type: AppAssetDto })
  async addAsset(@CurrentUser() user: SessionUser, @Param('id') id: string, @Body() body: unknown) {
    return this.apps.addAsset(await this.actor(user), id, parseInput(assetInput, body ?? {}));
  }

  @Get(':id/assets/*path')
  @ApiOperation({ summary: 'A picture uploaded for the app (for its owner’s preview)' })
  @ApiProduces('image/png', 'image/jpeg', 'image/webp', 'image/gif')
  @ApiOkResponse({ description: 'The picture' })
  async asset(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Param('path') path: string | string[],
    @Res() res: Response,
  ): Promise<void> {
    const want = `images/${(Array.isArray(path) ? path.join('/') : path).replace(/^images\//, '')}`;
    const pic = await this.apps.assetFile(await this.actor(user), id, want);
    res.setHeader('Content-Type', pic.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(pic.data);
  }

  @Get(':id/estimate')
  @ApiOperation({ summary: 'About what building, changing or finishing this app costs, and the balance' })
  @ApiOkResponse({ type: AppEstimateDto })
  async estimate(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<AppEstimateDto> {
    const { workspace, billing } = await this.workspaces.forRequest(user);
    const actor = { userId: user.id, workspaceId: workspace._id, plan: billing.plan };
    const { spendable } = await this.credits.balance(billing._id);
    return this.apps.estimate(actor, id, spendable);
  }

  @Get(':id/address')
  @ApiOperation({ summary: 'The address this app would be put online at (nothing is claimed)' })
  @ApiOkResponse({ type: AddressDto })
  @ApiNotFoundResponse({ type: ApiErrorResponse })
  async address(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<AddressDto> {
    return this.apps.address(await this.actor(user), user, id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Put the app online at /<your-handle>/<project>',
    description:
      'The first time this picks the address (from your name and the app’s name, or the `slug` you send) and ' +
      'keeps it for good. Calling it again puts the latest version online at the same address.',
  })
  @ApiBody({ type: PublishAppDto, required: false })
  @ApiOkResponse({ type: AppDto })
  @ApiConflictResponse({ type: ApiErrorResponse })
  async publish(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppDto> {
    const input = parseInput(publishInput, body ?? {});
    return this.apps.publish(await this.actor(user), user, id, input.slug);
  }

  @Delete(':id/publish')
  @ApiOperation({ summary: 'Take the app offline (the address stays yours)' })
  @ApiOkResponse({ type: AppDto })
  async unpublish(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<AppDto> {
    return this.apps.unpublish(await this.actor(user), id);
  }

  @Post(':id/stop')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stop building (finished files are kept)' })
  @ApiOkResponse({ type: StopAppResultDto })
  async stop(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<StopAppResultDto> {
    return this.apps.stop(await this.actor(user), id);
  }
}
