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
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  AppDto,
  AppSummaryDto,
  BuildAppDto,
  CreateAppDto,
  SaveAppFileDto,
  StopAppResultDto,
} from './apps.dto.js';
import { AppsService, type AppActor } from './apps.service.js';

const name = z.string().trim().min(1, 'Give the app a name').max(120);
const createInput = z.object({ name, kind: z.enum(['website', 'mobile']).default('website') }).strict();
const buildInput = z
  .object({
    request: z.string().trim().min(1, 'Say what to build').max(4000),
    model: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
const fileInput = z.object({ path: z.string().max(120), content: z.string().max(200_000) }).strict();
const pathQuery = z.object({ path: z.string().min(1).max(120) });

/** Mini apps Jack builds: files, step-by-step changes, and a zip of the whole project. */
@ApiTags('apps')
@ApiUnauthorizedResponse({ type: ApiErrorResponse })
@Controller('apps')
export class AppsController {
  constructor(
    private readonly apps: AppsService,
    private readonly workspaces: WorkspacesService,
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

  @Post(':id/build')
  @ApiOperation({
    summary: 'Ask Jack to build or change the app, streamed file by file',
    description:
      'text/event-stream: `model` → `note` {text} → `file-start` {path} → `file-delta` {path,text}… → ' +
      '`file-end` {path,content} (saved) | `file-removed` {path} … → `done` | `error` {app}. ' +
      'Building goes on if the page closes. Stop with `POST /api/apps/{id}/stop`: finished files are kept.',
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
    const app = await this.apps.prepareBuild(actor, id);
    const requestId = requestIdOf(req, res);
    await sendSse(req, res, runKey.app(id), (signal) =>
      this.apps.build(actor, app, input, signal, requestId),
    );
  }

  @Post(':id/stop')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stop building (finished files are kept)' })
  @ApiOkResponse({ type: StopAppResultDto })
  async stop(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<StopAppResultDto> {
    return this.apps.stop(await this.actor(user), id);
  }
}
