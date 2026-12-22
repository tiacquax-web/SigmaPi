import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Camera, Check, CircleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { useParams } from 'react-router';
import { Logo } from '../components/Layout';
import { Spinner } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { BrandScope } from '../lib/branding';
import { checkReading } from '../lib/checkReading';
import { date, dateTime, num, unitText, utilityLabel } from '../lib/format';
import { newId } from '../lib/id';
import { parseReadingValue } from '../lib/manualReadings';
import { shrinkPhoto } from '../lib/photo';
import type { SelfReadingInfo } from '../lib/types';

type Meter = SelfReadingInfo['meters'][number];

/** Página do morador, aberta pelo link da unidade: fotografar o medidor e digitar a leitura. */
export function SelfReadingPage() {
  const { token = '' } = useParams();
  const { data, error, refetch } = useQuery({
    queryKey: ['self-reading', token],
    queryFn: () => api.get<SelfReadingInfo>(`/public/autoleitura/${encodeURIComponent(token)}`),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 3,
    // Voltar da câmera não pode recarregar a tela no meio do preenchimento.
    refetchOnWindowFocus: false,
  });
  if (!data && !error) return <Spinner label="Carregando…" />;
  if (!data) {
    return (
      <Message title="Não foi possível abrir">
        {(error as Error).message}
        {!(error instanceof ApiError && error.status < 500) && (
          <button className="btn mx-auto mt-4 h-12 px-6" onClick={() => void refetch()}>
            Tentar de novo
          </button>
        )}
      </Message>
    );
  }
  return (
    <BrandScope brand={data.brand}>
      <div className="h-full overflow-y-auto">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex h-14 max-w-xl items-center px-4">
            <Logo />
          </div>
        </header>
        <main className="mx-auto max-w-xl px-4 pb-10 pt-5">
          <h1 className="text-2xl font-semibold tracking-tight">Leitura do seu medidor</h1>
          <p className="mb-5 mt-1 text-base text-ink-2">
            {data.condominiumName} · {data.unitLabel}
          </p>
          {!data.open ? (
            <Message title={data.closesAt ? 'O prazo terminou' : 'Ainda não é hora de enviar'}>
              {data.closesAt ? `As leituras foram recebidas até ${date(data.closesAt)}. ` : 'O envio abre quando o condomínio pedir a leitura. '}
              Em caso de dúvida, fale com a administração do condomínio.
            </Message>
          ) : !data.meters.length ? (
            <Message title="Nada para enviar">Os medidores desta unidade são lidos automaticamente.</Message>
          ) : (
            <>
              <p className="mb-5 text-base">Tire uma foto do visor e digite os números que aparecem nele. Envie até {date(data.closesAt)}.</p>
              {data.meters.map((m) => (
                <MeterForm key={m.id} token={token} meter={m} />
              ))}
            </>
          )}
        </main>
      </div>
    </BrandScope>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-4 py-14 text-center">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="mt-2 text-base text-ink-2">{children}</div>
    </div>
  );
}

function MeterForm({ token, meter: m }: { token: string; meter: Meter }) {
  const [sent, setSent] = useState(m.sent);
  const [editing, setEditing] = useState(!m.sent);
  const [typed, setTyped] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState<'photo' | 'send' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  // O mesmo id no reenvio: se a resposta se perdeu, a leitura não entra duas vezes.
  const id = useRef(newId());
  const unit = unitText(m.unit);
  const value = parseReadingValue(typed);
  const valid = value !== null && !Number.isNaN(value);
  const doubt = valid && checkReading({ value, readAt: new Date(), previous: m.previous, dailyAverage: m.dailyAverage, utility: m.utility }).level === 'review';

  const change = (v: string) => {
    setTyped(v);
    setConfirmed(false);
    id.current = newId();
  };
  const takePhoto = async (file: File | undefined) => {
    if (!file) return;
    setBusy('photo');
    setError(null);
    try {
      setPhoto(await shrinkPhoto(file));
      id.current = newId();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const send = async () => {
    setBusy('send');
    setError(null);
    try {
      setSent(await api.post<{ value: number; readAt: string }>(`/public/autoleitura/${encodeURIComponent(token)}`, { id: id.current, meterId: m.id, value, photo }));
      setEditing(false);
      change('');
      setPhoto(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sem conexão. Confira a internet e toque em enviar de novo.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card mb-5 p-4">
      <h2 className="text-lg font-semibold">{utilityLabel[m.utility]}</h2>
      <p className="mb-4 text-sm text-ink-2">Medidor {m.code}</p>
      {sent && !editing ? (
        <div role="status">
          <div className="flex items-center gap-2 text-base font-semibold text-good-ink">
            <Check size={20} /> Leitura recebida
          </div>
          <p className="mt-1 text-base">
            {sent.value !== null && (
              <span className="tabular font-medium">
                {num(sent.value, 3)} {unit}
              </span>
            )}
            <span className="text-ink-2"> em {dateTime(sent.readAt)}</span>
          </p>
          <button className="btn mt-4 h-11" onClick={() => setEditing(true)}>
            Enviar de novo
          </button>
        </div>
      ) : (
        <>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void takePhoto(e.target.files?.[0]); e.target.value = ''; }} />
          {photo && <img src={photo} alt="Foto do medidor" className="mb-2 max-h-72 w-full rounded-[14px] bg-surface-3 object-contain" />}
          <button
            className={clsx('mb-4 w-full justify-center text-base', photo ? 'btn h-11' : 'flex h-32 flex-col items-center gap-2 rounded-[14px] border-2 border-dashed border-line-strong font-medium active:bg-surface-2')}
            disabled={!!busy}
            onClick={() => camera.current?.click()}
          >
            <Camera size={photo ? 17 : 28} className={photo ? undefined : 'text-accent'} />
            {busy === 'photo' ? 'Preparando a foto…' : photo ? 'Tirar outra' : 'Tirar foto do visor'}
          </button>
          <label className="label text-sm" htmlFor={`leitura-${m.id}`}>
            Números do visor ({unit})
          </label>
          <input id={`leitura-${m.id}`} className="input tabular h-14 text-2xl font-semibold" inputMode="decimal" autoComplete="off" value={typed} onChange={(e) => change(e.target.value)} />
          <p className="mt-2 text-sm text-ink-2">
            Use vírgula antes dos números vermelhos.
            {m.previous && ` Leitura anterior: ${num(m.previous.value, 3)} em ${date(m.previous.time)}.`}
          </p>
          {typed && !valid && <p className="mt-2 text-sm text-critical">Digite só números, com vírgula para os decimais.</p>}
          {doubt && (
            <label className="mt-3 flex items-start gap-3 rounded-[14px] border border-warning bg-warning/15 p-3 text-base">
              <input type="checkbox" className="mt-1 size-5 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>
                {m.previous && value! < m.previous.value ? 'Este número é menor que a leitura anterior.' : 'Este consumo está muito acima do normal.'} Conferi no visor e está certo.
              </span>
            </label>
          )}
          {error && (
            <p role="alert" className="mt-3 flex items-start gap-2 text-base text-critical">
              <CircleAlert size={18} className="mt-0.5 shrink-0" /> {error}
            </p>
          )}
          <button className="btn btn-primary mt-4 h-14 w-full justify-center text-base" disabled={!valid || !photo || !!busy || (doubt && !confirmed)} onClick={() => void send()}>
            {busy === 'send' ? 'Enviando…' : 'Enviar leitura'}
          </button>
          {valid && !photo && !busy && <p className="mt-2 text-center text-sm text-ink-2">Falta a foto do visor.</p>}
        </>
      )}
    </section>
  );
}
