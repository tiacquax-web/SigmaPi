/** Planilha de medidores → linhas da associação em lote (POST /admin/meters/assign). */

export interface MeterAssignRow {
  meterId?: string;
  deviceId?: string;
  deviceExternalId?: string;
  code?: string;
  name?: string;
  utility?: 'water' | 'energy' | 'gas';
  condominiumId?: string | null;
  condominiumName?: string;
  block?: string;
  unit?: string;
  mainMeter?: boolean;
}

export interface MeterAssignResult {
  dryRun: boolean;
  created: number;
  updated: number;
  unchanged: number;
  errors: number;
  condosCreated: number;
  unitsCreated: number;
  rows: {
    line: number;
    status: 'create' | 'update' | 'unchanged' | 'error';
    message?: string;
    meterCode?: string;
    meterName?: string;
    condominium?: string | null;
    unit?: string | null;
    newCondominium?: boolean;
    newUnit?: boolean;
  }[];
}

export const TEMPLATE_HEADER = ['dispositivo', 'codigo', 'nome', 'tipo', 'condominio', 'bloco', 'unidade', 'medidor_geral'];

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-.º°]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const ALIASES: Record<keyof Omit<MeterAssignRow, 'meterId' | 'deviceId' | 'condominiumId'>, string[]> = {
  deviceExternalId: ['dispositivo', 'id dispositivo', 'id do dispositivo', 'device id', 'device', 'id na integracao', 'id integracao'],
  code: ['codigo', 'cod', 'numero de serie', 'n de serie', 'no de serie', 'serie', 'serial', 'serial number', 'code', 'matricula'],
  name: ['nome', 'name', 'nome do medidor', 'nome do dispositivo', 'descricao'],
  utility: ['tipo', 'utilidade', 'servico'],
  condominiumName: ['condominio', 'grupo', 'nome do grupo', 'cliente', 'empreendimento'],
  block: ['bloco', 'torre', 'bloco torre'],
  unit: ['unidade', 'apto', 'apartamento', 'unidade consumidora', 'casa', 'sala', 'loja'],
  mainMeter: ['medidor geral', 'geral', 'principal', 'medidor principal'],
};

/** Coluna da planilha → campo (ou undefined se a coluna não é reconhecida). */
export function mapHeader(header: string[]): (keyof MeterAssignRow | undefined)[] {
  const used = new Set<string>();
  return header.map((h) => {
    const n = norm(h);
    const field = (Object.keys(ALIASES) as (keyof typeof ALIASES)[]).find((f) => !used.has(f) && ALIASES[f].includes(n));
    if (field) used.add(field);
    return field;
  });
}

function utilityOf(v: string): MeterAssignRow['utility'] | undefined {
  const n = norm(v);
  if (!n) return undefined;
  if (/^(agua|water|hidrometro|h2o)/.test(n)) return 'water';
  if (/^(energia|energy|eletric|luz|kwh)/.test(n)) return 'energy';
  if (/^(gas)/.test(n)) return 'gas';
  return undefined;
}

const yes = (v: string) => /^(s|sim|x|1|true|yes|y|verdadeiro)$/.test(norm(v));

/** Converte as linhas lidas da planilha. `defaults` preenche o condomínio quando a planilha não tem a coluna. */
export function rowsFromSheet(sheet: string[][], defaults: { condominiumId?: string } = {}) {
  const [header = [], ...body] = sheet;
  const fields = mapHeader(header);
  const problems: string[] = [];
  if (!fields.includes('deviceExternalId') && !fields.includes('code')) {
    problems.push('A planilha precisa de uma coluna "dispositivo" (id na integração) ou "codigo" (nº de série).');
  }
  const ignored = header.filter((h, i) => h && !fields[i]);
  const rows: MeterAssignRow[] = body.map((cells) => {
    const r: MeterAssignRow = {};
    fields.forEach((f, i) => {
      const v = (cells[i] ?? '').trim();
      if (!f || !v) return;
      if (f === 'utility') r.utility = utilityOf(v);
      else if (f === 'mainMeter') r.mainMeter = yes(v);
      else (r as Record<string, string>)[f] = v;
    });
    if (!r.condominiumName && defaults.condominiumId) r.condominiumId = defaults.condominiumId;
    return r;
  });
  return { rows, problems, ignored, hasCondoColumn: fields.includes('condominiumName') };
}

/**
 * Palpite de unidade a partir do nome do dispositivo: "Apto 101 - Bloco A", "BL A AP 101",
 * "Unidade 34". Sem nada reconhecível devolve vazio (o servidor usa o nome do medidor).
 */
export function guessUnit(name: string): { block: string; unit: string } {
  const s = name.trim();
  const bm = s.match(/\b(bloco|bl|torre|tr)\.?\s*([A-Z0-9]{1,4})\b/i);
  const block = bm ? `${/^t/i.test(bm[1]) ? 'Torre' : 'Bloco'} ${bm[2].toUpperCase()}` : '';
  const unit = s.match(/\b(?:apto\.?|apt\.?|ap\.?|apartamento|unidade|casa|loja|sala|un\.?)\s*([A-Z]?\d{1,5}[A-Z]?)\b/i)?.[1];
  if (unit) return { block, unit };
  if (/^\d{1,5}[A-Z]?$/i.test(s)) return { block: '', unit: s };
  return { block: '', unit: '' };
}
