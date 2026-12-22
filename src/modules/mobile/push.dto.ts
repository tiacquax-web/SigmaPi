import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import { PUSH_SEVERITIES, PUSH_TOPICS, type PushSeverity, type PushTopic } from './push-subscription.entity.js';

export class PushKeysDto {
  @ApiProperty() @IsString() @MaxLength(200) @Matches(/^[\w-]+=*$/) p256dh: string;
  @ApiProperty() @IsString() @MaxLength(100) @Matches(/^[\w-]+=*$/) auth: string;
}

export class PushEndpointDto {
  @ApiProperty() @IsString() @MaxLength(2000) endpoint: string;
}

export class SubscribePushDto extends PushEndpointDto {
  @ApiProperty({ type: () => PushKeysDto }) @ValidateNested() @Type(() => PushKeysDto) keys: PushKeysDto;
  @ApiPropertyOptional({ example: 'Celular Android' }) @IsOptional() @IsString() @MaxLength(120) deviceLabel?: string;
  @ApiPropertyOptional({ enum: PUSH_SEVERITIES }) @IsOptional() @IsIn(PUSH_SEVERITIES) minSeverity?: PushSeverity;
  @ApiPropertyOptional({ enum: PUSH_TOPICS }) @IsOptional() @IsIn(PUSH_TOPICS) topics?: PushTopic;
}
