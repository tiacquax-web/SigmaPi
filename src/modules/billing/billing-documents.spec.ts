import { inflateRawSync } from 'zlib';
import { describe, expect, it } from 'vitest';
import { resolveBrand } from '../branding/brand.js';
import { sampleDoc } from './billing-documents.service.js';
import { lineWarnings, tariffVersionAt } from './billing.service.js';
import { fillText } from './documents/doc-model.js';
import { exportFile } from './documents/export-file.js';
import { pdfSafe, slipsPdf } from './documents/slip-pdf.js';
import { billingSpreadsheet } from './documents/spreadsheet.js';
import { colName } from './documents/xlsx.js';
import { DEFAULT_TEMPLATE, TariffVersion } from './entities/billing.entities.js';

const brand = resolveBrand({ id: 't', name: 'Hidro', branding: { productName: 'Hidro Gestão', primaryColor: '#0f766e' }, profile: {}, isPlatform: false });
const doc = (t = {}) => sampleDoc({ ...DEFAULT_TEMPLATE, ...t }, brand, 'Condomínio São João');
const pages = (b: Buffer) => b.toString('latin1').match(/\/Type \/Page\b/g)?.length;

describe('documentos da cobrança', () => {
  it('filipeta: cabe 3 por folha e separa quando não cabe', async () => {
    const d = doc({ slipsPerPage: 3, message: 'Recado para todos os moradores.' });
    expect(d.lines).toHaveLength(3);
    expect(pages(await slipsPdf(d, null))).toBe(1);
    expect(pages(await slipsPdf(d, null, 1))).toBe(3);
    d.lines[1].meters = Array.from({ length: 25 }, () => d.lines[1].meters[0]);
    expect(pages(await slipsPdf(d, null))).toBe(3);
  });
  it('texto do PDF só com letras que a fonte tem', () => {
    expect(pdfSafe('São João – “A” 😀 m³')).toBe('São João - "A"  m³');
  });
  it('arquivo da administradora: CSV e posição fixa', () => {
    const cols = [{ key: 'unidade' as const, width: 6 }, { key: 'valor' as const, width: 8 }];
    const csv = exportFile(doc({ exportColumns: cols })).content.toString('utf8');
    expect(csv).toBe('\ufeffunidade;valor\r\n101;146,15\r\n');
    expect(exportFile(doc({ exportColumns: cols, exportFormat: 'fixo', exportDecimal: 'centavos' })).content.toString('latin1')).toBe('101   00014615\r\n');
    expect(() => exportFile(doc({ exportColumns: [{ key: 'valor', width: 3 }], exportFormat: 'fixo' }))).toThrow(/não cabe/);
  });
  it('CSV não deixa o nome do morador virar fórmula', () => {
    const d = doc({ exportHeader: false, exportColumns: [{ key: 'responsavel', width: 10 }] });
    d.lines[0].unit.responsibleName = '=1+1';
    expect(exportFile(d).content.toString('utf8')).toBe("\ufeff'=1+1\r\n");
  });
  it('planilha com as três abas e a soma em fórmula', () => {
    const b = billingSpreadsheet(doc(), null);
    const files: Record<string, string> = {};
    for (let p = 0; b.readUInt32LE(p) === 0x04034b50; ) {
      const [size, n] = [b.readUInt32LE(p + 18), b.readUInt16LE(p + 26)];
      files[b.toString('utf8', p + 30, p + 30 + n)] = inflateRawSync(b.subarray(p + 30 + n, p + 30 + n + size)).toString('utf8');
      p += 30 + n + size;
    }
    expect(files['xl/workbook.xml']).toMatch(/Resumo.*Cálculo.*Leituras/);
    expect(files['xl/worksheets/sheet2.xml']).toContain('<f>SUM(F7:I7)</f><v>146.15</v>');
    expect(colName(27)).toBe('AB');
  });
  it('textos personalizados e versões da tarifa', () => {
    const d = doc();
    expect(fillText('{servico} {referencia} {unidade} {valor} {nada}', d, d.lines[0])).toBe('Água 11/2026 Torre A · 101 R$ 146,15 {nada}');
    const v = [{ validFrom: '2026-01-01' }, { validFrom: '2026-06-01' }] as TariffVersion[];
    expect(tariffVersionAt(v, '2026-05-31')?.validFrom).toBe('2026-01-01');
    expect(tariffVersionAt(v, '2026-06-01')?.validFrom).toBe('2026-06-01');
    expect(tariffVersionAt(v, '2025-12-31')).toBeNull();
  });
  it('avisa consumo zero e muito acima da média', () => {
    const d = doc();
    const m = d.lines[0].meters[0];
    expect(lineWarnings({ ...d.lines[0], meters: [{ ...m, consumption: 0, expected: 5, carried: false }] }, d.cycle.from, 3)).toEqual(['consumo zero']);
    expect(lineWarnings({ ...d.lines[0], meters: [{ ...m, consumption: 50, expected: 5, carried: false }] }, d.cycle.from, 3)[0]).toMatch(/acima da média/);
  });
});
