import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { SeriesQueryDto } from '../../common/dto/period-query.dto.js';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { ReadingsService } from './readings.service.js';

@ApiTags('Gestão: Leituras')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/devices/:deviceId/readings')
export class ReadingsController {
  constructor(private readonly readings: ReadingsService) {}

  @Get('latest')
  latest(@Param('deviceId', ParseUUIDPipe) deviceId: string) {
    return this.readings.latest([deviceId]);
  }

  @Get()
  list(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Query() q: SeriesQueryDto) {
    const { from, to } = q.resolve();
    if (q.bucket && q.metric) return this.readings.series(deviceId, q.metric, from, to, q.bucket);
    return this.readings.raw(deviceId, from, to, q.metric);
  }
}

/** Últimas leituras da frota inteira (cards do painel e mapa). */
@ApiTags('Gestão: Leituras')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/readings')
export class FleetReadingsController {
  constructor(private readonly readings: ReadingsService) {}

  @Get('latest')
  @ApiQuery({ name: 'metric', required: false })
  fleetLatest(@Query('metric') metric?: string) {
    return this.readings.fleetLatest(metric);
  }
}
