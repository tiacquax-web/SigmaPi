import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CreateWebhookSubscriptionDto } from './dto/webhook-subscription.dto.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

@ApiTags('Gestão: Webhooks de saída')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/webhooks')
export class OutboundWebhooksController {
  constructor(private readonly webhooks: WebhookDispatcherService) {}

  @Get()
  list() {
    return this.webhooks.list();
  }

  @Post()
  create(@Body() dto: CreateWebhookSubscriptionDto) {
    return this.webhooks.create(dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.remove(id);
  }
}
