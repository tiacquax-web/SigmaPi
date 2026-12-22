import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { BrandingService } from '../branding.service.js';
import { fileSlug, TableDocument } from './document.js';
import { tablePdf } from './pdf.js';
import { tableXlsx } from './xlsx.js';

export type DocFormat = 'pdf' | 'xlsx';
export const DOC_MIME: Record<DocFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Gera e envia documentos com a marca do condomínio (ou da empresa, sem condomínio). */
@Injectable()
export class DocumentsService {
  constructor(private readonly branding: BrandingService) {}

  async table(format: DocFormat, doc: TableDocument, condominiumId?: string | null): Promise<Buffer> {
    const brand = await this.branding.forCondominium(condominiumId);
    const logo = await this.branding.logoImage(brand);
    return format === 'pdf' ? tablePdf(doc, brand, logo) : tableXlsx(doc, brand, logo);
  }

  /** Responde a requisição com o arquivo para baixar. */
  async send(res: Response, format: DocFormat, filename: string, doc: TableDocument, condominiumId?: string | null) {
    const file = await this.table(format, doc, condominiumId);
    res.setHeader('Content-Type', DOC_MIME[format]);
    res.setHeader('Content-Disposition', `attachment; filename="${fileSlug(filename)}.${format}"`);
    res.send(file);
  }
}
