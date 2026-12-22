import { Controller, Get, Header, Headers, NotFoundException, Param, Query, Res } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { DEFAULT_PRIMARY } from '../branding/brand.js';
import { BrandingService } from '../branding/branding.service.js';
import { AppIconService, appIconUrl, brandQuery, ICON_NAMES, type IconName } from './app-icon.service.js';

/** Aplicativo instalável com nome, ícone e cor da empresa. Público: o navegador busca sem login. */
@ApiTags('Público')
@ApiQuery({ name: 'empresa', required: false, description: 'Identificador da empresa (padrão: pelo endereço acessado)' })
@ApiQuery({ name: 'condominio', required: false, description: 'Condomínio da empresa com marca própria' })
@Controller('public/app')
export class AppInstallController {
  constructor(
    private readonly brands: BrandingService,
    private readonly icons: AppIconService,
  ) {}

  @Get('manifest.webmanifest')
  @Header('Content-Type', 'application/manifest+json; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  async manifest(@Headers('host') host?: string, @Headers('x-forwarded-host') fwd?: string, @Query('empresa') ref?: string, @Query('condominio') condo?: string) {
    const b = await this.brands.publicByRef(ref, fwd || host, condo);
    const start = `/?${brandQuery(b)}`;
    const icon = (name: IconName, purpose: string) => ({ src: appIconUrl(b, name), sizes: `${name.split('-')[1]}x${name.split('-')[1]}`, type: 'image/png', purpose });
    return JSON.stringify({
      id: start,
      name: b.productName,
      short_name: b.productName.length > 12 ? b.productName.split(/\s+/)[0].slice(0, 12) : b.productName,
      description: `Monitoramento de medidores e reservatórios de ${b.name}`,
      lang: 'pt-BR',
      start_url: start,
      scope: '/',
      display: 'standalone',
      background_color: '#0b0d12',
      theme_color: b.primaryColor ?? DEFAULT_PRIMARY,
      icons: [icon('any-192', 'any'), icon('any-512', 'any'), icon('maskable-192', 'maskable'), icon('maskable-512', 'maskable')],
    });
  }

  @Get('icons/:file')
  async icon(@Param('file') file: string, @Res() res: Response, @Headers('host') host?: string, @Headers('x-forwarded-host') fwd?: string, @Query('empresa') ref?: string, @Query('condominio') condo?: string, @Query('v') version?: string) {
    const name = ICON_NAMES.find((n) => `${n}.png` === file);
    if (!name) throw new NotFoundException('Ícone não encontrado');
    const b = await this.brands.publicByRef(ref, fwd || host, condo);
    const png = await this.icons.render(b, name);
    res.setHeader('Cache-Control', version === b.iconVersion ? 'public, max-age=86400' : 'no-cache');
    res.type('png').send(png);
  }
}
