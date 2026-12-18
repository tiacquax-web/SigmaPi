import { describe, expect, it } from 'vitest';
import { guessUnit, mapHeader, rowsFromSheet } from './meterImport';
import { parseCsv, readXlsx, toCsv } from './sheet';

describe('planilha de medidores', () => {
  it('reconhece cabeçalhos com acento, caixa e sinônimos', () => {
    expect(mapHeader(['Dispositivo', 'Código', 'Condomínio', 'Bloco', 'Unidade', 'Medidor geral', 'Outra'])).toEqual([
      'deviceExternalId',
      'code',
      'condominiumName',
      'block',
      'unit',
      'mainMeter',
      undefined,
    ]);
    expect(mapHeader(['device_id', 'nome_do_grupo', 'unidade_consumidora'])).toEqual(['deviceExternalId', 'condominiumName', 'unit']);
  });

  it('converte as linhas e usa o condomínio escolhido quando falta a coluna', () => {
    const sheet = parseCsv('dispositivo;unidade;tipo;geral\n128432;101;Água;\n128433;;agua;sim\n');
    const { rows, problems, hasCondoColumn } = rowsFromSheet(sheet, { condominiumId: 'c1' });
    expect(problems).toEqual([]);
    expect(hasCondoColumn).toBe(false);
    expect(rows).toEqual([
      { deviceExternalId: '128432', unit: '101', utility: 'water', condominiumId: 'c1' },
      { deviceExternalId: '128433', utility: 'water', mainMeter: true, condominiumId: 'c1' },
    ]);
  });

  it('avisa quando não há coluna para achar o medidor', () => {
    expect(rowsFromSheet([['condominio', 'unidade'], ['X', '1']]).problems).toHaveLength(1);
  });

  it('CSV com aspas, vírgula e ida e volta', () => {
    expect(parseCsv('a,b\n"x, y","z ""q"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'z "q"'],
    ]);
    expect(parseCsv(toCsv([['nome', 'unidade'], ['Apto 1; A', '1']]))).toEqual([
      ['nome', 'unidade'],
      ['Apto 1; A', '1'],
    ]);
  });

  it('palpite de unidade pelo nome do dispositivo', () => {
    expect(guessUnit('Apto 101 - Bloco A')).toEqual({ block: 'Bloco A', unit: '101' });
    expect(guessUnit('BL B AP 202')).toEqual({ block: 'Bloco B', unit: '202' });
    expect(guessUnit('Torre 2 Apto 34')).toEqual({ block: 'Torre 2', unit: '34' });
    expect(guessUnit('304')).toEqual({ block: '', unit: '304' });
    expect(guessUnit('Hidrômetro Rua das Palmeiras, 45')).toEqual({ block: '', unit: '' });
  });
});

// xlsx mínimo (gerado na hora): zip "store" com workbook, rels, sharedStrings e sheet1
function zipStore(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (b: Uint8Array) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  for (const [name, text] of Object.entries(files)) {
    const data = enc.encode(text);
    const nm = enc.encode(name);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint32(14, crc32(data), true);
    lh.setUint32(18, data.length, true);
    lh.setUint32(22, data.length, true);
    lh.setUint16(26, nm.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint32(16, crc32(data), true);
    ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true);
    ch.setUint16(28, nm.length, true);
    ch.setUint32(42, offset, true);
    parts.push(new Uint8Array(lh.buffer), nm, data);
    central.push(new Uint8Array(ch.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const cdSize = central.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let p = 0;
  for (const b of all) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

describe('leitura de .xlsx', () => {
  it('lê a primeira aba com textos compartilhados, inline e números', async () => {
    const buf = zipStore({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Medidores" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>dispositivo</t></si><si><t>condomínio</t></si><si><r><t>East Side </t></r><r><t>Méier</t></r></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><v>128432</v></c><c r="B2" t="s"><v>2</v></c></row>' +
        '<row r="3"><c r="A3"><v>128433.0</v></c><c r="C3" t="inlineStr"><is><t>A &amp; B</t></is></c></row></sheetData></worksheet>',
    });
    expect(await readXlsx(buf)).toEqual([
      ['dispositivo', 'condomínio'],
      ['128432', 'East Side Méier'],
      ['128433', '', 'A & B'],
    ]);
  });
});
