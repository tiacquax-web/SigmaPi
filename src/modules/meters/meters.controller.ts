import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CreateMeterDto, ReplaceMeterDto, UpdateMeterDto } from './dto/meter.dto.js';
import { MeterReplacementsService } from './meter-replacements.service.js';
import { MetersService } from './meters.service.js';

@ApiTags('Gestão: Medidores')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/meters')
export class MetersController {
  constructor(
    private readonly meters: MetersService,
    private readonly replacements: MeterReplacementsService,
  ) {}

  @Get()
  @ApiQuery({ name: 'group', required: false })
  list(@Query('group') group?: string) {
    return this.meters.findAll(group);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.meters.withLatest(id);
  }

  @Post()
  create(@Body() dto: CreateMeterDto) {
    return this.meters.create(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMeterDto) {
    return this.meters.update(id, dto);
  }

  /** Trocas do medidor, da mais antiga para a mais nova. */
  @Get(':id/replacements')
  listReplacements(@Param('id', ParseUUIDPipe) id: string) {
    return this.replacements.list(id);
  }

  /**
   * Registra a troca do aparelho: o medidor continua o mesmo da unidade, com o histórico, e o
   * consumo do período soma o que passou pelo antigo e pelo novo.
   */
  @Post(':id/replacements')
  replace(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceMeterDto, @Req() req: { user?: { name?: string } }) {
    return this.replacements.replace(id, dto, req.user?.name ?? null);
  }

  /** Desfaz a última troca e volta o medidor ao aparelho anterior. */
  @Delete(':id/replacements/:replacementId')
  undoReplacement(@Param('id', ParseUUIDPipe) id: string, @Param('replacementId', ParseUUIDPipe) replacementId: string) {
    return this.replacements.undo(id, replacementId);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.meters.remove(id);
  }
}
