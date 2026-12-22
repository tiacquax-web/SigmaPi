import { Global, Module } from '@nestjs/common';
import { BrandingController } from './branding.controller.js';
import { BrandingService } from './branding.service.js';

/** Global: qualquer módulo que gere tela, e-mail, planilha ou PDF injeta o BrandingService. */
@Global()
@Module({ controllers: [BrandingController], providers: [BrandingService], exports: [BrandingService] })
export class BrandingModule {}
