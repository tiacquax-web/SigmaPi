import clsx from 'clsx';
import { AlertTriangle, ArrowLeft, Camera, Check, ChevronRight, CircleAlert, CloudOff, CloudUpload, Download, Flame, KeyRound, Lock, LogOut, Moon, RefreshCw, Sun, Trash2, Zap, Droplets } from 'lucide-react';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router';
import { Logo } from '../components/Layout';
import { Empty, ErrorBox, Segmented, Spinner, useToast } from '../components/ui';
import { useAuth } from '../lib/auth';
import { BrandScope } from '../lib/branding';
import { checkReading } from '../lib/checkReading';
import { discardReading, downloadPackage, flush, loadCondos, onFieldChange, OutboxItem, pendingItems, queueReading, savedPackage, savedPackageIds } from '../lib/fieldStore';
import { date, dateTime, fieldIssueLabel, fieldOccurrenceLabel, num, unitText, utilityLabel } from '../lib/format';
import { parseReadingValue } from '../lib/manualReadings';
import { shrinkPhoto } from '../lib/photo';
import { useTheme } from '../lib/theme';
import type { FieldCondo, FieldMeter, FieldOccurrence, FieldPackage } from '../lib/types';

const UTILITY_ICON = { water: <Droplets size={15} />, gas: <Flame size={15} />, energy: <Zap size={15} /> } as const;

/** crypto.randomUUID só existe em HTTPS; getRandomValues funciona também no teste por IP. */
function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Fila deste usuário nesta empresa: outro login no mesmo celular não envia as leituras dele. */
function useOwner() {
  const { user } = useAuth();
  return `${user?.tenantId ?? ''}:${user?.id ?? ''}`;
}

function useOutbox(owner: string) {
  const [items, setItems] = useState<OutboxItem[]>([]);
  useEffect(() => {
    const load = () => void pendingItems(owner).then(setItems, () => {});
    load();
    return onFieldChange(load);
  }, [owner]);
  return items;
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const h = () => setOnline(navigator.onLine);
    window.addEventListener('online', h);
    window.addEventListener('offline', h);
    return () => {
      window.removeEventListener('online', h);
      window.removeEventListener('offline', h);
    };
  }, []);
  return online;
}

const SetBrand = createContext<(b: FieldPackage['brand'] | null) => void>(() => {});

/** Tela do leiturista: feita para o celular, em pé, com uma mão, com ou sem internet. */
export function FieldReaderApp() {
  const owner = useOwner();
  const online = useOnline();
  const [brand, setBrand] = useState<FieldPackage['brand'] | null>(null);

  // Envia ao abrir, quando o sinal volta e de tempos em tempos.
  useEffect(() => {
    if (!online) return;
    const go = () => void flush(owner).catch(() => {});
    go();
    const t = setInterval(go, 30_000);
    return () => clearInterval(t);
  }, [owner, online]);

  return (
    <BrandScope brand={brand}>
      <SetBrand.Provider value={setBrand}>
        <div className="flex h-full flex-col">
          <TopBar owner={owner} online={online} />
          <main className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-xl px-4 pb-10 pt-4">
              <Routes>
                <Route index element={<CondoList owner={owner} />} />
                <Route path=":condoId" element={<MeterList owner={owner} />} />
                <Route path=":condoId/:meterId" element={<ReadingForm owner={owner} />} />
                <Route path="*" element={<Navigate to="/leitura" replace />} />
              </Routes>
            </div>
          </main>
        </div>
      </SetBrand.Provider>
    </BrandScope>
  );
}

