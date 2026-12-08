import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { AppsService } from './apps.service.js';
import { notFoundPage } from './apps.publish.js';

/**
 * Where visitors land: `/api/sites/<handle>/<project>/…`, which the website shows as
 * `jackai.si/<handle>/<project>`. Anyone can open it, so everything here is locked down: a
 * `sandbox` policy gives each page an empty identity, so a published site can never read the
 * signed-in person's cookies or call the API as them.
 */
@Public()
@ApiExcludeController()
@Controller('sites')
export class SitesController {
  constructor(private readonly apps: AppsService) {}

  private async serve(
    handle: string,
    slug: string,
    rest: string,
    res: Response,
    inApp = true,
  ): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-modals allow-popups');
    res.removeHeader('Cross-Origin-Resource-Policy');
    const r = await this.apps.site(handle.toLowerCase(), slug.toLowerCase(), rest, inApp);
    if ('missing' in r) {
      res
        .status(404)
        .type('html')
        .send(notFoundPage(r.missing === 'site' ? 'This site isn’t online' : 'Page not found'));
      return;
    }
    // Our own phone frame (no user content): not sandboxed, so the app inside loads from this
    // origin; it may only show the app itself.
    if ('frame' in r)
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; base-uri 'none'",
      );
    if ('asset' in r) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.status(200);
    res.setHeader('Content-Type', r.type);
    res.send(r.body);
  }

  @Get(':handle/:slug')
  async home(
    @Param('handle') handle: string,
    @Param('slug') slug: string,
    @Query('app') app: string | undefined,
    @Res() res: Response,
  ) {
    // A phone app opened at its bare address shows in a phone frame on computers (see phoneFramePage).
    return this.serve(handle, slug, '', res, !!app);
  }

  @Get(':handle/:slug/*rest')
  async page(
    @Param('handle') handle: string,
    @Param('slug') slug: string,
    @Param('rest') rest: string | string[],
    @Res() res: Response,
  ) {
    return this.serve(handle, slug, Array.isArray(rest) ? rest.join('/') : rest, res);
  }
}
