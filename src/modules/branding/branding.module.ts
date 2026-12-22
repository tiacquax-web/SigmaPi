import { Global, Module } from '@nestjs/common';
import { BrandingController } from './branding.controller.js';
import { DocumentsService } from './documents/documents.service.js';
import { BrandingService } from './branding.service.js';

/** Global: qualquer módulo que gere tela, e-mail, planilha ou PDF injeta o BrandingService. */
@Global()
@Module({ controllers: [BrandingController], providers: [BrandingService, DocumentsService], exports: [BrandingService, DocumentsService] })
export class BrandingModule {}
