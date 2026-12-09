import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CreateReservoirDto, UpdateReservoirDto } from './dto/reservoir.dto.js';
import { ReservoirsService } from './reservoirs.service.js';

@ApiTags('Gestão: Reservatórios')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/reservoirs')
export class ReservoirsController {
  constructor(private readonly reservoirs: ReservoirsService) {}

  @Get()
  @ApiQuery({ name: 'group', required: false })
  list(@Query('group') group?: string) {
    return this.reservoirs.listWithState(group);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.reservoirs.withState(id);
  }

  @Post()
  create(@Body() dto: CreateReservoirDto) {
    return this.reservoirs.create(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReservoirDto) {
    return this.reservoirs.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.reservoirs.remove(id);
  }
}
