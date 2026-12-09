import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WebhookSubscription } from './entities/webhook-subscription.entity.js';
import { OutboundWebhooksController } from './outbound-webhooks.controller.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([WebhookSubscription])],
  controllers: [OutboundWebhooksController],
  providers: [WebhookDispatcherService],
})
export class OutboundWebhooksModule {}
