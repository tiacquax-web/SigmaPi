import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUrl, Length } from 'class-validator';
import { WEBHOOK_EVENTS } from '../entities/webhook-subscription.entity.js';

export class CreateWebhookSubscriptionDto {
  @ApiProperty({ example: 'Sistema de faturamento' })
  @IsString()
  @Length(2, 150)
  name: string;

  @ApiProperty({ example: 'https://meusistema.com.br/webhooks/sigmapi' })
  @IsUrl({ require_tld: false })
  url: string;

  @ApiProperty({ enum: WEBHOOK_EVENTS, isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(WEBHOOK_EVENTS as unknown as string[], { each: true })
  events: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
