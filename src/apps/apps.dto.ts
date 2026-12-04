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
}
/** The plan Jack writes before building, in everyday words. */
export class BriefDto {
  @ApiProperty() name!: string;
  @ApiProperty() summary!: string;
  @ApiProperty() audience!: string;
  @ApiProperty() goal!: string;
  @ApiProperty({ type: [BriefPageDto] }) pages!: BriefPageDto[];
  @ApiProperty({ type: [String] }) features!: string[];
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

export class AppSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['website', 'mobile'] }) kind!: string;
  @ApiProperty({ enum: ['idle', 'building', 'ready', 'stopped', 'failed'] }) status!: string;
  @ApiProperty() fileCount!: number;
  @ApiProperty() credits!: number;
  @ApiProperty() updatedAt!: string;
}

export class AppDto extends AppSummaryDto {
  @ApiProperty({ type: [AppFileDto] }) files!: AppFileDto[];
  @ApiProperty({ type: [AppStepDto] }) steps!: AppStepDto[];
  @ApiProperty({ type: String, nullable: true }) error!: string | null;
  @ApiProperty({ type: BriefDto, nullable: true }) brief!: BriefDto | null;
}

export class CreateAppDto {
  @ApiProperty({ maxLength: 120 }) name!: string;
  @ApiPropertyOptional({ enum: ['website', 'mobile'], default: 'website' }) kind?: string;
}

export class BuildAppDto {
  @ApiProperty({ maxLength: 4000, description: 'What to build, or what to change' }) request!: string;
  @ApiPropertyOptional({ description: 'A model key or "auto"' }) model?: string;
}

export class SaveAppFileDto {
  @ApiProperty({ example: 'app.js' }) path!: string;
  @ApiProperty() content!: string;
}

export class StopAppResultDto {
  @ApiProperty() stopped!: boolean;
}
