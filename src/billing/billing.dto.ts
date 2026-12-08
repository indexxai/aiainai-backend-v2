import { ApiProperty } from '@nestjs/swagger';

export class PlanInfoDto {
  @ApiProperty({ enum: ['free', 'pro', 'plus'] }) key!: 'free' | 'pro' | 'plus';
  @ApiProperty({ example: 'Free' }) label!: string;
  @ApiProperty({ description: 'Credits every account gets each month (they expire at the month’s end)' })
  monthlyCredits!: number;
  @ApiProperty() periodStart!: string;
  @ApiProperty({ description: 'When plan credits reset' }) periodEnd!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A Personal month paid the old way ends at this moment; null for plans bought for life',
  })
  paidUntil!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'When the paid plan was bought' })
  boughtAt!: string | null;
}

export class PlanOfferDto {
  @ApiProperty({ enum: ['pro', 'plus'] }) plan!: 'pro' | 'plus';
  @ApiProperty({ example: 'Jack Plus' }) label!: string;
  @ApiProperty({
    description: 'What it costs this account now, in US cents (an upgrade pays the difference)',
  })
  cents!: number;
  @ApiProperty({ description: 'Credits it adds' }) credits!: number;
  @ApiProperty({ description: 'From a lower paid plan' }) upgrade!: boolean;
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
  @ApiProperty({ type: [PlanOfferDto], description: 'Plans this account can buy, cheapest first' })
  offers!: PlanOfferDto[];
  @ApiProperty({ enum: ['live', 'sample', 'off'], description: 'Stripe, the local stand-in, or off' })
  payments!: 'live' | 'sample' | 'off';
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
  @ApiProperty({ required: false, enum: ['pro', 'plus'], description: 'Plans: the plan to buy (for life)' })
  plan?: 'pro' | 'plus';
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
}

export class PaymentsDto {
  @ApiProperty({ type: [PaymentItemDto] }) items!: PaymentItemDto[];
  @ApiProperty({ enum: ['live', 'sample', 'off'], description: 'Stripe, the local stand-in, or off' })
  mode!: 'live' | 'sample' | 'off';
}
