import type { BillingTemplate, ExportColumn, ExportColumnDef } from './billing';
import { headerRowIndex } from './connector';
import { decodeText, readSheet, separatorOf } from './sheet';

/** Só a parte do modelo que descreve o arquivo da administradora. */
export type ExportSettings = Pick<BillingTemplate, 'exportName' | 'exportFormat' | 'exportSeparator' | 'exportHeader' | 'exportDecimal' | 'exportVolumeDigits' | 'exportEncoding' | 'exportIntro' | 'exportColumns'>;

const WIDTH = 12;

/**
 * Formatos com descrição pública. Só entram aqui os que têm fonte; os demais sistemas não publicam
 * o layout e são montados pelo arquivo-modelo que o próprio sistema gera.
 */
export const READY_FORMATS: { name: string; note: string; settings: ExportSettings }[] = [
  {
    name: 'Condomob',
    note: 'Montado pela descrição pública do sistema e ainda não testado nele. Importe primeiro poucas unidades e confira as casas decimais.',
    settings: {
      exportName: 'Condomob',
      exportFormat: 'txt',
      exportSeparator: ',',
      exportHeader: true,
      exportDecimal: '.',
      exportVolumeDigits: 3,
      exportEncoding: 'auto',
      exportIntro: [],
      exportColumns: [
        { key: 'unidade', title: 'UNIDADE', width: WIDTH },
        { key: 'bloco', title: 'BLOCO', width: WIDTH },
        { key: 'mes', title: 'MÊS', width: 2 },
        { key: 'ano', title: 'ANO', width: 4 },
        { key: 'consumo', title: 'CONSUMO', width: WIDTH },
        { key: 'leitura_final', title: 'LEITURA', width: WIDTH },
      ],
    },
  },
];

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/³/g, '3')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Do mais específico para o mais geral: a primeira regra que servir vence. */
const RULES: [RegExp, ExportColumn][] = [
  [/\bdata\b.*\bleitura\b.*\b(anterior|inicial)\b|\bdata\b.*\b(anterior|inicial)\b.*\bleitura\b/, 'data_leitura_inicial'],
  [/\bdata\b.*\bleitura\b/, 'data_leitura_final'],
  [/\b(leitura|lei|leit)\b.*\b(anterior|ant|inicial)\b|^anterior$/, 'leitura_inicial'],
  [/\bleituras?\b|\bleit\b|^atual$/, 'leitura_final'],
  [/\b(cod|codigo|id)\b.*\b(condominio|cond|empreendimento)\b/, 'codigo_condominio'],
  [/\b(cod|codigo|id)\b.*\b(unidade|unid|apto|apartamento|economia|imovel)\b/, 'codigo_unidade'],
  [/\b(vencimento|venc|vcto|vencto)\b/, 'vencimento'],
  [/\b(valor|vlr|vl)\b.*\bconsumo\b/, 'valor_consumo'],
  [/\b(valor|vlr|vl)\b.*\b(diferenca|rateio|area comum)\b/, 'valor_diferenca'],
  [/\btaxa\b/, 'taxa'],
  [/\b(ajuste|desconto|acrescimo)s?\b/, 'ajuste'],
  [/\b(valor|vlr|vl|total)\b/, 'valor'],
  [/\b(consumo|m3|volume|gasto)\b/, 'consumo'],
  [/\b(referencia|competencia|mes ano|mes ref|ref)\b/, 'referencia'],
  [/^mes\b/, 'mes'],
  [/^(ano|exercicio)\b/, 'ano'],
  [/\b(medidor|hidrometro|relogio|serie)\b/, 'medidor'],
  [/\b(bloco|bl|torre|quadra)\b/, 'bloco'],
  [/\b(responsavel|morador|condomino|proprietario|inquilino|sacado|nome)\b(?!.*condominio)/, 'responsavel'],
  [/\b(unidade|unid|apto|apartamento|lote|casa|sala|economia)\b/, 'unidade'],
  [/\b(condominio|empreendimento)\b/, 'condominio'],
  [/\b(descricao|historico|complemento|observacao)\b/, 'descricao'],
  [/\b(servico|utilidade)\b/, 'servico'],
];

/** Campo do SigmaPi que combina com o nome da coluna; null = nenhum. */
export const guessColumn = (title: string): ExportColumn | null => RULES.find(([re]) => re.test(norm(title)))?.[1] ?? null;

/** Colunas do arquivo-modelo, com o nome exato e a ordem dele. O que não foi reconhecido fica vazio. */
export function columnsFromHeader(header: string[]): ExportColumnDef[] {
  const used = new Set<ExportColumn>();
  return header.map((title) => {
    const key = guessColumn(title);
    // Dois nomes para o mesmo campo: o segundo fica para a pessoa escolher.
    if (!key || used.has(key)) return { key: 'texto', title, text: '', width: WIDTH };
    used.add(key);
    return { key, title, width: WIDTH };
  });
}

const MONEY: ExportColumn[] = ['valor', 'valor_consumo', 'valor_diferenca', 'taxa', 'consumo', 'leitura_inicial', 'leitura_final'];

/** Lê o arquivo-modelo gerado pelo sistema da administradora e monta o formato igual. */
export async function formatFromFile(file: File): Promise<ExportSettings> {
  const rows = await readSheet(file);
  const at = headerRowIndex(rows);
  const header = [...(rows[at] ?? [])];
  while (header.length && !header[header.length - 1]) header.pop();
  if (header.length < 2) throw new Error('Não consegui separar as colunas deste arquivo. Se ele for de posição fixa, escolha esse formato e monte as colunas aqui.');
  if (header.length > 60) throw new Error('O arquivo tem mais de 60 colunas');
  if (at > 10) throw new Error('O arquivo tem linhas demais antes do cabeçalho');
  if (header.some((h) => h.length > 100)) throw new Error('A primeira linha não parece ser o nome das colunas');

  const head = new Uint8Array(await file.slice(0, 200_000).arrayBuffer());
  const excel = head[0] === 0x50 && head[1] === 0x4b;
  const bom = head[0] === 0xef && head[1] === 0xbb;
  const sep = excel ? ';' : separatorOf(decodeText(head));
  const invalidUtf8 = !excel && new TextDecoder('utf-8').decode(await file.arrayBuffer()).includes('\uFFFD');
  const columns = columnsFromHeader(header);
  const samples = rows.slice(at + 1, at + 200).flatMap((r) => r.filter((v, i) => v && columns[i] && MONEY.includes(columns[i].key)));
  const point = samples.some((v) => /\d\.\d{1,3}$/.test(v)) && !samples.some((v) => /,\d+$/.test(v));
  const comma = samples.some((v) => /,\d+$/.test(v));
  return {
    exportName: file.name.replace(/\.[^.]+$/, '').slice(0, 60),
    exportFormat: excel ? 'xlsx' : /\.txt$/i.test(file.name) ? 'txt' : 'csv',
    exportSeparator: sep === '\t' ? 'tab' : sep,
    exportHeader: true,
    // Sem exemplo no arquivo: ponto quando a vírgula já separa as colunas.
    exportDecimal: point || (!comma && sep === ',') ? '.' : ',',
    exportVolumeDigits: 3,
    exportEncoding: excel || bom ? 'auto' : invalidUtf8 ? 'latin1' : 'utf8',
    exportIntro: rows.slice(0, at).map((r) => r.slice(0, 60).map((c) => c.slice(0, 200))),
    exportColumns: columns,
  };
}
