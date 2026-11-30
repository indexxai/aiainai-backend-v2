import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AppFileDto {
  @ApiProperty({ example: 'index.html' }) path!: string;
  @ApiProperty() content!: string;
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
