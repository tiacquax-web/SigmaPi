import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard, PlatformOnly } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { UpdateRetentionDto } from './storage.dto.js';
import { StorageService } from './storage.service.js';

/** Espaço em disco e prazo das leituras: só a administração da plataforma, que cuida do servidor. */
@ApiTags('Plataforma: Armazenamento')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@PlatformOnly()
@MinRole(UserRole.ADMIN)
@Controller('platform/storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Get()
  overview() {
    return this.storage.overview();
  }

  @Put('connections/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRetentionDto) {
    return this.storage.update(id, dto);
  }

  /** Roda agora a limpeza da noite, só nas integrações com ela ligada. */
  @Post('run')
  run() {
    return this.storage.run();
  }
}
