import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { History, ArrowLeft, BellPlus, ListPlus, Droplets, Download, Home, Link2, Mail, Pencil, Plus, Send, Settings, Trash2, TriangleAlert, Unlink, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { CondoBrandTab } from '../components/CondoBrandTab';
import { ExportButtons } from '../components/ExportButtons';
import { RankBars } from '../components/charts';
import { Tank } from '../components/Tank';
import { AddDevicesModal } from '../components/MeterBulk';
import { ManualReadingsModal } from '../components/ManualReadings';
import { initialPeriod, PeriodPicker, PeriodState, resolvePeriod } from '../components/PeriodPicker';
import { ResidentsTab } from '../components/ResidentsTab';
import { BillingTab } from '../components/billing/BillingTab';
import { AlertStatusBadge, Card, Empty, ErrorBox, Field, Modal, PageHeader, Segmented, SeverityBadge, Spinner, StatTile, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, alertTopicsLabel, contactRoleLabel, dateTime, liters, pct, notificationKindLabel, num, periodStatusHelp, periodStatusLabel, utilityLabel } from '../lib/format';
import { DEFAULT_CONDO_SETTINGS } from '../lib/types';
import type { AlertRule, CondoAlert, CondoConsumption, CondoContact, CondoSettings, Condominium, ContactAlertTopics, ContactRole, DigestSection, Meter, NotificationEntry, Reservoir, Unit } from '../lib/types';
import { useReservoirs } from '../lib/queries';
import { rateioChecks, rateioIssueHelp, rateioIssueLabel, unitName } from '../lib/rateioCheck';
import type { RateioCheckItem, RateioIssue } from '../lib/rateioCheck';
import { tankPropsOf } from '../lib/reservoir';
import { PATTERN_TEMPLATE, RESERVOIR_TEMPLATES, RuleForm, ruleText, scopeText } from './Rules';
import { BandPill, ReservoirForm } from './Reservoirs';
import { CondoForm, UNIT_NOTIF } from './Condominiums';

type Tab = 'consumo' | 'cobranca' | 'unidades' | 'moradores' | 'reservatorios' | 'responsaveis' | 'alertas' | 'personalizar' | 'marca' | 'envios';

const unitOf = (u: string) => (u === 'm3' ? 'm³' : u);

export function CondoDetailPage({ restrictedId }: { restrictedId?: string }) {
  const params = useParams();
  const id = restrictedId ?? params.id!;
  const { can, user } = useAuth();
  const toast = useToast();
  const [search] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => (search.get('aba') as Tab | null) ?? 'consumo');
  const [editing, setEditing] = useState(false);
  const { data: condo, isLoading, error } = useQuery({ queryKey: ['condo', id], queryFn: () => api.get<Condominium>(`/admin/condominiums/${id}`) });
  const units = useQuery({ queryKey: ['condo-units', id], queryFn: () => api.get<Unit[]>(`/admin/condominiums/${id}/units`) });
  const reservoirs = useQuery({ queryKey: ['condo-reservoirs', id], queryFn: () => api.get<Reservoir[]>(`/admin/condominiums/${id}/reservoirs`), refetchInterval: 60_000 });
  const alerts = useQuery({ queryKey: ['condo-alerts', id], queryFn: () => api.get<CondoAlert[]>(`/admin/condominiums/${id}/alerts`), refetchInterval: 30_000 });
  const qc = useQueryClient();
  const digest = useMutation({
    mutationFn: () => api.post<{ emails: { to: string; status: string }[]; webhookEvents: number }>(`/admin/condominiums/${id}/digest/send`),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['condo-log', id] });
      const sent = r.emails.filter((e) => e.status === 'sent').length;
      toast(r.emails.length ? `Resumo: ${sent} de ${r.emails.length} e-mails enviados` : 'Resumo gerado. Nenhum responsável marcado para receber por e-mail.');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  if (isLoading) return <Spinner />;
  if (error || !condo) return <ErrorBox error={error} />;
  const openAlerts = (alerts.data ?? []).filter((a) => a.status !== 'resolved');
  const meterCount = (units.data ?? []).reduce((n, u) => n + u.meters.length, 0);
  const reservoirAttention = (reservoirs.data ?? []).filter((r) => ['critical', 'low', 'high', 'overflow'].includes(r.state?.band ?? '')).length;

  return (
    <>
      {!restrictedId && (
        <Link to={user?.condominiumId ? '/' : '/condominios'} className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink">
          <ArrowLeft size={14} /> Condomínios
        </Link>
      )}
      <PageHeader
        title={condo.name}
        subtitle={[condo.address, condo.city, condo.externalCode && `Código ${condo.externalCode}`].filter(Boolean).join(' · ') || undefined}
        actions={
          can('admin') && (
            <>
              <button className="btn" disabled={digest.isPending} onClick={() => digest.mutate()} title="Envia agora o resumo do dia anterior para os responsáveis e para o seu sistema">
                <Send size={15} /> Enviar resumo agora
              </button>
              <Link className="btn" to={`/alteracoes?condominio=${id}`} title="Quem alterou o quê neste condomínio">
                <History size={15} /> Alterações
              </Link>
              <button className="btn" onClick={() => setEditing(true)}>
                <Settings size={15} /> Configurações
              </button>
            </>
          )
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Unidades" value={units.data?.length ?? '—'} icon={<Home size={16} />} />
        <StatTile label="Medidores vinculados" value={meterCount} />
        <StatTile
          label="Reservatórios"
          value={reservoirs.data?.length ?? '—'}
          icon={<Droplets size={16} />}
          tone={reservoirAttention ? 'warning' : undefined}
          hint={reservoirAttention ? `${reservoirAttention} fora da faixa normal` : undefined}
        />
        <StatTile label="Alertas em aberto" value={openAlerts.length} tone={openAlerts.length ? 'critical' : undefined} icon={<TriangleAlert size={16} />} />
        <StatTile label="Avisos para as unidades" value={<span className="text-base">{UNIT_NOTIF[condo.unitNotifications].label}</span>} hint={condo.digestEnabled ? 'Resumo diário ligado' : 'Resumo diário desligado'} />
      </div>
      <div className="mb-4 overflow-x-auto">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'consumo', label: 'Consumo e rateio' },
            { value: 'cobranca', label: 'Cobrança' },
            { value: 'unidades', label: `Unidades (${units.data?.length ?? 0})` },
            ...(can('operator') ? [{ value: 'moradores' as const, label: 'Moradores' }] : []),
            { value: 'reservatorios', label: `Reservatórios (${reservoirs.data?.length ?? 0})` },
            { value: 'responsaveis', label: 'Responsáveis' },
            { value: 'alertas', label: `Alertas${openAlerts.length ? ` (${openAlerts.length})` : ''}` },
            { value: 'personalizar', label: 'Ajustes e alertas' },
            ...(can('admin') ? [{ value: 'marca' as const, label: 'Marca e dados' }] : []),
            { value: 'envios', label: 'Histórico de envios' },
          ]}
        />
      </div>
      {tab === 'consumo' && <ConsumptionTab condo={condo} />}
      {tab === 'cobranca' && <BillingTab condo={condo} />}
      {tab === 'unidades' && <UnitsTab condo={condo} units={units.data} loading={units.isLoading} />}
      {tab === 'moradores' && can('operator') && <ResidentsTab condo={condo} />}
      {tab === 'reservatorios' && <ReservoirsTab condo={condo} reservoirs={reservoirs.data} loading={reservoirs.isLoading} />}
      {tab === 'responsaveis' && <ContactsTab condoId={id} />}
      {tab === 'alertas' && <AlertsTab alerts={alerts.data} loading={alerts.isLoading} />}
      {tab === 'personalizar' && <CustomizeTab condo={condo} units={units.data ?? []} reservoirs={reservoirs.data ?? []} />}
      {tab === 'marca' && can('admin') && <CondoBrandTab condo={condo} />}
      {tab === 'envios' && <LogTab condoId={id} />}
      {editing && <CondoForm c={condo} onClose={() => setEditing(false)} />}
    </>
  );
}

