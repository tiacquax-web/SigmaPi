import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import type { AccessActor } from '../auth/access.js';
import { CondoScoped } from '../auth/roles.js';
import { CompareService } from './compare.service.js';
import { toCsv } from './csv.js';
import { CompareQueryDto } from './dto/compare.dto.js';
import { ReportQueryDto } from './dto/report.dto.js';
import { ReportsService } from './reports.service.js';

export function sendReport(res: Response, name: string, q: ReportQueryDto, data: { rows: Record<string, unknown>[] }) {
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(toCsv(data.rows));
  }
  return res.json(data);
}

@ApiTags('Relatórios')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly comparison: CompareService,
  ) {}

  /** Compara o consumo entre dias (hora a hora) ou períodos (dia a dia), de medidores ou de reservatórios. */
  @CondoScoped()
  @Get('compare')
  async compare(@Query() q: CompareQueryDto, @Req() req: { user?: AccessActor }, @Res() res: Response) {
    const r = await this.comparison.compare({ kind: q.kind, periods: q.periods, ids: q.ids, condominiumId: q.condominiumId, utility: q.utility, bucket: q.bucket }, req.user);
    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="comparativo-${q.kind === 'meter' ? 'medidores' : 'reservatorios'}.csv"`);
      return res.send(toCsv(this.comparison.csvRows(r)));
    }
    return res.json(r);
  }

  @Get('consumption')
  async consumption(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(res, 'consumo', q, await this.reports.consumptionReport(q));
  }

  @Get('reservoirs')
  async reservoirs(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(res, 'reservatorios', q, await this.reports.reservoirReport(q));
  }

  @Get('alerts')
  async alerts(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(res, 'alertas', q, await this.reports.alertsReport(q));
  }
}
