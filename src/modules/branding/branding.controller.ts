import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CondoScoped } from '../auth/roles.js';
import { BrandingService } from './branding.service.js';
import { UpdateCondoBrandingDto } from './dto/branding.dto.js';

/** Marca, dados cadastrais e contatos do condomínio. O que ficar vazio usa os da empresa. */
@ApiTags('Gestão: Marca do condomínio')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@Controller('admin/condominiums/:id/branding')
export class BrandingController {
  constructor(private readonly branding: BrandingService) {}

  @CondoScoped()
  @Get()
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: { user?: { condominiumId?: string | null } }) {
    if (req.user?.condominiumId && req.user.condominiumId !== id) throw new ForbiddenException('Acesso restrito ao seu condomínio');
    return this.branding.condoSettings(id);
  }

  @Patch()
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCondoBrandingDto) {
    return this.branding.updateCondo(id, dto);
  }
}
