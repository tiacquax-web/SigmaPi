import { describe, expect, it } from 'vitest';
import { columnsFromHeader, formatFromFile, guessColumn } from './exportFormat';
import { parseCsv } from './sheet';

describe('formato da administradora pelo arquivo-modelo', () => {
  it('reconhece nomes comuns de coluna', () => {
    const expected: Record<string, string | null> = {
      'Leitura Anterior': 'leitura_inicial', 'LEITURA': 'leitura_final', 'Data da leitura': 'data_leitura_final', 'Cód. Unidade': 'codigo_unidade', 'Apto': 'unidade',
      'Consumo (m³)': 'consumo', 'Valor Consumo': 'valor_consumo', 'Valor (R$)': 'valor', 'MÊS': 'mes', 'Mês/Ano': 'referencia', 'Competência': 'referencia', 'Nº Hidrômetro': 'medidor',
      'Nome do Condomínio': 'condominio', 'Nome': 'responsavel', 'Dt. Vencimento': 'vencimento', 'Conta contábil': null,
    };
    for (const [title, key] of Object.entries(expected)) expect([title, guessColumn(title)]).toEqual([title, key]);
  });
  it('mantém nome e ordem, e deixa em branco o que não conhece ou repete', () => {
    expect(columnsFromHeader(['Conta', 'Unidade', 'Valor', 'Valor total']).map((c) => [c.title, c.key])).toEqual([['Conta', 'texto'], ['Unidade', 'unidade'], ['Valor', 'valor'], ['Valor total', 'texto']]);
  });
  it('lê CSV com título, separador, decimal e codificação', async () => {
    const latin = Uint8Array.from('Composição\r\nUnidade;Mês;Valor\r\n101;11;12,50\r\n', (c) => c.charCodeAt(0));
    const f = await formatFromFile(new File([latin], 'modelo.csv'));
    expect(f).toMatchObject({ exportName: 'modelo', exportFormat: 'csv', exportSeparator: ';', exportDecimal: ',', exportEncoding: 'latin1', exportIntro: [['Composição']] });
    expect(f.exportColumns.map((c) => c.key)).toEqual(['unidade', 'mes', 'valor']);
    expect(await formatFromFile(new File(['UNIDADE|VALOR\n1|12.50\n'], 'm.txt'))).toMatchObject({ exportFormat: 'txt', exportSeparator: '|', exportDecimal: '.', exportEncoding: 'utf8' });
    await expect(formatFromFile(new File(['0001010000123\n'], 'm.txt'))).rejects.toThrow(/posição fixa/);
  });
  it('separador vertical não atrapalha os outros CSV', () => {
    expect(parseCsv('a;b\n1|2;3')).toEqual([['a', 'b'], ['1|2', '3']]);
  });
});