function TopBar({ owner, online }: { owner: string; online: boolean }) {
  const { user, logout } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const items = useOutbox(owner);
  const waiting = items.filter((i) => !i.error).length;
  const [leaving, setLeaving] = useState(false);
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface">
      <div className="mx-auto flex h-14 max-w-xl items-center gap-1 px-4">
        <div className="min-w-0 flex-1">
          <Logo />
        </div>
        <button className="btn btn-ghost p-2.5" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}>
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        {user?.role === 'reader' ? (
          <>
            <Link to="/conta" className="btn btn-ghost p-2.5" aria-label="Trocar senha">
              <KeyRound size={18} />
            </Link>
            <button className="btn btn-ghost p-2.5" onClick={() => (items.length ? setLeaving(true) : logout())} aria-label="Sair">
              <LogOut size={18} />
            </button>
          </>
        ) : (
          <Link to={user?.condominiumId ? '/' : '/leituras'} className="btn">
            Painel
          </Link>
        )}
      </div>
      {leaving && (
        <Bar tone="warning">
          <span className="flex-1">
            {items.length} leitura{items.length > 1 ? 's' : ''} ainda não {items.length > 1 ? 'foram enviadas' : 'foi enviada'}. Se sair, só vai no seu próximo login neste celular.
          </span>
          <button className="btn py-1" onClick={() => setLeaving(false)}>
            Ficar
          </button>
          <button className="btn py-1" onClick={logout}>
            Sair
          </button>
        </Bar>
      )}
      {!online ? (
        <Bar tone="warning">
          <CloudOff size={16} className="shrink-0" />
          Sem internet. {waiting ? `${waiting} leitura${waiting > 1 ? 's' : ''} guardada${waiting > 1 ? 's' : ''} no celular.` : 'Pode continuar lendo.'}
        </Bar>
      ) : (
        waiting > 0 && (
          <Bar>
            <CloudUpload size={16} className="shrink-0" />
            <span className="flex-1">
              Enviando {waiting} leitura{waiting > 1 ? 's' : ''}…
            </span>
            <button className="btn py-1" onClick={() => void flush(owner).catch(() => {})}>
              Tentar agora
            </button>
          </Bar>
        )
      )}
    </header>
  );
}

