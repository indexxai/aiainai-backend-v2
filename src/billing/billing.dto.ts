import { ApiProperty } from '@nestjs/swagger';

export class PlanInfoDto {
  @ApiProperty({ enum: ['free', 'pro', 'plus'] }) key!: 'free' | 'pro' | 'plus';
  @ApiProperty({ example: 'Free' }) label!: string;
  @ApiProperty({ description: 'Plan credits each month (unused ones expire at the month’s end)' })
  monthlyCredits!: number;
  @ApiProperty() periodStart!: string;
  @ApiProperty({ description: 'When plan credits reset' }) periodEnd!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The paid plan is paid up to this moment and then goes back to Free unless paid again (null: Free, or given by hand)',
  })
  paidUntil!: string | null;
  @ApiProperty({ enum: ['month', 'year'], nullable: true, description: 'How the plan was last bought' })
  interval!: 'month' | 'year' | null;
  @ApiProperty({ type: String, nullable: true, description: 'When the current paid term started' })
  boughtAt!: string | null;
  @ApiProperty({
    type: () => EndedPlanDto,
    nullable: true,
    description: 'A paid plan that ran out in the last 30 days',
  })
  ended!: EndedPlanDto | null;
}

export class EndedPlanDto {
  @ApiProperty({ enum: ['pro', 'plus'] }) plan!: 'pro' | 'plus';
  @ApiProperty({ example: 'Jack Personal' }) label!: string;
  @ApiProperty() at!: string;
}

export class PlanOfferDto {
  @ApiProperty({ enum: ['pro', 'plus'] }) plan!: 'pro' | 'plus';
  @ApiProperty({ example: 'Jack Plus' }) label!: string;
  @ApiProperty({ enum: ['month', 'year'] }) interval!: 'month' | 'year';
  @ApiProperty({
    enum: ['buy', 'renew', 'upgrade'],
    description:
      'A new term from today, one more term after the one paid for, or Personal → Plus for the time left',
  })
  kind!: 'buy' | 'renew' | 'upgrade';
  @ApiProperty({
    description:
      'What it costs this account now, in US cents (an upgrade pays the difference for the time left)',
  })
  cents!: number;
  @ApiProperty({ description: 'Credits added right away' }) credits!: number;
  @ApiProperty({ description: 'Credits each month while the plan is paid up' }) monthlyCredits!: number;
  @ApiProperty({ description: 'Paid up to here afterwards' }) until!: string;
}

export class CreditsInfoDto {
  @ApiProperty() spendable!: number;
  @ApiProperty() plan!: number;
  @ApiProperty() topup!: number;
  @ApiProperty() held!: number;
  @ApiProperty() monthly!: number;
}

export class StorageInfoDto {
  @ApiProperty() usedBytes!: number;
  @ApiProperty() limitBytes!: number;
}

export class ToolUsageDto {
  @ApiProperty({ example: 'chat' }) tool!: string;
  @ApiProperty({ example: 'AI Chat' }) label!: string;
  @ApiProperty() credits!: number;
}

export class BillingSummaryDto {
  @ApiProperty({ type: PlanInfoDto }) plan!: PlanInfoDto;
  @ApiProperty({ type: CreditsInfoDto }) credits!: CreditsInfoDto;
  @ApiProperty({ type: StorageInfoDto }) storage!: StorageInfoDto;
  @ApiProperty({ type: [ToolUsageDto], description: 'Credits used by each tool this period, most first' })
  byTool!: ToolUsageDto[];
  @ApiProperty({ description: 'Credits used this period' }) usedThisPeriod!: number;
  @ApiProperty({
    type: [PlanOfferDto],
    description: 'What this account can buy: Personal then Plus, month then year',
  })
  offers!: PlanOfferDto[];
  @ApiProperty({ enum: ['live', 'sample', 'off'], description: 'Stripe, the local stand-in, or off' })
  payments!: 'live' | 'sample' | 'off';
  @ApiProperty({
    enum: ['indexx_pay', 'stripe'],
    description: 'Who takes the payment: indexx Pay where its key is set, otherwise Stripe',
  })
  checkoutProvider!: 'indexx_pay' | 'stripe';
  @ApiProperty({
    description: 'Plans that renew automatically can be started (indexx Pay takes the payments)',
  })
  subscriptions!: boolean;
  @ApiProperty({
    type: () => SubscriptionShownDto,
    nullable: true,
    description: 'The plan that renews, if any',
  })
  subscription!: SubscriptionShownDto | null;
}

