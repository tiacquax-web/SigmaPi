import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Min } from 'class-validator';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { Actor, MetamActionsService } from './metam-actions.service.js';
import { Audit } from '../audit/audit.decorator.js';

class RelayDto {
  @IsBoolean() on: boolean;
}

class NameDto {
  @IsString() @Length(1, 60) description: string;
}

class RuleDto {
  @IsOptional() @IsString() @Length(1, 120) description?: string;
  @IsOptional() @IsIn(['informative', 'not_urgent', 'severe', 'critical']) severity?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) toleranceSeconds?: number;
  @IsOptional() @IsIn(['push', 'dashboard']) notifyVia?: string;
  @IsOptional() @IsArray() @IsInt({ each: true }) @Type(() => Number) notifiedUserIds?: number[];
  @IsOptional() @IsNumber() value?: number;
  @IsOptional() @IsInt() @Min(1) timeWithoutCommunication?: number;
}

class InputDto {
  @IsOptional() @IsString() @Length(1, 120) description?: string;
  @IsOptional() @IsNumber() minValue?: number;
  @IsOptional() @IsNumber() maxValue?: number;
  @IsOptional() @IsNumber() @Min(0) reservoirHeight?: number | null;
  @IsOptional() @IsNumber() @Min(0) capacityLiters?: number | null;
}

class ContactDto {
  @IsString() @Length(1, 120) name: string;
  @IsString() @Length(3, 200) email: string;
  @IsString() @Length(8, 30) mobilePhone: string;
  @IsOptional() @IsString() phone?: string | null;
}

class LinkDto {
  @IsString() @Length(1, 120) description: string;
  @IsOptional() @IsString() expireDate?: string | null;
  @IsOptional() @IsBoolean() enableChangeRelay?: boolean;
  @IsOptional() @IsBoolean() enableAlert?: boolean;
  @IsOptional() @IsString() @Length(4, 10) pin?: string | null;
}

class AlertActionDto {
  @IsOptional() @IsIn(['pending', 'finished', 'normalized', 'new']) status?: 'pending' | 'finished' | 'normalized' | 'new';
  @IsOptional() @IsBoolean() seen?: boolean;
  @IsOptional() @IsString() @Length(1, 500) comment?: string;
}

const actor = (req: { user?: { name?: string; email?: string } }): Actor => ({ name: req.user?.name || req.user?.email || 'painel' });

/** Configurar a Metam pelo SigmaPi (só administradores). :deviceId = dispositivo do local ou de um sensor. */
@ApiTags('Gestão: Metam (configurar)')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@MinRole(UserRole.ADMIN)
@Controller('admin/metam')
export class MetamActionsController {
  constructor(private readonly metam: MetamActionsService) {}

  @Get('devices/:deviceId/config')
  config(@Param('deviceId', ParseUUIDPipe) deviceId: string) {
    return this.metam.config(deviceId);
  }

  @Audit('Comandou uma saída (bomba ou relé)', { entity: 'metam', param: 'deviceId', detail: (req) => `canal ${req.params.channel}, ${req.body?.on ? 'ligar' : 'desligar'}` })
  @Put('devices/:deviceId/relays/:channel')
  relay(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('channel', ParseIntPipe) channel: number, @Body() dto: RelayDto, @Req() req: never) {
    return this.metam.setRelay(deviceId, channel, dto.on, actor(req));
  }

  @Audit('Renomeou uma saída da Metam', { entity: 'metam', param: 'deviceId' })
  @Put('devices/:deviceId/relays/:channel/name')
  relayName(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('channel', ParseIntPipe) channel: number, @Body() dto: NameDto, @Req() req: never) {
    return this.metam.nameRelay(deviceId, channel, dto.description, actor(req));
  }

  @Audit('Alterou uma regra da Metam', { entity: 'metam', param: 'deviceId' })
  @Put('devices/:deviceId/rules/:ruleId')
  rule(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('ruleId', ParseIntPipe) ruleId: number, @Body() dto: RuleDto, @Req() req: never) {
    return this.metam.updateRule(deviceId, ruleId, dto, actor(req));
  }

  @Audit('Alterou uma entrada da Metam', { entity: 'metam', param: 'deviceId' })
  @Put('devices/:deviceId/inputs/:inputId')
  input(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('inputId', ParseIntPipe) inputId: number, @Body() dto: InputDto, @Req() req: never) {
    return this.metam.updateInput(deviceId, inputId, dto, actor(req));
  }

  @Audit('Incluiu um contato da Metam', { entity: 'metam', param: 'deviceId' })
  @Post('devices/:deviceId/contacts')
  createContact(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Body() dto: ContactDto, @Req() req: never) {
    return this.metam.saveContact(deviceId, null, dto, actor(req));
  }

  @Audit('Alterou um contato da Metam', { entity: 'metam', param: 'deviceId' })
  @Put('devices/:deviceId/contacts/:contactId')
  updateContact(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('contactId', ParseIntPipe) contactId: number, @Body() dto: ContactDto, @Req() req: never) {
    return this.metam.saveContact(deviceId, contactId, dto, actor(req));
  }

  @Audit('Excluiu um contato da Metam', { entity: 'metam', param: 'deviceId' })
  @Delete('devices/:deviceId/contacts/:contactId')
  deleteContact(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('contactId', ParseIntPipe) contactId: number, @Req() req: never) {
    return this.metam.deleteContact(deviceId, contactId, actor(req));
  }

  @Get('devices/:deviceId/supervisories/:supervisoryId/links')
  links(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('supervisoryId', ParseIntPipe) supervisoryId: number) {
    return this.metam.links(deviceId, supervisoryId);
  }

  @Audit('Criou um vínculo da Metam', { entity: 'metam', param: 'deviceId' })
  @Post('devices/:deviceId/supervisories/:supervisoryId/links')
  createLink(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('supervisoryId', ParseIntPipe) supervisoryId: number, @Body() dto: LinkDto, @Req() req: never) {
    return this.metam.createLink(deviceId, supervisoryId, dto, actor(req));
  }

  @Audit('Excluiu um vínculo da Metam', { entity: 'metam', param: 'deviceId' })
  @Delete('devices/:deviceId/links/:linkId')
  deleteLink(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Param('linkId', ParseIntPipe) linkId: number, @Req() req: never) {
    return this.metam.deleteLink(deviceId, linkId, actor(req));
  }

  @Audit('Tratou um alerta da Metam', { entity: 'alert', param: 'alertId' })
  @Post('alerts/:alertId')
  alert(@Param('alertId', ParseUUIDPipe) alertId: string, @Body() dto: AlertActionDto, @Req() req: never) {
    return this.metam.alertAction(alertId, dto, actor(req));
  }

  @Audit('Enviou os limites do reservatório à Metam', { entity: 'reservoir', param: 'reservoirId' })
  @Post('reservoirs/:reservoirId/push')
  push(@Param('reservoirId', ParseUUIDPipe) reservoirId: string, @Req() req: never) {
    return this.metam.pushReservoir(reservoirId, actor(req));
  }
}
