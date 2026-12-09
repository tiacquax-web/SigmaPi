import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CreateMeterDto, UpdateMeterDto } from './dto/meter.dto.js';
import { MetersService } from './meters.service.js';

@ApiTags('Gestão: Medidores')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/meters')
export class MetersController {
  constructor(private readonly meters: MetersService) {}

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

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.meters.remove(id);
  }
}