export class SubscriptionShownDto {
  @ApiProperty({ enum: ['active', 'past_due', 'cancelled'] }) status!: 'active' | 'past_due' | 'cancelled';
  @ApiProperty({ enum: ['pro', 'plus'] }) plan!: 'pro' | 'plus';
  @ApiProperty({ enum: ['month', 'year'] }) interval!: 'month' | 'year';
  @ApiProperty({ type: String, nullable: true, description: 'Next automatic charge' }) renewsOn!:
    string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Cancelled: the plan ends here' }) endsOn!:
    string | null;
  @ApiProperty({ description: 'A renewal failed; it must be paid within 14 days' }) paymentDue!: boolean;
}

export class SubscriptionRequestDto {
  @ApiProperty({ enum: ['pro', 'plus'] }) plan!: 'pro' | 'plus';
  @ApiProperty({ enum: ['month', 'year'] }) interval!: 'month' | 'year';
}

export class SubscriptionStartDto {
  @ApiProperty({ description: 'indexx Pay’s sign-up page, or its manage page' }) url!: string;
}

export class HistoryItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() at!: string;
  @ApiProperty({ example: 'AI Chat · Claude Sonnet' }) activity!: string;
  @ApiProperty({ enum: ['charged', 'stopped', 'failed', 'added', 'expired'] })
  status!: 'charged' | 'stopped' | 'failed' | 'added' | 'expired';
  @ApiProperty({ description: 'Signed: negative = spent, positive = added' }) credits!: number;
}

export class HistoryDto {
  @ApiProperty({ type: [HistoryItemDto] }) items!: HistoryItemDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class CheckoutRequestDto {
  @ApiProperty({ enum: ['topup', 'plan'] }) kind!: 'topup' | 'plan';
  @ApiProperty({ required: false, enum: ['500', '1200', '3000'], description: 'Top-ups: the credit pack' })
  pack?: string;
  @ApiProperty({ required: false, enum: ['pro', 'plus'], description: 'Plans: the plan to buy' })
  plan?: 'pro' | 'plus';
  @ApiProperty({
    required: false,
    enum: ['month', 'year'],
    description: 'Plans: a month or a year (an upgrade is always for the rest of the current term)',
  })
  interval?: 'month' | 'year';
  @ApiProperty({
    required: false,
    description: 'Close a checkout for the same thing that is still open, and start a new one',
  })
  fresh?: boolean;
  @ApiProperty({
    required: false,
    example: '/apps/6750c0ffee0000000000abcd',
    description: 'A project to come back to after paying',
  })
  returnTo?: string;
}

export class CheckoutStartDto {
  @ApiProperty({ description: 'Stripe Checkout page to send the person to' }) url!: string;
  @ApiProperty({ description: 'A checkout for the same thing was already open; this is that one' })
  reused!: boolean;
}

export class CheckoutResultDto {
  @ApiProperty({ enum: ['paid', 'pending', 'unpaid', 'refunded', 'failed'] })
  status!: 'paid' | 'pending' | 'unpaid' | 'refunded' | 'failed';
  @ApiProperty({ enum: ['topup', 'plan'] }) kind!: 'topup' | 'plan';
  @ApiProperty({ description: 'Pack id or plan key' }) product!: string;
  @ApiProperty({ description: 'Credits this payment added' }) credits!: number;
  @ApiProperty({ description: 'US cents' }) amountCents!: number;
  @ApiProperty({ enum: ['free', 'pro', 'plus'], description: 'The plan the account is on now' })
  plan!: 'free' | 'pro' | 'plus';
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The plan is paid up to here (null: Free, or given by hand)',
  })
  paidUntil!: string | null;
  @ApiProperty({ type: String, nullable: true }) receiptUrl!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Why it was refunded, for example' })
  note!: string | null;
}

export class PaymentItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() at!: string;
  @ApiProperty({ example: '1,200 credits' }) item!: string;
  @ApiProperty({ enum: ['topup', 'plan'] }) kind!: 'topup' | 'plan';
  @ApiProperty() product!: string;
  @ApiProperty() credits!: number;
  @ApiProperty({ description: 'US cents' }) amountCents!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: ['paid', 'refunded', 'partly_refunded', 'failed', 'disputed'] })
  status!: 'paid' | 'refunded' | 'partly_refunded' | 'failed' | 'disputed';
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Stripe’s receipt page' }) receiptUrl!:
    string | null;
  @ApiProperty({ description: 'US cents refunded' }) refundedCents!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Plans: paid up to here once applied' })
  until!: string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Plans: credits each month' })
  monthlyCredits!: number | null;
}

export class PaymentsDto {
  @ApiProperty({ type: [PaymentItemDto] }) items!: PaymentItemDto[];
  @ApiProperty({ enum: ['live', 'sample', 'off'], description: 'Stripe, the local stand-in, or off' })
  mode!: 'live' | 'sample' | 'off';
}
