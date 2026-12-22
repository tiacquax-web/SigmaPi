import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import type { AccessActor } from '../auth/access.js';
import { CondoScoped } from '../auth/roles.js';
import { DocumentsService } from '../branding/documents/documents.service.js';
import { CompareService } from './compare.service.js';
import { toCsv } from './csv.js';
import { compareDocument, reportDocument, ReportKind } from './report-documents.js';
import { CompareQueryDto } from './dto/compare.dto.js';
import { ReportQueryDto } from './dto/report.dto.js';
import { ReportsService } from './reports.service.js';

/** Responde em JSON, CSV ou, com a marca da empresa, Excel e PDF. */
export function sendReport(documents: DocumentsService, res: Response, name: ReportKind, q: ReportQueryDto, data: { period: { from: Date; to: Date }; rows: Record<string, unknown>[] }) {
  if (q.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return res.send(toCsv(data.rows));
  }
  if (q.format === 'xlsx' || q.format === 'pdf') return documents.send(res, q.format, name, reportDocument(name, data, q.group));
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
    private readonly documents: DocumentsService,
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
    if (q.format === 'xlsx' || q.format === 'pdf') {
      const name = `comparativo-${q.kind === 'meter' ? 'medidores' : 'reservatorios'}`;
      // Quem acessa vários condomínios recebe o arquivo com a marca da empresa.
      const own = req.user?.condominiumIds?.length === 1 ? req.user.condominiumIds[0] : null;
      return this.documents.send(res, q.format, name, compareDocument(q.kind, this.comparison.csvRows(r)), q.condominiumId ?? own);
    }
    return res.json(r);
  }

  @Get('consumption')
  async consumption(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(this.documents, res, 'consumo', q, await this.reports.consumptionReport(q));
  }

  @Get('reservoirs')
  async reservoirs(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(this.documents, res, 'reservatorios', q, await this.reports.reservoirReport(q));
  }

  @Get('alerts')
  async alerts(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(this.documents, res, 'alertas', q, await this.reports.alertsReport(q));
  }
}
