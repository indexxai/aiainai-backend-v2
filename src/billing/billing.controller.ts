import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import {
  ApiBody,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Public, type SessionUser } from '../auth/auth.decorators.js';
import { AppError } from '../common/api-error.js';
import type { Env } from '../config/env.js';
import { ApiErrorResponse } from '../common/api-error.js';
import { parseInput } from '../common/validation.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  BillingSummaryDto,
  CheckoutRequestDto,
  CheckoutResultDto,
  CheckoutStartDto,
  HistoryDto,
  PaymentsDto,
  SubscriptionRequestDto,
  SubscriptionStartDto,
} from './billing.dto.js';
import { CHECKOUT, SampleCheckout, type Checkout } from './checkout.js';
import { IndexxPaySignatureError } from './indexxPayCheckout.js';
import { PACK_IDS } from './payments.logic.js';
import { PaymentsService } from './payments.service.js';
import { BillingService } from './billing.service.js';

const historyQuery = z.object({ cursor: z.string().max(40).optional() });
const subscriptionBody = z.object({ plan: z.enum(['pro', 'plus']), interval: z.enum(['month', 'year']) });
/** Where to come back to after paying: a project in Websites & apps. */
const returnTo = z.string().regex(/^\/apps\/[a-f0-9]{24}$/);
const checkoutBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('topup'),
    pack: z.enum(PACK_IDS as [string, ...string[]]),
    fresh: z.boolean().optional(),
    returnTo: returnTo.optional(),
  }),
  z.object({
    kind: z.literal('plan'),
    plan: z.enum(['pro', 'plus']),
    interval: z.enum(['month', 'year']).default('month'),
    fresh: z.boolean().optional(),
    returnTo: returnTo.optional(),
  }),
]);
const simulateEvent = z.enum(['refund', 'dispute-open', 'dispute-won', 'dispute-lost', 'fail']);
const sampleAction = z.enum(['pay', 'decline', 'cancel']);
const sessionId = z.string().regex(/^(cs_(test|live)_|sample_|ipgw_)[A-Za-z0-9_]{4,200}$/);