function Bar({ children, tone }: { children: ReactNode; tone?: 'warning' }) {
  return (
    <div role="status" className={clsx('text-sm', tone === 'warning' ? 'bg-warning/20' : 'bg-accent-soft')}>
      <div className="mx-auto flex max-w-xl items-center gap-2 px-4 py-2">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- condomínios
function CondoList({ owner }: { owner: string }) {
  const [state, setState] = useState<{ list?: FieldCondo[]; offline?: boolean; error?: unknown }>({});
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const items = useOutbox(owner);
  const refused = items.filter((i) => i.error);
  const setBrand = useContext(SetBrand);
  useEffect(() => setBrand(null), [setBrand]);
  useEffect(() => {
    loadCondos(owner).then(setState, (error) => setState({ error }));
    savedPackageIds(owner).then(setSaved, () => {});
  }, [owner]);

  if (state.error) return <ErrorBox error={state.error} />;
  if (!state.list) return <Spinner />;
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Leitura dos medidores</h1>
      <p className="mb-4 text-sm text-ink-2">Abra o condomínio uma vez com internet. Depois, dá para ler tudo sem sinal.</p>
      {refused.length > 0 && <Refused items={refused} />}
      {!state.list.length && <Empty title="Nenhum condomínio liberado">Peça ao administrador para liberar o seu acesso.</Empty>}
      <ul className="space-y-3">
        {state.list.map((c) => (
          <li key={c.id}>
            <Link to={`/leitura/${c.id}`} className={clsx('card block p-4 active:bg-surface-2', state.offline && !saved.has(c.id) && 'pointer-events-none opacity-50')}>
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-base font-semibold">{c.name}</div>
                  {(c.address || c.city) && <div className="truncate text-sm text-ink-2">{[c.address, c.city].filter(Boolean).join(', ')}</div>}
                </div>
                <ChevronRight size={20} className="shrink-0 text-ink-3" />
              </div>
              <Progress done={c.done} total={c.meters} />
              <div className="mt-1.5 flex justify-between text-xs text-ink-2">
                <span>
                  {c.done} de {c.meters} lidos desde {date(c.cycleStart)}
                </span>
                {saved.has(c.id) ? <span>Guardado no celular</span> : state.offline && <span>Precisa de internet</span>}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-3">
      <div className="h-full rounded-full bg-accent" style={{ width: `${total ? Math.min(100, (done / total) * 100) : 0}%` }} />
    </div>
  );
}

function Refused({ items }: { items: OutboxItem[] }) {
  return (
    <div className="card mb-4 border-critical/40 p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-critical">
        <CircleAlert size={16} /> Leituras recusadas
      </div>
      {items.map((i) => (
        <div key={i.id} className="flex items-center gap-3 border-t border-line py-2 text-sm first:border-0">
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {i.unitLabel}
              {i.body.value !== undefined && `: ${num(i.body.value, 3)}`}
            </div>
            <div className="text-ink-2">{i.error}</div>
          </div>
          <button className="btn" onClick={() => void queueReading({ ...i, error: undefined })}>
            Reenviar
          </button>
          <button className="btn btn-danger p-2" aria-label={`Descartar a leitura de ${i.unitLabel}`} onClick={() => void discardReading(i.id)}>
            <Trash2 size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- medidores
/** Pacote guardado, atualizado pela internet quando dá, com as leituras ainda não enviadas por cima. */
function usePackage(owner: string, condoId: string) {
  const [pkg, setPkg] = useState<FieldPackage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [refreshing, setRefreshing] = useState(false);
  const outbox = useOutbox(owner);
  const setBrand = useContext(SetBrand);
  const brand = pkg?.brand;
  useEffect(() => {
    if (brand) setBrand(brand);
  }, [brand, setBrand]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setPkg(await downloadPackage(owner, condoId));
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setRefreshing(false);
    }
  }, [owner, condoId]);

  useEffect(() => {
    let on = true;
    void savedPackage(owner, condoId)
      .catch(() => null)
      .then((p) => {
        if (on && p) setPkg((cur) => cur ?? p);
      });
    void refresh();
    return () => {
      on = false;
    };
  }, [owner, condoId, refresh]);

  const meters = useMemo(() => {
    const mine = new Map(outbox.filter((i) => !i.error).map((i) => [i.body.meterId, i]));
    return pkg?.meters.map((m) => ({ meter: m, waiting: mine.get(m.id) ?? null })) ?? [];
  }, [pkg, outbox]);
  return { pkg, meters, error, refresh, refreshing };
}

function MeterList({ owner }: { owner: string }) {
  const { condoId = '' } = useParams();
  const { pkg, meters, error, refresh, refreshing } = usePackage(owner, condoId);
  const [filter, setFilter] = useState<'todo' | 'all'>('todo');
  const [q, setQ] = useState('');

  if (!pkg) return error ? <NoPackage error={error} retry={refresh} /> : <Spinner label="Baixando o condomínio…" />;
  const isDone = (x: (typeof meters)[number]) => !!x.waiting || !!x.meter.current;
  const term = q.trim().toLowerCase();
  const shown = meters.filter((x) => (term ? `${x.meter.unitLabel} ${x.meter.code} ${x.meter.name}`.toLowerCase().includes(term) : filter === 'all' || !isDone(x)));
  const blocks = [...new Set(shown.map((x) => x.meter.block))];
  const done = meters.filter(isDone).length;

  return (
    <>
      <Back to="/leitura">Condomínios</Back>
      <div className="flex items-start gap-3">
        <h1 className="flex-1 text-xl font-semibold tracking-tight">{pkg.condominium.name}</h1>
        <button className="btn" onClick={() => void refresh()} disabled={refreshing}>
          <RefreshCw size={15} className={clsx(refreshing && 'animate-spin')} /> Atualizar
        </button>
      </div>
      <Progress done={done} total={meters.length} />
      <div className="mb-4 mt-1.5 text-sm text-ink-2">
        {done} de {meters.length} lidos · dados de {dateTime(pkg.generatedAt)}
      </div>
      <input className="input mb-3 h-12 text-base" type="search" placeholder="Buscar unidade ou medidor" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mb-4">
        <Segmented value={filter} onChange={setFilter} options={[{ value: 'todo', label: `Faltam (${meters.length - done})` }, { value: 'all', label: `Todos (${meters.length})` }]} />
      </div>
      {!shown.length && (
        <Empty icon={<Check size={28} />} title={term ? 'Nada encontrado' : meters.length ? 'Tudo lido neste ciclo' : 'Nenhum medidor cadastrado nas unidades'} />
      )}
      {blocks.map((b) => (
        <section key={b} className="mb-5">
          {b && <h2 className="mb-2 text-sm font-semibold text-ink-2">{b}</h2>}
          <ul className="card divide-y divide-line overflow-hidden">
            {shown
              .filter((x) => x.meter.block === b)
              .map(({ meter: m, waiting }) => (
                <li key={m.id}>
                  <Link to={`/leitura/${condoId}/${m.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 active:bg-surface-2">
                    <span className="text-ink-3" title={utilityLabel[m.utility]}>
                      {UTILITY_ICON[m.utility]}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-base font-medium">{m.unitLabel}</div>
                      <div className="truncate text-sm text-ink-2">
                        {utilityLabel[m.utility]} · {m.code}
                      </div>
                    </div>
                    <MeterState meter={m} waiting={waiting} />
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function MeterState({ meter, waiting }: { meter: FieldMeter; waiting: OutboxItem | null }) {
  const value = waiting ? waiting.body.value : meter.current?.value;
  if (!waiting && !meter.current) return <ChevronRight size={20} className="shrink-0 text-ink-3" />;
  const review = !waiting && meter.current?.status === 'review';
  return (
    <div className="shrink-0 text-right text-sm">
      <div className="tabular font-medium">{value === undefined || value === null ? 'Não lido' : num(value, 3)}</div>
      <div className={clsx('text-xs', waiting ? 'text-ink-2' : review ? 'text-ink-2' : 'text-good-ink')}>{waiting ? 'No celular' : review ? 'Em conferência' : 'Recebida'}</div>
    </div>
  );
}

function NoPackage({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <>
      <Back to="/leitura">Condomínios</Back>
      <Empty icon={<Download size={28} />} title="Este condomínio ainda não está no celular">
        {navigator.onLine ? (error as Error).message : 'Conecte à internet uma vez para baixar as unidades e as leituras anteriores.'}
      </Empty>
      <button className="btn btn-primary mx-auto flex h-12 px-6" onClick={retry}>
        Tentar de novo
      </button>
    </>
  );
}

function Back({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="-ml-1 mb-2 inline-flex min-h-10 items-center gap-1 text-sm text-ink-2">
      <ArrowLeft size={16} /> {children}
    </Link>
  );
}

// ---------------------------------------------------------------- leitura
function ReadingForm({ owner }: { owner: string }) {
  const { condoId = '', meterId = '' } = useParams();
  const { pkg, meters, error, refresh } = usePackage(owner, condoId);
  const x = meters.find((y) => y.meter.id === meterId);
  if (!pkg) return error ? <NoPackage error={error} retry={refresh} /> : <Spinner />;
  if (!x) return <Navigate to={`/leitura/${condoId}`} replace />;
  const at = meters.indexOf(x);
  const next = [...meters.slice(at + 1), ...meters.slice(0, at)].find((y) => !y.waiting && !y.meter.current);
  // key: cada medidor começa com o formulário limpo.
  return <Form key={meterId} owner={owner} pkg={pkg} meter={x.meter} waiting={x.waiting} nextId={next?.meter.id ?? null} />;
}

function Form({ owner, pkg, meter: m, waiting, nextId }: { owner: string; pkg: FieldPackage; meter: FieldMeter; waiting: OutboxItem | null; nextId: string | null }) {
  const navigate = useNavigate();
  const toast = useToast();
  const list = `/leitura/${pkg.condominium.id}`;
  const [typed, setTyped] = useState('');
  const [again, setAgain] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [note, setNote] = useState('');
  const [cant, setCant] = useState(false);
  const [occurrence, setOccurrence] = useState<FieldOccurrence | ''>('');
  const [saving, setSaving] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const position = usePosition(pkg.settings.saveLocation);

  const value = parseReadingValue(typed);
  const bad = value !== null && Number.isNaN(value);
  const check =
    value !== null && !bad
      ? checkReading({ value, readAt: new Date(), previous: m.previous, dailyAverage: m.dailyAverage, utility: m.utility, mainMeter: m.mainMeter })
      : null;
  const locked = check?.level === 'review';
  const confirmed = !locked || parseReadingValue(again) === value;
  const needPhoto = !photo && (pkg.settings.requirePhoto || locked);
  const ready = cant ? !!occurrence : !!check && check.level !== 'block' && confirmed && !needPhoto;
  const unit = unitText(m.unit);

  const takePhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      setPhoto(await shrinkPhoto(file));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setPhotoBusy(false);
    }
  };

  const save = async () => {
    setSaving(true);
    const id = newId();
    try {
      await queueReading({
        id,
        owner,
        condominiumId: pkg.condominium.id,
        unitLabel: m.unitLabel,
        body: {
          id,
          meterId: m.id,
          readAt: new Date().toISOString(),
          ...(cant ? { occurrence: occurrence || undefined } : { value: value! }),
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(photo ? { photo } : {}),
          ...(position.current ?? {}),
        },
      });
    } catch (e) {
      // Não saiu da tela: o que foi digitado continua aqui.
      toast((e as Error).message, 'error');
      setSaving(false);
      return;
    }
    toast(navigator.onLine ? `${m.unitLabel}: leitura registrada` : `${m.unitLabel}: guardada no celular`);
    void flush(owner).catch(() => {});
    navigate(nextId ? `${list}/${nextId}` : list, { replace: true });
  };

  return (
    <>
      <Back to={list}>{pkg.condominium.name}</Back>
      <h1 className="text-3xl font-semibold tracking-tight">{m.unitLabel}</h1>
      <div className="mb-4 mt-1 flex items-center gap-1.5 text-base text-ink-2">
        {UTILITY_ICON[m.utility]} {utilityLabel[m.utility]} · {m.code}
      </div>

      {(waiting || m.current) && (
        <div className="mb-4 rounded-[10px] bg-accent-soft px-4 py-3 text-sm">
          Este medidor já foi lido neste ciclo
          {waiting ? '' : ` em ${dateTime(m.current!.readAt)}`}. Se gravar de novo, vale a mais recente.
        </div>
      )}

      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void takePhoto(e.target.files?.[0]); e.target.value = ''; }} />
      {photo ? (
        <div className="mb-4">
          <img src={photo} alt="Foto do medidor" className="max-h-72 w-full rounded-[14px] bg-surface-3 object-contain" />
          <button className="btn mt-2 h-11 w-full justify-center" onClick={() => camera.current?.click()}>
            <Camera size={17} /> Tirar outra
          </button>
        </div>
      ) : (
        <button
          className="mb-4 flex h-36 w-full flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed border-line-strong bg-surface text-base font-medium active:bg-surface-2"
          onClick={() => camera.current?.click()}
          disabled={photoBusy}
        >
          <Camera size={30} className="text-accent" />
          {photoBusy ? 'Preparando a foto…' : 'Tirar foto do visor'}
          {!pkg.settings.requirePhoto && <span className="text-sm font-normal text-ink-2">Opcional</span>}
        </button>
      )}

      {cant ? (
        <div className="mb-4">
          <label className="label text-sm" htmlFor="motivo">
            Por que não foi possível ler?
          </label>
          <select id="motivo" className="input h-12 text-base" value={occurrence} onChange={(e) => setOccurrence(e.target.value as FieldOccurrence)}>
            <option value="">Escolha o motivo</option>
            {(Object.keys(fieldOccurrenceLabel) as FieldOccurrence[]).map((k) => (
              <option key={k} value={k}>
                {fieldOccurrenceLabel[k]}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="mb-4">
          <label className="label text-sm" htmlFor="leitura">
            Leitura do visor ({unit})
          </label>
          <input
            id="leitura"
            className={clsx('input tabular h-16 text-3xl font-semibold', (bad || check?.level === 'block') && 'border-critical')}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <div className="mt-2 flex justify-between gap-3 text-sm text-ink-2">
            <span>{m.previous ? `Anterior: ${num(m.previous.value, 3)} em ${date(m.previous.time)}` : 'Primeira leitura deste medidor'}</span>
            {check?.consumption !== null && check && (
              <span className="tabular shrink-0 font-medium text-ink">
                Consumo: {num(check.consumption, 3)} {unit}
              </span>
            )}
          </div>
          {bad && <p className="mt-2 text-sm text-critical">Digite só números, com vírgula para os decimais.</p>}
          {check?.issues.some((i) => i.code === 'no_change') && <p className="mt-2 text-sm text-ink-2">{fieldIssueLabel.no_change}. Confira se o medidor está girando.</p>}
        </div>
      )}

      {!cant && locked && (
        <div className="mb-4 rounded-[14px] border border-warning bg-warning/15 p-4" role="alert">
          <div className="flex items-center gap-2 text-base font-semibold">
            <Lock size={18} /> Leitura travada
          </div>
          <p className="mt-1 text-sm">
            {check!.issues.map((i) => fieldIssueLabel[i.code]).join('. ')}. Olhe o visor de novo
            {check!.issues.some((i) => i.code === 'lower') && ', inclusive os números vermelhos,'} e corrija acima. Se estiver certo mesmo, digite outra vez para enviar à conferência.
          </p>
          <input
            className="input tabular mt-3 h-12 bg-surface text-xl font-semibold"
            inputMode="decimal"
            autoComplete="off"
            aria-label="Digite a leitura outra vez"
            placeholder="Digite outra vez"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </div>
      )}

      <label className="label text-sm" htmlFor="obs">
        Observação (opcional)
      </label>
      <textarea id="obs" className="input mb-4 text-base" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />

      <button className="btn btn-primary h-14 w-full justify-center text-base" disabled={!ready || saving || photoBusy} onClick={() => void save()}>
        {cant || locked ? <AlertTriangle size={18} /> : <Check size={18} />}
        {cant ? 'Registrar motivo' : locked ? 'Enviar para conferência' : nextId ? 'Gravar e ir para o próximo' : 'Gravar leitura'}
      </button>
      {!cant && check && !ready && check.level !== 'block' && confirmed && needPhoto && <p className="mt-2 text-center text-sm text-ink-2">Falta a foto do visor.</p>}
      <button className="btn btn-ghost mt-2 h-12 w-full justify-center text-ink-2" onClick={() => setCant(!cant)}>
        {cant ? 'Voltar para a leitura' : 'Não consegui ler'}
      </button>
    </>
  );
}

/** Localização do celular, só quando a empresa pediu. Sem permissão, a leitura segue sem ela. */
function usePosition(enabled: boolean) {
  const ref = useRef<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    if (!enabled || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (p) => (ref.current = { latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }, [enabled]);
  return ref;
}
