import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const MODEL_VARIANTS = ['xl-turbo', 'xl-base', 'xl-sft'] as const;
export type ModelVariant = (typeof MODEL_VARIANTS)[number];

export class CreateMusicJobDto {
  @ApiProperty({ description: 'Prompt text for music generation' })
  @IsString()
  prompt: string;

  @ApiPropertyOptional({ description: 'Model name', example: 'v4.5-all' })
  @IsOptional()
  @IsString()
  model?: string;

  @ApiPropertyOptional({
    description:
      'ACE-Step model variant. Determines which task_types are accepted. Defaults to xl-turbo.',
    enum: MODEL_VARIANTS,
    default: 'xl-turbo',
  })
  @IsOptional()
  @IsIn(MODEL_VARIANTS as unknown as string[])
  modelVariant?: ModelVariant;

  @ApiPropertyOptional({ description: 'Style name' })
  @IsOptional()
  @IsString()
  style?: string;

  @ApiPropertyOptional({ description: 'Lyrics text (optional)' })
  @IsOptional()
  @IsString()
  lyrics?: string;

  @ApiPropertyOptional({ description: 'Instrumental mode toggle' })
  @IsOptional()
  @IsBoolean()
  instrumental?: boolean;

  @ApiPropertyOptional({
    description:
      'Extra raw payload fields forwarded directly to ACE release_task endpoint',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  waitForCompletion?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  saveToSupabase?: boolean;

  @ApiPropertyOptional({ default: 3000, minimum: 1000 })
  @IsOptional()
  @IsInt()
  @Min(1000)
  pollIntervalMs?: number;

  @ApiPropertyOptional({ default: 600000, minimum: 10000 })
  @IsOptional()
  @IsInt()
  @Min(10000)
  pollTimeoutMs?: number;

  @ApiPropertyOptional({
    description:
      'Which output version to keep after completion. 1 keeps first output (default), 2 keeps second output.',
    default: 1,
    minimum: 1,
    maximum: 2,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2)
  keepOutputVersion?: number;
}

export class MusicJobQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}

export class CreatePlaylistDto {
  @ApiProperty({ description: 'Playlist display name' })
  @IsString()
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdatePlaylistDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export class AddToPlaylistDto {
  @ApiProperty({ description: 'MusicJob id to add' })
  @IsString()
  jobId: string;
}
