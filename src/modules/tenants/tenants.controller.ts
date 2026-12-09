import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard, PlatformOnly } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { CreateTenantDto, UpdateOwnTenantDto, UpdateTenantDto } from './dto/tenant.dto.js';
import { TenantsService } from './tenants.service.js';

/** Marca exibida antes do login (logo, cores e nome), pelo endereço acessado ou por ?tenant=. */
@ApiTags('Público')
@Controller('public')
export class PublicBrandingController {
  constructor(private readonly tenants: TenantsService) {}

  @Get('branding')
  @ApiQuery({ name: 'tenant', required: false, description: 'Identificador da empresa' })
  async branding(@Headers('host') host?: string, @Headers('x-forwarded-host') fwd?: string, @Query('tenant') ref?: string) {
    const t =
      (ref ? await this.tenants.findBySlugOrId(ref) : null) ??
      (await this.tenants.byHost(String(fwd || host || '').split(',')[0].trim())) ??
      (await this.tenants.platformTenant());
    return this.tenants.publicBranding(t.active ? t : await this.tenants.platformTenant());
  }
}

/** A própria empresa: marca (logo, cores, remetente de e-mail). */
@ApiTags('Gestão: Empresa')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@Controller('admin/tenant')
export class OwnTenantController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  async get() {
    const t = await this.tenants.current();
    return { ...t, usage: await this.tenants.usageOf(t.id) };
  }

  @Patch()
  @MinRole(UserRole.ADMIN)
  update(@Body() dto: UpdateOwnTenantDto) {
    return this.tenants.updateOwn(dto);
  }
}

/** Administração da plataforma: empresas clientes, limites e uso. */
@ApiTags('Plataforma: Empresas')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@PlatformOnly()
@MinRole(UserRole.ADMIN)
@Controller('platform/tenants')
export class PlatformTenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  list() {
    return this.tenants.list();
  }

  @Post()
  create(@Body() dto: CreateTenantDto) {
    return this.tenants.create(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTenantDto) {
    return this.tenants.update(id, dto);
  }
}
