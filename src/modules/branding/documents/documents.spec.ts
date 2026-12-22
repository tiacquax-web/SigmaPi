import { inflateRawSync, inflateSync } from 'zlib';
import { describe, expect, it } from 'vitest';
import { resolveBrand } from '../brand.js';
import { loadLogo } from '../logo-image.js';
import { fileSlug, TableDocument } from './document.js';
import { PDF_MAX_ROWS, pdfText, tablePdf } from './pdf.js';
import { excelDate, tableXlsx } from './xlsx.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const brand = resolveBrand({ id: 't', name: 'Hidro & Cia', isPlatform: false, branding: { primaryColor: '#0f9d58' }, profile: { document: '11.111' } });
/** #0f9d58 como o pdfkit escreve. */
const COR = `${15 / 255} ${157 / 255} ${88 / 255} scn`;
const doc = (n: number): TableDocument => ({
  title: 'Consumo: água/gás',
  columns: [{ key: 'u', label: 'Unidade' }, { key: 'v', label: 'Consumo', type: 'number', digits: 3 }, { key: 'd', label: 'Data', type: 'datetime' }],
  rows: Array.from({ length: n }, (_, i) => ({ u: `=Apto <${i}>`, v: i + 0.5, d: '2026-12-22T15:00:00Z' })),
});

/** Lê o zip pelo cabeçalho local de cada arquivo. */
function unzip(b: Buffer) {
  const out: Record<string, string> = {};
  for (let p = 0; b.readUInt32LE(p) === 0x04034b50; ) {
    const [size, len] = [b.readUInt32LE(p + 18), b.readUInt16LE(p + 26)];
    out[b.toString('utf8', p + 30, p + 30 + len)] = inflateRawSync(b.subarray(p + 30 + len, p + 30 + len + size)).toString('utf8');
    p += 30 + len + size;
  }
  return out;
}

describe('Excel com a marca', () => {
  it('leva logo, cor, dados da empresa e valores tipados', async () => {
    const f = unzip(tableXlsx(doc(2), brand, await loadLogo(PNG)));
    const sheet = f['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('Hidro &amp; Cia');
    expect(sheet).toContain('CNPJ 11.111');
    // Texto começando com "=" continua texto, não vira fórmula.
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=Apto &lt;0&gt;');
    expect(sheet).toContain('<v>1.5</v>');
    expect(f['xl/styles.xml']).toContain('FF0F9D58');
    expect(f['xl/media/logo.png']).toBeDefined();
    expect(f['xl/workbook.xml']).toContain('name="Consumo  água gás"');
  });
  it('sem logo não referencia imagem', () => {
    const f = unzip(tableXlsx(doc(0), brand, null));
    expect(Object.keys(f).some((k) => /drawing|media/.test(k))).toBe(false);
    expect(f['xl/worksheets/sheet1.xml']).not.toContain('<drawing');
  });
  it('data no fuso da empresa', () => {
    expect((excelDate('2026-12-22T15:00:00Z') % 1) * 24).toBeCloseTo(12);
  });
});

describe('PDF com a marca', () => {
  const pages = (b: Buffer) => b.toString('latin1').match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;
  it('repete cabeçalho e rodapé sem criar páginas em branco', async () => {
    const pdf = await tablePdf(doc(100), brand, await loadLogo(PNG));
    expect(pages(pdf)).toBe(3);
    const raw = [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)].flatMap((m) => {
      try {
        return [inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')];
      } catch {
        return [];
      }
    });
    // Uma faixa na cor principal (cabeçalho) em cada página, além do cabeçalho da tabela.
    expect(raw.filter((s) => s.includes(COR)).length).toBe(3);
  });
  it('limita linhas e troca caracteres que a fonte não tem', async () => {
    expect(pages(await tablePdf(doc(PDF_MAX_ROWS + 10), brand, null))).toBeLessThan(130);
    expect(pdfText('10 m³ − ação 😀')).toBe('10 m³ - ação ??');
  });
});

it('nome de arquivo', () => expect(fileSlug('consumo-East Side Méier (Torre 1)')).toBe('consumo-east-side-meier-torre-1'));