@ApiTags('billing')
@ApiUnauthorizedResponse({ type: ApiErrorResponse })
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly workspaces: WorkspacesService,
    private readonly payments: PaymentsService,
    private readonly config: ConfigService<Env, true>,
    @Inject(CHECKOUT) private readonly checkoutImpl: Checkout,
  ) {}

  @Get('summary')
  @ApiOperation({ summary: 'Plan, credits, storage and credits used by each tool this period' })
  @ApiOkResponse({ type: BillingSummaryDto })
  async summary(@CurrentUser() user: SessionUser): Promise<BillingSummaryDto> {
    const ws = await this.workspaces.ensureForUser(user);
    if (ws.subscription?.status === 'incomplete') {
      // A sign-up that starts after prepaid days sends nothing until its first charge.
      await this.payments.syncSubscription(ws).catch(() => undefined);
      return this.billing.summary(await this.workspaces.ensureForUser(user));
    }
    return this.billing.summary(ws);
  }

  @Get('history')
  @ApiOperation({ summary: 'Credit history: AI usage and credits added or expired, newest first' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiOkResponse({ type: HistoryDto })
  async history(@CurrentUser() user: SessionUser, @Query() raw: unknown): Promise<HistoryDto> {
    const { cursor } = parseInput(historyQuery, raw);
    return this.billing.history(await this.workspaces.ensureForUser(user), cursor);
  }

  @Get('payments')
  @ApiOperation({ summary: 'Payments made (top-ups and paid months), newest first' })
  @ApiOkResponse({ type: PaymentsDto })
  async paymentsList(@CurrentUser() user: SessionUser): Promise<PaymentsDto> {
    return this.payments.list(await this.workspaces.ensureForUser(user));
  }

  @Post('checkout')
  @ApiOperation({
    summary:
      'Start a one-time payment (credit top-up, or a month or a year of a plan); returns the Stripe page. ' +
      'A checkout for the same thing that is still open is returned instead (reused), unless fresh.',
  })
  @ApiBody({ type: CheckoutRequestDto })
  @ApiOkResponse({ type: CheckoutStartDto })
  async checkout(@CurrentUser() user: SessionUser, @Body() raw: unknown): Promise<CheckoutStartDto> {
    const { fresh, returnTo, ...body } = parseInput(checkoutBody, raw);
    const ws = await this.workspaces.ensureForUser(user);
    return this.payments.start(
      ws,
      user,
      body as Parameters<PaymentsService['start']>[2],
      this.config.get('APP_URL', { infer: true }),
      { fresh, returnTo },
    );
  }

  @Post('subscription')
  @ApiOperation({ summary: 'Start a plan that renews automatically (indexx Pay); returns its sign-up page' })
  @ApiBody({ type: SubscriptionRequestDto })
  @ApiOkResponse({ type: SubscriptionStartDto })
  async subscribe(@CurrentUser() user: SessionUser, @Body() raw: unknown): Promise<SubscriptionStartDto> {
    const body = parseInput(subscriptionBody, raw);
    let ws = await this.workspaces.ensureForUser(user);
    if (ws.subscription?.status === 'incomplete') {
      await this.payments.syncSubscription(ws).catch(() => undefined);
      ws = await this.workspaces.ensureForUser(user);
    }
    return this.payments.subscribe(ws, user, body, this.config.get('APP_URL', { infer: true }));
  }

  @Post('subscription/manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'indexx Pay’s page to manage the plan that renews (cancel, change, card)' })
  @ApiOkResponse({ type: SubscriptionStartDto })
  async manageSubscription(@CurrentUser() user: SessionUser): Promise<SubscriptionStartDto> {
    return { url: await this.payments.manageUrl(await this.workspaces.ensureForUser(user)) };
  }

  @Post('checkout/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'After paying: check the payment with Stripe and apply it if needed' })
  @ApiOkResponse({ type: CheckoutResultDto })
  async confirm(@CurrentUser() user: SessionUser, @Param('id') id: string): Promise<CheckoutResultDto> {
    const ws = await this.workspaces.ensureForUser(user);
    return this.payments.confirm(ws, parseInput(sessionId, id));
  }

  /** Local stand-in for Stripe's page (sample mode only): Pay, Decline or Cancel. */
  @Public()
  @Get('sample-checkout/:id')
  @ApiExcludeEndpoint()
  samplePage(@Param('id') id: string, @Res() res: Response) {
    const sample = this.sample();
    const s = sample.sessions.get(parseInput(sessionId, id));
    if (!s) throw new AppError('not_found', 'No such checkout.', HttpStatus.NOT_FOUND);
    // helmet's no-referrer makes browsers send "Origin: null" on the page's form posts, which the
    // cross-site guard refuses; same-origin keeps the real origin.
    res.setHeader('Referrer-Policy', 'same-origin');
    res.type('html').send(samplePageHtml(s));
  }

  @Public()
  @Post('sample-checkout/:id/:action')
  @ApiExcludeEndpoint()
  sampleAct(@Param('id') id: string, @Param('action') action: string, @Res() res: Response) {
    const sample = this.sample();
    const sid = parseInput(sessionId, id);
    const to = sample.act(sid, parseInput(sampleAction, action));
    res.setHeader('Referrer-Policy', 'same-origin');
    res.redirect(303, to ?? `/api/billing/sample-checkout/${sid}`);
  }

  /** Local testing only: make the sample checkout report a refund, dispute or failure. */
  @Post('sample/payments/:id/:event')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiExcludeEndpoint()
  async simulate(@CurrentUser() user: SessionUser, @Param('id') id: string, @Param('event') event: string) {
    const ws = await this.workspaces.ensureForUser(user);
    await this.payments.simulate(ws, id, parseInput(simulateEvent, event));
  }

  private sample(): SampleCheckout {
    if (!(this.checkoutImpl instanceof SampleCheckout))
      throw new AppError('not_found', 'Not found.', HttpStatus.NOT_FOUND);
    return this.checkoutImpl;
  }

  /** Stripe calls this; the signature proves it. Needs the raw body (see setup.ts). */
  @Public()
  @Post('stripe/webhook')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async webhook(
    @Req() req: Request,
    @Headers('stripe-signature') signature?: string,
  ): Promise<{ received: true }> {
    if (!signature || !Buffer.isBuffer(req.body))
      throw new AppError('bad_request', 'Not a Stripe webhook.', HttpStatus.BAD_REQUEST);
    try {
      await this.payments.webhook(req.body, signature, 'stripe');
    } catch (err) {
      if ((err as { type?: string }).type === 'StripeSignatureVerificationError')
        throw new AppError('bad_request', 'Webhook signature does not match.', HttpStatus.BAD_REQUEST);
      throw err;
    }
    return { received: true };
  }

  /** indexx Pay calls this; its signature proves it. Needs the raw body (see setup.ts). */
  @Public()
  @Post('indexx-pay/webhook')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async indexxPayWebhook(
    @Req() req: Request,
    @Headers('indexxpay-signature') signature?: string,
  ): Promise<{ received: true }> {
    if (!signature || !Buffer.isBuffer(req.body))
      throw new AppError('bad_request', 'Not an indexx Pay webhook.', HttpStatus.BAD_REQUEST);
    try {
      await this.payments.webhook(req.body, signature, 'indexx_pay');
    } catch (err) {
      // A Stripe error here means Stripe takes the payments, not indexx Pay.
      if (
        err instanceof IndexxPaySignatureError ||
        (err as { type?: string }).type === 'StripeSignatureVerificationError'
      )
        throw new AppError('bad_request', 'Webhook signature does not match.', HttpStatus.BAD_REQUEST);
      throw err;
    }
    return { received: true };
  }
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The sample payment page. Plain on purpose and clearly marked: no real money moves. */
function samplePageHtml(s: {
  id: string;
  name: string;
  amountCents: number;
  paid: boolean;
  open: boolean;
  declined?: boolean;
  description?: string;
}) {
  const amount = `$${(s.amountCents / 100).toFixed(2)}`;
  const btn = (action: string, text: string, primary = false) =>
    `<form method="post" action="/api/billing/sample-checkout/${esc(s.id)}/${action}"><button class="${primary ? 'p' : ''}">${text}</button></form>`;
  const body = s.paid
    ? '<p>This sample payment is already paid.</p>' + btn('pay', 'Back to Jack', true)
    : !s.open
      ? '<p>This checkout has closed. Nothing was charged.</p>' + btn('cancel', 'Back to Jack', true)
      : `${s.declined ? '<p class="w">The sample card was declined. Nothing was charged. Try again or cancel.</p>' : ''}
<div class="row">${btn('pay', `Pay ${amount}`, true)}${btn('decline', 'Decline the card')}${btn('cancel', 'Cancel')}</div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sample payment</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#f4f4f5;color:#18181b;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;border:1px solid #e4e4e7;border-radius:16px;padding:32px;max-width:440px;width:100%;box-sizing:border-box}
.tag{display:inline-block;font-size:12px;font-weight:600;border:1px solid #18181b;border-radius:6px;padding:2px 8px}
h1{font-size:20px;margin:16px 0 4px}.amt{font-size:32px;font-weight:700;margin:8px 0 20px}.row{display:flex;gap:8px;flex-wrap:wrap}
button{font:inherit;font-weight:600;padding:10px 18px;border-radius:999px;border:1px solid #8a8a93;background:#fff;cursor:pointer}
button.p{background:#18181b;color:#fff;border-color:#18181b}.w{background:#f0f0f2;border-radius:8px;padding:10px 12px}</style></head>
<body><main><span class="tag">Sample payment · local testing · no real money</span>
<h1>${esc(s.name)}</h1>${s.description ? `<p style="color:#52525b;margin:0">${esc(s.description)}</p>` : ''}<div class="amt">${amount}</div>${body}</main></body></html>`;
}
