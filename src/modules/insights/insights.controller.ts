import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { InsightsService } from './insights.service.js';

@ApiTags('Insights')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/insights')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('overview')
  overview() {
    return this.insights.overview();
  }

  @Get('leaks')
  leaks() {
    return this.insights.leakSuspects();
  }

  @Get('consumption-anomalies')
  anomalies() {
    return this.insights.consumptionAnomalies();
  }

  @Get('reservoir-forecast')
  forecast() {
    return this.insights.reservoirForecast();
  }
}