// ---------------------------------------------------------------- consumo e rateio
function ConsumptionTab({ condo }: { condo: Condominium }) {
  const [period, setPeriod] = useState<PeriodState>(initialPeriod);
  const { can, user } = useAuth();
  const [adjusting, setAdjusting] = useState(false);
  const [checking, setChecking] = useState(false);
  // Só a administração da empresa (não síndicos nem usuários restritos a um condomínio).
  const canAdjust = can('admin') && !user?.condominiumId;
  const toast = useToast();
  const navigate = useNavigate();
  const r = resolvePeriod(period, condo.billingDay);
  const q = { from: r.from.toISOString(), to: r.to.toISOString() };
  const { data, isLoading, error } = useQuery({
    queryKey: ['condo-consumption', condo.id, q.from.slice(0, 13), q.to.slice(0, 13)],
    queryFn: () => api.get<CondoConsumption>(`/admin/condominiums/${condo.id}/consumption`, q),
  });
  const send = useMutation({
    mutationFn: () => api.post<{ emails: { to: string; status: string }[] }>(`/admin/condominiums/${condo.id}/consumption/send`, q),
    onSuccess: (res) =>
      toast(res.emails.length ? `Relatório: ${res.emails.filter((e) => e.status === 'sent').length} de ${res.emails.length} e-mails enviados` : 'Relatório enviado ao seu sistema. Nenhum responsável marcado para receber por e-mail.'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const rows = data?.rows ?? [];
  const issues = rateioChecks(rows);
  const water = rows.filter((x) => x.tipo === 'water' && x.consumo !== null && !x.medidor_geral).sort((a, b) => (b.consumo ?? 0) - (a.consumo ?? 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker value={period} onChange={setPeriod} billingDay={condo.billingDay} />
        <div className="flex flex-wrap gap-2">
          <ExportButtons path={`/admin/condominiums/${condo.id}/consumption`} query={q} filename={`consumo-${condo.name}`} disabled={!rows.length} />
          {canAdjust && rows.length > 0 && (
            <button className="btn" onClick={() => setAdjusting(true)} title="Informar leituras à mão ou por planilha (só administração)">
              <Pencil size={15} /> Ajustar leituras
            </button>
          )}
          {can('admin') && (
            <button className="btn btn-primary" disabled={send.isPending} onClick={() => send.mutate()} title="Envia o relatório em PDF e Excel aos responsáveis por e-mail e ao seu sistema por webhook">
              <Mail size={15} /> Enviar aos responsáveis
            </button>
          )}
        </div>
      </div>
      {checking && (
        <RateioCheckModal
          condoName={condo.name}
          items={issues}
          canAdjust={canAdjust}
          onAdjust={() => {
            setChecking(false);
            setAdjusting(true);
          }}
          onClose={() => setChecking(false)}
        />
      )}
      {adjusting && <ManualReadingsModal condoId={condo.id} condoName={condo.name} rows={rows} defaultTime={q.from} onClose={() => setAdjusting(false)} />}
      {error && <ErrorBox error={error} />}
      {isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <Card>
          <Empty icon={<Home size={28} />} title="Nenhum medidor vinculado às unidades">
            Vincule os medidores na aba Unidades para ver o consumo de cada uma.
          </Empty>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {data!.totals.map((t) => (
              <StatTile key={t.tipo + t.unidade} label={`Total de ${(utilityLabel as Record<string, string>)[t.tipo]?.toLowerCase() ?? t.tipo} das unidades`} value={num(t.total, 3)} unit={unitOf(t.unidade)} />
            ))}
            {data!.mainTotals.map((t) => (
              <StatTile key={`geral-${t.tipo}${t.unidade}`} label={`Medidor geral de ${(utilityLabel as Record<string, string>)[t.tipo]?.toLowerCase() ?? t.tipo}`} value={num(t.total, 3)} unit={unitOf(t.unidade)} hint="Não entra na soma das unidades" />
            ))}
            {issues.length > 0 && (
              <StatTile
                label="Para conferir antes do rateio"
                value={issues.length}
                tone="warning"
                icon={<TriangleAlert size={16} />}
                onClick={() => setChecking(true)}
                hint={
                  <>
                    Medidores sem leitura, com leitura final menor que a inicial ou com consumo muito acima dos outros.{' '}
                    <span className="font-medium text-accent">Ver a lista →</span>
                  </>
                }
              />
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
            <Card title="Leituras e consumo por unidade" bodyClass="overflow-x-auto p-0">
              <table className="table">
                <thead>
                  <tr>
                    <th>Unidade</th>
                    <th>Medidor</th>
                    <th className="text-right">Leitura inicial</th>
                    <th className="text-right">Leitura final</th>
                    <th className="text-right">Consumo</th>
                    <th className="text-right">% do total</th>
                    <th>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.unitId + x.medidor} className="cursor-pointer" onClick={() => navigate(`/unidades/${x.unitId}`)}>
                      <td>
                        <div className="font-medium">{x.bloco ? `${x.bloco} · ${x.unidade}` : x.unidade}</div>
                        {x.responsavel && <div className="text-xs text-ink-3">{x.responsavel}</div>}
                      </td>
                      <td className="whitespace-nowrap text-ink-2">
                        {x.medidor}
                        {x.medidor_geral && <div className="text-xs text-ink-3">Medidor geral</div>}
                        {x.trocas?.map((s) => (
                          <div key={s.data} className="text-xs text-accent" title={`${s.medidor_retirado} saiu com ${num(s.leitura_retirada, 3)}; ${s.medidor_instalado} entrou com ${num(s.leitura_instalacao, 3)}`}>
                            Trocado em {dateTime(s.data)}
                          </div>
                        ))}
                      </td>
                      <td className="tabular text-right">
                        {num(x.leitura_inicial, 3)}
                        <div className="whitespace-nowrap text-[11px] text-ink-3">{dateTime(x.data_leitura_inicial)}</div>
                      </td>
                      <td className="tabular text-right">
                        {num(x.leitura_final, 3)}
                        <div className="whitespace-nowrap text-[11px] text-ink-3">{dateTime(x.data_leitura_final)}</div>
                      </td>
                      <td className="tabular text-right font-medium">
                        {num(x.consumo, 3)} <span className="text-xs font-normal text-ink-3">{unitOf(x.unidade_medida)}</span>
                      </td>
                      <td className="tabular text-right">{x.participacao_pct === null ? '—' : `${num(x.participacao_pct, 1)}%`}</td>
                      <td title={periodStatusHelp[x.situacao]}>
                        <span className={clsx('text-xs font-medium', x.situacao === 'ok' ? 'text-good' : 'text-warning')}>{periodStatusLabel[x.situacao]}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card title="Quem mais consumiu (água)">
              {water.length ? (
                <RankBars unit="m³" digits={3} items={water.slice(0, 10).map((x) => ({ label: x.bloco ? `${x.bloco} · ${x.unidade}` : x.unidade, value: x.consumo ?? 0, sub: x.participacao_pct === null ? undefined : `${num(x.participacao_pct, 1)}%` }))} />
              ) : (
                <div className="text-sm text-ink-3">Sem consumo de água no período.</div>
              )}
            </Card>
          </div>
          <p className="text-xs text-ink-3">
            Leitura inicial é a última leitura até o início do período; leitura final é a última até o fim. O consumo é a diferença, já com o multiplicador do medidor; se o medidor foi trocado no período, soma o antigo e o novo. O Excel e o PDF saem com a marca do condomínio.
          </p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- unidades
function RateioCheckModal({ condoName, items, canAdjust, onAdjust, onClose }: { condoName: string; items: RateioCheckItem[]; canAdjust: boolean; onAdjust: () => void; onClose: () => void }) {
  const [filter, setFilter] = useState<'all' | RateioIssue>('all');
  const count = (k: RateioIssue) => items.filter((x) => x.issue === k).length;
  const kinds = (['fora_do_padrao', 'virada', 'sem_leituras'] as RateioIssue[]).filter((k) => count(k) > 0);
  const shown = filter === 'all' ? items : items.filter((x) => x.issue === filter);

  const exportCsv = () => {
    const esc = (v: unknown) => {
      const t = v === null || v === undefined ? '' : String(v);
      return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const dec = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));
    const lines = [
      ['bloco', 'unidade', 'medidor', 'aviso', 'leitura_inicial', 'data_leitura_inicial', 'leitura_final', 'data_leitura_final', 'consumo', 'unidade_medida'].join(';'),
      ...shown.map(({ row: r, issue }) =>
        [r.bloco, r.unidade, r.medidor, rateioIssueLabel[issue], dec(r.leitura_inicial), dateTime(r.data_leitura_inicial), dec(r.leitura_final), dateTime(r.data_leitura_final), dec(r.consumo), unitOf(r.unidade_medida)].map(esc).join(';'),
      ),
    ];
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `conferir-rateio-${condoName}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Modal
      title={`Para conferir antes do rateio (${items.length})`}
      open
      wide="xl"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={exportCsv}>
            <Download size={15} /> Baixar esta lista
          </button>
          {canAdjust && (
            <button className="btn btn-primary" onClick={onAdjust}>
              <Pencil size={15} /> Ajustar leituras
            </button>
          )}
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[{ value: 'all' as const, label: `Todos (${items.length})` }, ...kinds.map((k) => ({ value: k, label: `${rateioIssueLabel[k]} (${count(k)})` }))]}
        />
      </div>
      {filter !== 'all' && <p className="mb-3 text-xs text-ink-2">{rateioIssueHelp[filter]}</p>}
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Unidade</th>
              <th>Medidor</th>
              <th>Aviso</th>
              <th className="text-right">Leitura inicial</th>
              <th className="text-right">Leitura final</th>
              <th className="text-right">Consumo</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map(({ row: x, issue }) => (
              <tr key={x.unitId + x.medidor}>
                <td>
                  <div className="font-medium">{unitName(x)}</div>
                  {x.responsavel && <div className="text-xs text-ink-3">{x.responsavel}</div>}
                </td>
                <td className="whitespace-nowrap text-ink-2">{x.medidor}</td>
                <td title={rateioIssueHelp[issue]}>
                  <span className={clsx('text-xs font-medium', issue === 'sem_leituras' ? 'text-ink-2' : 'text-warning')}>{rateioIssueLabel[issue]}</span>
                </td>
                <td className="tabular text-right">
                  {num(x.leitura_inicial, 3)}
                  <div className="whitespace-nowrap text-[11px] text-ink-3">{dateTime(x.data_leitura_inicial)}</div>
                </td>
                <td className="tabular text-right">
                  {num(x.leitura_final, 3)}
                  <div className="whitespace-nowrap text-[11px] text-ink-3">{dateTime(x.data_leitura_final)}</div>
                </td>
                <td className="tabular text-right font-medium">
                  {num(x.consumo, 3)} <span className="text-xs font-normal text-ink-3">{unitOf(x.unidade_medida)}</span>
                </td>
                <td className="text-right">
                  <Link className="whitespace-nowrap text-xs font-medium text-accent hover:underline" to={`/unidades/${x.unitId}`} target="_blank" rel="noreferrer">
                    Abrir unidade
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-3">Passe o mouse sobre o aviso para ver o que costuma causar. "Abrir unidade" abre em outra aba, para você não perder esta lista.</p>
    </Modal>
  );
}

function UnitsTab({ condo, units, loading }: { condo: Condominium; units?: Unit[]; loading: boolean }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<Partial<Unit> | null>(null);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const utility = useMutation({
    mutationFn: (u: string) => api.post<{ updated: number; fixed: string | null }>(`/admin/condominiums/${condo.id}/meters/utility`, { utility: u }),
    onSuccess: (r, u) => {
      toast(
        r.fixed
          ? `Todos os medidores deste condomínio são de ${(utilityLabel as Record<string, string>)[u]?.toLowerCase() ?? u} (${r.updated} agora e os que entrarem depois)`
          : 'Tipo livre: cada medidor mantém o seu',
      );
      void qc.invalidateQueries();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const fixedLabel = condo.meterUtility ? (utilityLabel as Record<string, string>)[condo.meterUtility] : null;
  return (
    <Card
      title="Unidades"
      bodyClass="overflow-x-auto p-0"
      actions={
        can('admin') && (
          <div className="flex gap-2">
            <select
              className="input w-auto"
              value=""
              disabled={utility.isPending}
              title={
                fixedLabel
                  ? `Todos os medidores deste condomínio são de ${fixedLabel.toLowerCase()}, inclusive os que entrarem depois por planilha ou integração`
                  : 'Define o tipo de todos os medidores deste condomínio, inclusive os que entrarem depois'
              }
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                const msg =
                  v === 'mixed'
                    ? 'Deixar cada medidor com o próprio tipo (sem tipo fixo no condomínio)?'
                    : `Marcar todos os medidores deste condomínio como ${(utilityLabel as Record<string, string>)[v]?.toLowerCase()}? Os que entrarem depois também ficam assim.`;
                if (confirm(msg)) utility.mutate(v);
              }}
            >
              <option value="">{fixedLabel ? `Medidores: ${fixedLabel.toLowerCase()} (fixo)` : 'Tipo dos medidores…'}</option>
              <option value="water">Todos de água</option>
              <option value="gas">Todos de gás</option>
              <option value="energy">Todos de energia</option>
              {condo.meterUtility && <option value="mixed">Cada medidor com o seu tipo</option>}
            </select>
            <button className="btn" onClick={() => setAdding(true)}>
              <ListPlus size={15} /> Adicionar medidores
            </button>
            <button className="btn btn-primary" onClick={() => setEditing({ condominiumId: condo.id })}>
              <Plus size={15} /> Nova unidade
            </button>
          </div>
        )
      }
    >
      {adding && <AddDevicesModal condominiumId={condo.id} onClose={() => setAdding(false)} />}
      {loading ? (
        <Spinner />
      ) : !units?.length ? (
        <Empty icon={<Home size={28} />} title="Nenhuma unidade cadastrada" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Unidade</th>
              <th>Código no seu sistema</th>
              <th>Responsável</th>
              <th>Medidores</th>
              <th>Avisos</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.id} className="cursor-pointer" onClick={() => navigate(`/unidades/${u.id}`)}>
                <td className="font-medium">{u.label}</td>
                <td className="text-ink-2">{u.externalCode ?? '—'}</td>
                <td>
                  <div>{u.responsibleName ?? <span className="text-ink-3">—</span>}</div>
                  {u.email && <div className="text-xs text-ink-3">{u.email}</div>}
                </td>
                <td>
                  <div className="flex flex-wrap gap-1">
                    {u.meters.length ? u.meters.map((m) => <Tag key={m.id}>{m.code}</Tag>) : <span className="text-xs text-warning">Sem medidor</span>}
                  </div>
                </td>
                <td>{u.notifyAlerts ? <Tag tone="good">Recebe</Tag> : <Tag>Não recebe</Tag>}</td>
                <td className="text-right" onClick={(e) => e.stopPropagation()}>
                  {can('admin') && (
                    <button className="btn btn-ghost p-1.5" onClick={() => setEditing(u)} aria-label="Editar">
                      <Pencil size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <UnitForm u={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

export function UnitForm({ u, onClose, onDeleted }: { u: Partial<Unit>; onClose: () => void; onDeleted?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const meters = useQuery({ queryKey: ['meters'], queryFn: () => api.get<Meter[]>('/admin/meters') });
  const [f, setF] = useState({
    block: u.block ?? '',
    number: u.number ?? '',
    externalCode: u.externalCode ?? '',
    responsibleName: u.responsibleName ?? '',
    email: u.email ?? '',
    phone: u.phone ?? '',
    notifyAlerts: u.notifyAlerts ?? true,
    notes: u.notes ?? '',
  });
  const [meterIds, setMeterIds] = useState<string[]>((u.meters ?? []).map((m) => m.id));
  const [search, setSearch] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['condo-units', u.condominiumId] });
    void qc.invalidateQueries({ queryKey: ['unit', u.id] });
    void qc.invalidateQueries({ queryKey: ['meters'] });
    void qc.invalidateQueries({ queryKey: ['condos'] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, meterIds, externalCode: f.externalCode || null, responsibleName: f.responsibleName || null, email: f.email || null, phone: f.phone || null, notes: f.notes || null };
      return u.id ? api.patch(`/admin/units/${u.id}`, body) : api.post(`/admin/condominiums/${u.condominiumId}/units`, body);
    },
    onSuccess: () => done(u.id ? 'Unidade atualizada' : 'Unidade criada'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/admin/units/${u.id}`),
    onSuccess: () => {
      done('Unidade excluída');
      onDeleted?.();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const s = search.trim().toLowerCase();
  const list = (meters.data ?? [])
    .filter((m) => !s || m.code.toLowerCase().includes(s) || m.name.toLowerCase().includes(s) || meterIds.includes(m.id))
    .sort((a, b) => Number(meterIds.includes(b.id)) - Number(meterIds.includes(a.id)))
    .slice(0, 60);
  return (
    <Modal
      title={u.id ? 'Editar unidade' : 'Nova unidade'}
      open
      wide
      onClose={onClose}
      footer={
        <>
          {u.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir esta unidade? Os medidores ficam desvinculados.') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!f.number.trim() || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        <Field label="Bloco / torre" hint="Deixe vazio se não houver.">
          <input className="input" value={f.block} onChange={(e) => set('block', e.target.value)} />
        </Field>
        <Field label="Unidade">
          <input className="input" value={f.number} onChange={(e) => set('number', e.target.value)} placeholder="Ex.: 101" />
        </Field>
        <Field label="Código no seu sistema">
          <input className="input" value={f.externalCode} onChange={(e) => set('externalCode', e.target.value)} />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        <Field label="Responsável">
          <input className="input" value={f.responsibleName} onChange={(e) => set('responsibleName', e.target.value)} />
        </Field>
        <Field label="E-mail">
          <input className="input" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="Telefone">
          <input className="input" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
        </Field>
      </div>
      <div className="mb-4 flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5">
        <div>
          <div className="text-sm font-medium">Avisar esta unidade</div>
          <div className="text-xs text-ink-2">Alertas e suspeitas de vazamento do medidor dela, pelo canal escolhido nas configurações do condomínio.</div>
        </div>
        <Toggle checked={f.notifyAlerts} onChange={(v) => set('notifyAlerts', v)} />
      </div>
      <Field label={`Medidores da unidade (${meterIds.length})`}>
        <input className="input mb-2" placeholder="Buscar medidor pelo código ou nome…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="scroll-thin max-h-52 overflow-y-auto rounded-lg border border-line">
          {meters.isLoading ? (
            <Spinner />
          ) : (
            list.map((m) => {
              const checked = meterIds.includes(m.id);
              const elsewhere = !checked && m.unitId && m.unitId !== u.id;
              return (
                <label key={m.id} className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-0 hover:bg-surface-2">
                  <input type="checkbox" checked={checked} onChange={() => setMeterIds((ids) => (checked ? ids.filter((x) => x !== m.id) : [...ids, m.id]))} />
                  <span className="font-medium">{m.code}</span>
                  <span className="min-w-0 flex-1 truncate text-ink-2">{m.name}</span>
                  {elsewhere && <span className="shrink-0 text-[11px] text-warning">em outra unidade</span>}
                </label>
              );
            })
          )}
        </div>
      </Field>
      <Field label="Observações">
        <textarea className="input min-h-[60px]" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </Modal>
  );
}

// ---------------------------------------------------------------- reservatórios
function ReservoirsTab({ condo, reservoirs, loading }: { condo: Condominium; reservoirs?: Reservoir[]; loading: boolean }) {
  const { can } = useAuth();
  const admin = can('admin');
  const qc = useQueryClient();
  const toast = useToast();
  const all = useReservoirs();
  const [editing, setEditing] = useState<Partial<Reservoir> | null>(null);
  const [pick, setPick] = useState('');
  const others = (all.data ?? []).filter((r) => r.condominiumId !== condo.id);
  const link = useMutation({
    mutationFn: ({ r, condominiumId }: { r: Reservoir; condominiumId: string | null }) => api.patch(`/admin/reservoirs/${r.id}`, { condominiumId }),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ['condo-reservoirs', condo.id] });
      void qc.invalidateQueries({ queryKey: ['reservoirs'] });
      void qc.invalidateQueries({ queryKey: ['condos'] });
      setPick('');
      toast(v.condominiumId ? `${v.r.name} vinculado a ${condo.name}` : `${v.r.name} desvinculado`);
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  return (
    <div className="space-y-4">
      <Card
        title="Reservatórios do condomínio"
        bodyClass="p-0"
        actions={
          admin && (
            <button className="btn btn-primary" onClick={() => setEditing({ condominiumId: condo.id })}>
              <Plus size={15} /> Novo reservatório
            </button>
          )
        }
      >
        {admin && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
            <span className="text-xs text-ink-3">Vincular um reservatório já cadastrado:</span>
            <select className="input h-8 w-auto min-w-[260px] py-0 text-sm" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">{others.length ? 'Escolha o reservatório…' : 'Nenhum outro reservatório cadastrado'}</option>
              {others.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.condominiumId ? ' (está em outro condomínio)' : r.groupName ? ` · ${r.groupName}` : ''}
                </option>
              ))}
            </select>
            <button
              className="btn h-8 px-2.5 text-xs"
              disabled={!pick || link.isPending}
              onClick={() => {
                const r = others.find((x) => x.id === pick);
                if (r) link.mutate({ r, condominiumId: condo.id });
              }}
            >
              <Link2 size={13} /> Vincular
            </button>
          </div>
        )}
        {loading ? (
          <Spinner />
        ) : !reservoirs?.length ? (
          <Empty icon={<Droplets size={28} />} title="Nenhum reservatório neste condomínio">
            Vincule um reservatório já cadastrado (os da Metam aparecem sozinhos em Reservatórios) ou cadastre um novo. Depois de vinculado, ele entra no resumo diário, nos alertas e nos avisos aos responsáveis deste condomínio.
          </Empty>
        ) : (
          <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
            {reservoirs.map((r) => (
              <div key={r.id} className="flex items-center gap-4 rounded-xl border border-line p-3">
                <Tank {...tankPropsOf(r)} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{r.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <BandPill r={r} />
                    {r.source === 'metam' && <Tag tone="accent">Metam</Tag>}
                  </div>
                  <div className="mt-1.5 text-xs text-ink-2">
                    {pct(r.state?.levelPercent, 1)} · {liters(r.state?.volumeLiters)} de {liters(r.capacityLiters)}
                  </div>
                  <div className="text-[11px] text-ink-3">
                    Faixa normal {num(r.minLevelPercent, 0)}% a {num(r.maxLevelPercent, 0)}% · medido {ago(r.state?.measuredAt)}
                  </div>
                </div>
                {admin && (
                  <div className="flex flex-col gap-1">
                    <button className="btn btn-ghost p-1.5" title="Ajustar reservatório (tamanho e faixas)" onClick={() => setEditing(r)}>
                      <Pencil size={14} />
                    </button>
                    <button
                      className="btn btn-ghost p-1.5"
                      title="Desvincular deste condomínio"
                      onClick={() => confirm(`Desvincular ${r.name} de ${condo.name}? O reservatório continua cadastrado.`) && link.mutate({ r, condominiumId: null })}
                    >
                      <Unlink size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      <p className="text-xs text-ink-3">
        Alertas por faixa (abaixo do mínimo, crítico, transbordo) ficam em Ajustes e alertas. Para escolher quem recebe só os alertas dos reservatórios (ex.: zelador), use a aba Responsáveis.
      </p>
      {editing && <ReservoirForm r={editing} lockCondoId={editing.id ? undefined : condo.id} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- responsáveis
function ContactsTab({ condoId }: { condoId: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['condo-contacts', condoId], queryFn: () => api.get<CondoContact[]>(`/admin/condominiums/${condoId}/contacts`) });
  const [editing, setEditing] = useState<Partial<CondoContact> | null>(null);
  const toggle = useMutation({
    mutationFn: ({ c, patch }: { c: CondoContact; patch: Partial<CondoContact> }) => api.patch(`/admin/condominiums/${condoId}/contacts/${c.id}`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['condo-contacts', condoId] }),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Card
      title="Quem recebe os avisos do condomínio"
      bodyClass="overflow-x-auto p-0"
      actions={
        can('admin') && (
          <button className="btn btn-primary" onClick={() => setEditing({})}>
            <Plus size={15} /> Adicionar
          </button>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Empty icon={<UserRound size={28} />} title="Nenhum responsável cadastrado">
          Cadastre o síndico e a administradora para que recebam os alertas, o resumo diário e o relatório de consumo.
        </Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Função</th>
              <th>Contato</th>
              <th>Alertas na hora</th>
              <th>Quais alertas</th>
              <th>Resumo e relatórios</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.id}>
                <td className="font-medium">{c.name}</td>
                <td>{contactRoleLabel[c.role]}</td>
                <td>
                  <div>{c.email ?? <span className="text-xs text-warning">Sem e-mail</span>}</div>
                  {c.phone && <div className="text-xs text-ink-3">{c.phone}</div>}
                </td>
                <td>
                  <Toggle checked={c.notifyAlerts} disabled={!can('admin')} onChange={(v) => toggle.mutate({ c, patch: { notifyAlerts: v } })} />
                </td>
                <td className="text-xs text-ink-2">{c.notifyAlerts ? alertTopicsLabel[c.alertTopics ?? 'all'] : '—'}</td>
                <td>
                  <Toggle checked={c.notifyDigest} disabled={!can('admin')} onChange={(v) => toggle.mutate({ c, patch: { notifyDigest: v } })} />
                </td>
                <td className="text-right">
                  {can('admin') && (
                    <button className="btn btn-ghost p-1.5" onClick={() => setEditing(c)} aria-label="Editar">
                      <Pencil size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <ContactForm condoId={condoId} c={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function ContactForm({ condoId, c, onClose }: { condoId: string; c: Partial<CondoContact>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: c.name ?? '', role: c.role ?? ('sindico' as ContactRole), email: c.email ?? '', phone: c.phone ?? '', notifyAlerts: c.notifyAlerts ?? true, alertTopics: c.alertTopics ?? ('all' as ContactAlertTopics), notifyDigest: c.notifyDigest ?? true });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['condo-contacts', condoId] });
    toast(m);
    onClose();
  };
  const body = { ...f, email: f.email || null, phone: f.phone || null };
  const save = useMutation({
    mutationFn: () => (c.id ? api.patch(`/admin/condominiums/${condoId}/contacts/${c.id}`, body) : api.post(`/admin/condominiums/${condoId}/contacts`, body)),
    onSuccess: () => done('Responsável salvo'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/condominiums/${condoId}/contacts/${c.id}`), onSuccess: () => done('Responsável removido') });
  return (
    <Modal
      title={c.id ? 'Editar responsável' : 'Novo responsável'}
      open
      onClose={onClose}
      footer={
        <>
          {c.id && (
            <button className="btn btn-danger mr-auto" onClick={() => del.mutate()}>
              <Trash2 size={14} /> Remover
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={f.name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} />
      </Field>
      <Field label="Função">
        <select className="input" value={f.role} onChange={(e) => set('role', e.target.value as ContactRole)}>
          {(Object.keys(contactRoleLabel) as ContactRole[]).map((r) => (
            <option key={r} value={r}>
              {contactRoleLabel[r]}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="E-mail">
          <input className="input" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="Telefone">
          <input className="input" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
        </Field>
      </div>
      <div className="space-y-2">
        <label className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          <span>Recebe os alertas na hora</span>
          <Toggle checked={f.notifyAlerts} onChange={(v) => set('notifyAlerts', v)} />
        </label>
        {f.notifyAlerts && (
          <label className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
            <span>
              <span className="block">Quais alertas</span>
              <span className="block text-xs text-ink-3">Ex.: zelador só com os de reservatório; administradora só com os de consumo.</span>
            </span>
            <select className="input w-auto" value={f.alertTopics} onChange={(e) => set('alertTopics', e.target.value as ContactAlertTopics)}>
              {(Object.keys(alertTopicsLabel) as ContactAlertTopics[]).map((k) => (
                <option key={k} value={k}>
                  {alertTopicsLabel[k]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          <span>Recebe o resumo diário e o relatório de consumo</span>
          <Toggle checked={f.notifyDigest} onChange={(v) => set('notifyDigest', v)} />
        </label>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- alertas
function AlertsTab({ alerts, loading }: { alerts?: CondoAlert[]; loading: boolean }) {
  return (
    <Card title="Alertas do condomínio" bodyClass="overflow-x-auto p-0">
      {loading ? (
        <Spinner />
      ) : !alerts?.length ? (
        <Empty title="Nenhum alerta neste condomínio" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Quando</th>
              <th>Severidade</th>
              <th>Alerta</th>
              <th>Onde</th>
              <th>Andamento</th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap text-ink-2">{dateTime(a.triggeredAt)}</td>
                <td>
                  <SeverityBadge severity={a.severity} />
                </td>
                <td>
                  <div>{a.message}</div>
                  <div className="text-xs text-ink-3">{a.deviceName}</div>
                </td>
                <td>{a.unitId ? <Link to={`/unidades/${a.unitId}`} className="text-accent hover:underline">{a.unitLabel}</Link> : a.reservoirId ? <span className="inline-flex items-center gap-1 text-ink-2"><Droplets size={13} /> Reservatório</span> : <span className="text-ink-3">Área comum</span>}</td>
                <td>
                  <AlertStatusBadge status={a.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- histórico
const SENT = { sent: { label: 'Enviado', cls: 'text-good' }, failed: { label: 'Falhou', cls: 'text-critical' }, skipped: { label: 'Não enviado', cls: 'text-warning' } } as const;

function LogTab({ condoId }: { condoId: string }) {
  const { data, isLoading } = useQuery({ queryKey: ['condo-log', condoId], queryFn: () => api.get<NotificationEntry[]>(`/admin/condominiums/${condoId}/notifications`), refetchInterval: 30_000 });
  return (
    <Card title="Tudo o que foi enviado" bodyClass="overflow-x-auto p-0">
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Empty icon={<Send size={28} />} title="Nada enviado ainda">
          Aqui aparecem os e-mails aos responsáveis e os avisos entregues ao seu sistema.
        </Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Quando</th>
              <th>Tipo</th>
              <th>Canal</th>
              <th>Para</th>
              <th>Assunto</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {data.map((n) => (
              <tr key={n.id}>
                <td className="whitespace-nowrap text-ink-2">{dateTime(n.createdAt)}</td>
                <td>{notificationKindLabel[n.kind] ?? n.kind}</td>
                <td className="whitespace-nowrap">{n.channel === 'email' ? 'E-mail' : n.channel === 'push' ? 'Celular' : 'Seu sistema'}</td>
                <td>
                  <div className="max-w-[220px] truncate">{n.recipientName ?? n.recipient}</div>
                  {n.recipientName && <div className="max-w-[220px] truncate text-xs text-ink-3">{n.recipient}</div>}
                </td>
                <td className="max-w-[320px] truncate">{n.subject}</td>
                <td title={n.detail ?? undefined}>
                  <span className={clsx('text-xs font-medium', SENT[n.status].cls)}>{SENT[n.status].label}</span>
                  {n.detail && <div className="max-w-[220px] truncate text-[11px] text-ink-3">{n.detail}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- alertas e resumo (personalização)
const SECTIONS: { key: DigestSection; label: string; help: string }[] = [
  { key: 'consumption', label: 'Consumo do dia e unidades que mais consumiram', help: 'Total do condomínio e o ranking das unidades.' },
  { key: 'leaks', label: 'Suspeitas de vazamento', help: 'Unidades com consumo contínuo de madrugada.' },
  { key: 'anomalies', label: 'Consumo fora do padrão', help: 'Unidades gastando muito acima ou abaixo do normal.' },
  { key: 'reservoirs', label: 'Reservatórios', help: 'Nível e situação de cada reservatório.' },
  { key: 'alerts', label: 'Alertas em aberto', help: 'Alertas ainda não encerrados.' },
];

const CONDO_TEMPLATES: { label: string; rule: Partial<AlertRule> }[] = [
  PATTERN_TEMPLATE,
  { label: 'Unidade gastando muito no dia', rule: { name: 'Unidade acima de 1.000 L no dia', deviceKind: 'meter', metric: 'consumption_today', condition: 'gt', threshold: 1, severity: 'warning' } },
  { label: 'Condomínio gastando muito no dia', rule: { name: 'Condomínio acima de 30 m³ no dia', metric: 'condo_consumption_today', condition: 'gt', threshold: 30, severity: 'warning' } },
  { label: 'Vazão alta', rule: { name: 'Vazão acima do limite', deviceKind: 'meter', metric: 'flow', condition: 'gt', threshold: 2, severity: 'warning' } },
  ...RESERVOIR_TEMPLATES,
];

function CustomizeTab({ condo, units, reservoirs }: { condo: Condominium; units: Unit[]; reservoirs: Reservoir[] }) {
  const [editingReservoir, setEditingReservoir] = useState<Reservoir | null>(null);
  const { can } = useAuth();
  const admin = can('admin');
  const qc = useQueryClient();
  const toast = useToast();
  const rules = useQuery({ queryKey: ['condo-rules', condo.id], queryFn: () => api.get<{ specific: AlertRule[]; defaults: AlertRule[] }>(`/admin/condominiums/${condo.id}/alert-rules`) });
  const [editing, setEditing] = useState<Partial<AlertRule> | null>(null);
  const [st, setSt] = useState<CondoSettings>(condo.settings ?? {});
  const dirty = JSON.stringify(st) !== JSON.stringify(condo.settings ?? {});
  const saveSettings = useMutation({
    mutationFn: () => api.patch(`/admin/condominiums/${condo.id}`, { settings: st }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['condo', condo.id] });
      toast('Ajustes do condomínio salvos');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const meterSettings = useMutation({
    mutationFn: ({ m, patch }: { m: Meter; patch: Meter['settings'] }) => api.patch(`/admin/meters/${m.id}`, { settings: { ...m.settings, ...patch } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['condo-units', condo.id] }),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const toggleRule = useMutation({
    mutationFn: (r: AlertRule) => api.patch(`/admin/alert-rules/${r.id}`, { enabled: !r.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['condo-rules', condo.id] }),
  });
  const numField = (k: 'leakMinLitersPerHour' | 'anomalyHighPercent' | 'anomalyLowPercent' | 'waterTariff' | 'energyTariff' | 'gasTariff') => ({
    value: st[k] ?? '',
    placeholder: k in DEFAULT_CONDO_SETTINGS ? `Padrão: ${DEFAULT_CONDO_SETTINGS[k as keyof typeof DEFAULT_CONDO_SETTINGS]}` : 'Sem tarifa',
    disabled: !admin,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSt((x) => ({ ...x, [k]: e.target.value === '' ? undefined : Number(e.target.value) })),
  });
  const meters = units.flatMap((u) => u.meters.map((m) => ({ u, m })));

  return (
    <div className="space-y-4">
      <Card
        title="Regras de alerta só deste condomínio"
        bodyClass="p-0"
        actions={
          admin && (
            <button className="btn btn-primary" onClick={() => setEditing({ condominiumId: condo.id })}>
              <Plus size={15} /> Nova regra
            </button>
          )
        }
      >
        {admin && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
            <span className="text-xs text-ink-3">Modelos:</span>
            {CONDO_TEMPLATES.map((t) => (
              <button key={t.label} className="btn h-8 px-2.5 text-xs" onClick={() => setEditing({ ...t.rule, condominiumId: condo.id })}>
                <BellPlus size={13} /> {t.label}
              </button>
            ))}
          </div>
        )}
        {rules.isLoading ? (
          <Spinner />
        ) : !rules.data?.specific.length ? (
          <div className="px-5 py-6 text-sm text-ink-2">Nenhuma regra específica. Este condomínio usa só as regras padrão listadas abaixo.</div>
        ) : (
          <RuleTable rules={rules.data.specific} admin={admin} onEdit={setEditing} onToggle={(r) => toggleRule.mutate(r)} condoName={condo.name} />
        )}
      </Card>

      <Card title="Regras padrão que também valem aqui" bodyClass="p-0">
        {!rules.data?.defaults.length ? (
          <div className="px-5 py-6 text-sm text-ink-2">Nenhuma regra padrão cadastrada.</div>
        ) : (
          <RuleTable rules={rules.data.defaults} admin={false} condoName={condo.name} />
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="O que vai no resumo diário">
          <div className="space-y-2">
            {SECTIONS.map((sec) => (
              <label key={sec.key} className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5">
                <span>
                  <span className="block text-sm">{sec.label}</span>
                  <span className="block text-xs text-ink-3">{sec.help}</span>
                </span>
                <Toggle
                  checked={st.digest?.[sec.key] ?? true}
                  disabled={!admin}
                  onChange={(v) => setSt((x) => ({ ...x, digest: { ...x.digest, [sec.key]: v } }))}
                />
              </label>
            ))}
          </div>
          {!condo.digestEnabled && <p className="mt-3 text-xs text-warning">O resumo diário está desligado nas configurações deste condomínio.</p>}
        </Card>
        <Card title="Sensibilidade das análises de consumo (medidores)">
          <p className="mb-4 text-xs text-ink-2">Deixe em branco para usar o padrão do SigmaPi.</p>
          <Field label="Vazamento: consumo de madrugada a partir de (litros por hora)" hint="Toda hora entre 2h e 5h, nas últimas 3 noites. Valores maiores apontam só vazamentos maiores.">
            <input className="input" type="number" min={0.1} step={0.5} {...numField('leakMinLitersPerHour')} />
          </Field>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <Field label="Fora do padrão: acima de (% a mais que o normal)">
              <input className="input" type="number" min={5} step={5} {...numField('anomalyHighPercent')} />
            </Field>
            <Field label="Fora do padrão: abaixo de (% do normal)">
              <input className="input" type="number" min={0} max={95} step={5} {...numField('anomalyLowPercent')} />
            </Field>
          </div>
        </Card>
      </div>
      <Card title="Tarifas (para estimar custo nas Análises)">
        <p className="mb-4 text-xs text-ink-2">Valor cobrado pela concessionária, com impostos. Para água, some água e esgoto. Em branco, as Análises mostram só o volume.</p>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
          <Field label="Água e esgoto (R$ por m³)">
            <input className="input" type="number" min={0} step={0.01} {...numField('waterTariff')} />
          </Field>
          <Field label="Energia (R$ por kWh)">
            <input className="input" type="number" min={0} step={0.01} {...numField('energyTariff')} />
          </Field>
          <Field label="Gás (R$ por m³)">
            <input className="input" type="number" min={0} step={0.01} {...numField('gasTariff')} />
          </Field>
        </div>
      </Card>
      {admin && (
        <div className="flex justify-end gap-2">
          {dirty && (
            <button className="btn" onClick={() => setSt(condo.settings ?? {})}>
              Desfazer
            </button>
          )}
          <button className="btn btn-primary" disabled={!dirty || saveSettings.isPending} onClick={() => saveSettings.mutate()}>
            Salvar ajustes
          </button>
        </div>
      )}

      <Card title="Ajustes por medidor" bodyClass="overflow-x-auto p-0">
        {!meters.length ? (
          <div className="px-5 py-6 text-sm text-ink-2">Nenhum medidor vinculado às unidades.</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Unidade</th>
                <th>Medidor</th>
                <th>Apontar vazamento</th>
                <th>Apontar consumo fora do padrão</th>
                <th title="Hidrômetro de entrada do condomínio: fica fora da soma e do ranking das unidades e serve para o balanço geral × unidades">Medidor geral</th>
              </tr>
            </thead>
            <tbody>
              {meters.map(({ u, m }) => (
                <tr key={m.id}>
                  <td className="font-medium">{u.label}</td>
                  <td className="text-ink-2">{m.code}</td>
                  <td>
                    <Toggle checked={!m.settings?.ignoreLeak} disabled={!admin} onChange={(v) => meterSettings.mutate({ m, patch: { ignoreLeak: !v } })} />
                  </td>
                  <td>
                    <Toggle checked={!m.settings?.ignoreAnomaly} disabled={!admin} onChange={(v) => meterSettings.mutate({ m, patch: { ignoreAnomaly: !v } })} />
                  </td>
                  <td>
                    <Toggle checked={!!m.settings?.mainMeter} disabled={!admin} onChange={(v) => meterSettings.mutate({ m, patch: { mainMeter: v } })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="Faixas por reservatório" bodyClass="overflow-x-auto p-0">
        {!reservoirs.length ? (
          <div className="px-5 py-6 text-sm text-ink-2">Nenhum reservatório vinculado. Vincule na aba Reservatórios.</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Reservatório</th>
                <th>Capacidade</th>
                <th title="Abaixo disso o nível é crítico">Crítico</th>
                <th title="Abaixo disso abre o alerta de nível baixo">Mínimo</th>
                <th title="Acima disso abre o alerta de nível alto">Máximo</th>
                <th title="Acima disso há risco de transbordo">Transbordo</th>
                <th>Segue a Metam</th>
                {admin && <th />}
              </tr>
            </thead>
            <tbody>
              {reservoirs.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.name}</td>
                  <td className="text-ink-2">{liters(r.capacityLiters)}</td>
                  <td>{r.settings?.criticalLevelPercent != null ? `${num(r.settings.criticalLevelPercent, 0)}%` : '—'}</td>
                  <td>{num(r.minLevelPercent, 0)}%</td>
                  <td>{num(r.maxLevelPercent, 0)}%</td>
                  <td>{r.settings?.overflowLevelPercent != null ? `${num(r.settings.overflowLevelPercent, 0)}%` : '—'}</td>
                  <td className="text-ink-2">{r.source ? (r.settings?.syncFromProvider !== false ? 'Sim' : 'Não, ajustado aqui') : '—'}</td>
                  {admin && (
                    <td className="text-right">
                      <button className="btn btn-ghost p-1.5" onClick={() => setEditingReservoir(r)} aria-label="Ajustar">
                        <Pencil size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="border-t border-line px-5 py-3 text-xs text-ink-3">
          As regras de faixa (modelos acima) usam estes valores de cada reservatório, então um mesmo alerta serve para caixas de tamanhos e limites diferentes.
        </div>
      </Card>
      {editing && <RuleForm rule={editing} lockCondo={condo} onClose={() => setEditing(null)} />}
      {editingReservoir && <ReservoirForm r={editingReservoir} onClose={() => setEditingReservoir(null)} />}
    </div>
  );
}

function RuleTable({ rules, admin, onEdit, onToggle, condoName }: { rules: AlertRule[]; admin: boolean; onEdit?: (r: AlertRule) => void; onToggle?: (r: AlertRule) => void; condoName: string }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Regra</th>
          <th>Condição</th>
          <th>Vale para</th>
          <th>Severidade</th>
          <th>Ativa</th>
          {admin && <th />}
        </tr>
      </thead>
      <tbody>
        {rules.map((r) => (
          <tr key={r.id}>
            <td className="font-medium">{r.name}</td>
            <td className="text-ink-2">{ruleText(r)}</td>
            <td className="text-ink-2">{r.deviceId ? 'Um dispositivo' : scopeText(r, undefined, condoName)}</td>
            <td>
              <SeverityBadge severity={r.severity} />
            </td>
            <td>
              <Toggle checked={r.enabled} disabled={!admin || !onToggle} onChange={() => onToggle?.(r)} />
            </td>
            {admin && (
              <td className="text-right">
                <button className="btn btn-ghost p-1.5" onClick={() => onEdit?.(r)} aria-label="Editar">
                  <Pencil size={14} />
                </button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
