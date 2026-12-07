import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AppFileDto {
  @ApiProperty({ example: 'index.html' }) path!: string;
  @ApiProperty() content!: string;
}

export class BriefPageDto {
  @ApiProperty() name!: string;
  @ApiProperty() what!: string;
}
export class BriefColorDto {
  @ApiProperty() name!: string;
  @ApiProperty({ example: '#1a73e8' }) hex!: string;
}
export class BriefLookDto {
  @ApiProperty() mood!: string;
  @ApiProperty({ type: [BriefColorDto] }) colors!: BriefColorDto[];
  @ApiProperty() style!: string;
  @ApiPropertyOptional({ description: 'serif, sans, rounded or mono' }) fonts?: string;
  @ApiPropertyOptional({ description: 'split, center, left-visual or poster' }) layout?: string;
}
export class BriefSectionDto {
  @ApiProperty() page!: string;
  @ApiProperty({ type: [String] }) blocks!: string[];
}
/** The plan Jack writes before building, in everyday words. */
export class BriefDto {
  @ApiProperty() name!: string;
  @ApiProperty() summary!: string;
  @ApiProperty() audience!: string;
  @ApiProperty() goal!: string;
  @ApiProperty({ type: [BriefPageDto] }) pages!: BriefPageDto[];
  @ApiProperty({ type: [String] }) features!: string[];
  @ApiPropertyOptional({ description: 'The kind of site, e.g. bakery' }) type?: string;
  @ApiPropertyOptional({ type: [BriefSectionDto] }) sections?: BriefSectionDto[];
  @ApiProperty({ type: BriefLookDto }) look!: BriefLookDto;
  @ApiProperty({ type: [String] }) content!: string[];
  @ApiProperty({ type: [String] }) assumptions!: string[];
  @ApiProperty({ type: [String] }) questions!: string[];
}

export class PlanAppDto {
  @ApiProperty({ maxLength: 4000, description: 'The idea, in the person’s own words' }) request!: string;
  @ApiPropertyOptional({ description: 'A model key or "auto"' }) model?: string;
}

export class PlanResultDto {
  @ApiProperty({ type: BriefDto }) brief!: BriefDto;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Credits this plan cost' }) credits!: number;
}

export class AppStepDto {
  @ApiProperty() request!: string;
  @ApiProperty({ description: 'What Jack said it was doing' }) note!: string;
  @ApiProperty({ type: [String] }) changed!: string[];
  @ApiProperty({ type: [String] }) removed!: string[];
  @ApiProperty() at!: string;
}

/** An app that is online. */
export class LiveDto {
  @ApiProperty({ example: '/ayesha-khan/sunrise-bakery', description: 'Add the website’s address in front' })
  path!: string;
  @ApiProperty({ example: 'ayesha-khan' }) handle!: string;
  @ApiProperty({ example: 'sunrise-bakery' }) slug!: string;
  @ApiProperty({ description: 'False while it is taken offline; the address is kept for later' })
  online!: boolean;
  @ApiProperty({ description: 'How many times it has been put online (1 the first time)' }) version!: number;
  @ApiProperty({ type: String, nullable: true }) publishedAt!: string | null;
  @ApiProperty({ description: 'True when the app has changes that visitors can’t see yet' }) behind!: boolean;
}

export class AddressDto {
  @ApiProperty({ example: 'ayesha-khan' }) handle!: string;
  @ApiProperty({ example: 'sunrise-bakery' }) slug!: string;
  @ApiProperty({ description: 'True when the app already has this address (it is online or was before)' })
  fixed!: boolean;
}

export class PublishAppDto {
  @ApiPropertyOptional({
    example: 'sunrise-bakery',
    description: 'The project part of the address (first time only). Letters, numbers and hyphens.',
  })
  slug?: string;
}

export class AppSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['website', 'mobile'] }) kind!: string;
  @ApiProperty({ enum: ['idle', 'building', 'ready', 'stopped', 'failed', 'paused'] }) status!: string;
  @ApiProperty() fileCount!: number;
  @ApiProperty() credits!: number;
  @ApiProperty() updatedAt!: string;
  @ApiProperty({ type: LiveDto, nullable: true }) live!: LiveDto | null;
}

export class AppPendingDto {
  @ApiProperty({ type: [String], description: 'What is left, in plain words' }) what!: string[];
}

export class AppEstimateDto {
  @ApiProperty({ description: 'Credits the account can spend now' }) balance!: number;
  @ApiProperty({ description: 'About what building this plan costs (first build, with its checks)' })
  build!: number;
  @ApiProperty({ description: 'About what one change to the current files costs' }) change!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'About what finishing a paused build costs' })
  finish!: number | null;
}

export class AppDto extends AppSummaryDto {
  @ApiProperty({ type: [AppFileDto] }) files!: AppFileDto[];
  @ApiProperty({ type: [AppStepDto] }) steps!: AppStepDto[];
  @ApiProperty({ type: String, nullable: true }) error!: string | null;
  @ApiProperty({ type: BriefDto, nullable: true }) brief!: BriefDto | null;
  @ApiProperty({ type: AppPendingDto, nullable: true, description: 'Paused: what is left to build' })
  pending!: AppPendingDto | null;
}

export class CreateAppDto {
  @ApiProperty({ maxLength: 120 }) name!: string;
  @ApiPropertyOptional({ enum: ['website', 'mobile'], default: 'website' }) kind?: string;
}

export class BuildAppDto {
  @ApiPropertyOptional({ maxLength: 4000, description: 'What to build, or what to change' }) request?: string;
  @ApiPropertyOptional({ description: 'Carry on a build that paused when credits ran out' }) resume?: boolean;
  @ApiPropertyOptional({ description: 'A model key or "auto"' }) model?: string;
}

export class SaveAppFileDto {
  @ApiProperty({ example: 'app.js' }) path!: string;
  @ApiProperty() content!: string;
}

export class StopAppResultDto {
  @ApiProperty() stopped!: boolean;
}
