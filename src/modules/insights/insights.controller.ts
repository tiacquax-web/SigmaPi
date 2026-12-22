import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import type { AccessActor } from '../auth/access.js';
import { CondoScoped } from '../auth/roles.js';
import { AnalysisService } from './analysis.service.js';
import { AnalysisQueryDto } from './dto/analysis.dto.js';
import { InsightsService } from './insights.service.js';

@ApiTags('Insights')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/insights')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly analyses: AnalysisService,
  ) {}

  /** Análises do período: comparativos, tendência, perfil por hora, ranking, balanço, previsão e reservatórios. */
  @CondoScoped()
  @Get('analysis')
  analysis(@Query() q: AnalysisQueryDto, @Req() req: { user?: AccessActor }) {
    return this.analyses.analysis({ from: q.from, to: q.to, condominiumId: q.condominiumId, utility: q.utility }, req.user);
  }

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
