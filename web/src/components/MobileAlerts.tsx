import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Send, Share, Smartphone, SquarePlus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api, DEMO } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useBrand } from '../lib/branding';
import { dateTime } from '../lib/format';
import { currentPush, disablePush, enablePush, isInstalled, isIos, PushDevice, PushPrefs, PushSeverity, pushSupport, PushTopic, testPush, updatePush, useInstallPrompt } from '../lib/push';
import { Card, Field, Toggle, useToast } from './ui';

const SEVERITIES: { value: PushSeverity; label: string }[] = [
  { value: 'critical', label: 'Só críticos' },
  { value: 'warning', label: 'Atenção e críticos' },
  { value: 'info', label: 'Todos, inclusive informativos' },
];
const TOPICS: { value: PushTopic; label: string }[] = [
  { value: 'all', label: 'Medidores e reservatórios' },
  { value: 'reservoirs', label: 'Só reservatórios' },
  { value: 'meters', label: 'Só medidores' },
];

/** Passo a passo do iPhone, que não deixa o site abrir a instalação sozinho. */
function IosSteps() {
  return (
    <ol className="space-y-2 text-sm text-ink-2">
      <li className="flex items-center gap-2"><Share size={16} className="shrink-0 text-accent" /> No Safari, toque em Compartilhar</li>
      <li className="flex items-center gap-2"><SquarePlus size={16} className="shrink-0 text-accent" /> Escolha &quot;Adicionar à Tela de Início&quot;</li>
      <li className="flex items-center gap-2"><Smartphone size={16} className="shrink-0 text-accent" /> Abra pelo ícone novo, entre e ligue os avisos aqui</li>
    </ol>
  );
}

/** Minha conta: instalar o aplicativo e ligar os avisos neste aparelho. */
export function MobileAlertsCard() {
  const { user } = useAuth();
  const brand = useBrand();
  const qc = useQueryClient();
  const toast = useToast();
  const install = useInstallPrompt();
  const { hash } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const userId = user?.id ?? '';
  const support = pushSupport();

  useEffect(() => {
    if (hash === '#avisos') ref.current?.scrollIntoView({ block: 'start' });
  }, [hash]);

  const { data: device, isLoading } = useQuery({ queryKey: ['push', 'current', userId], queryFn: () => currentPush(userId), enabled: support === 'ok' && !!userId });
  const { data: devices } = useQuery({ queryKey: ['push', 'devices', userId], queryFn: () => api.get<PushDevice[]>('/push/devices'), enabled: !DEMO && !!userId });
  const done = () => void qc.invalidateQueries({ queryKey: ['push'] });
  const fail = (e: unknown) => {
    toast((e as Error).message, 'error');
    done();
  };

  const toggle = useMutation({
    mutationFn: async (on: boolean) => {
      if (on) await enablePush(userId);
      else await disablePush();
      return on;
    },
    onSuccess: (on) => {
      toast(on ? 'Avisos ligados neste aparelho' : 'Avisos desligados neste aparelho');
      done();
    },
    onError: fail,
  });
  const prefs = useMutation({ mutationFn: (p: PushPrefs) => updatePush(p), onSuccess: done, onError: fail });
  const test = useMutation({ mutationFn: testPush, onSuccess: () => toast('Aviso de teste enviado'), onError: fail });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/push/devices/${id}`), onSuccess: done, onError: fail });
  const others = (devices ?? []).filter((d) => d.id !== device?.id);

  return (
    <div ref={ref} id="avisos" className="scroll-mt-4">
      <Card title="Avisos no celular">
        <p className="mb-4 text-sm text-ink-2">{user?.accessScope === 'unit' ? 'Receba neste aparelho os avisos de vazamento, consumo alto e meta da sua unidade.' : `Receba os alertas neste aparelho mesmo com o ${brand.productName} fechado.`}</p>

        {support === 'install-first' && <IosSteps />}
        {support === 'unsupported' && (
          <p className="text-sm text-ink-3">
            {DEMO ? 'Na demonstração os avisos ficam desligados.' : 'Este navegador não recebe avisos. Use o Chrome, Edge, Firefox ou Safari atualizado.'}
          </p>
        )}
        {support === 'ok' && (
          <>
            <div className="mb-4 flex items-center justify-between gap-4">
              <span className="text-sm font-medium">Avisar neste aparelho</span>
              <Toggle checked={!!device} disabled={isLoading || toggle.isPending || !userId} onChange={(on) => toggle.mutate(on)} />
            </div>
            {device && (
              <>
                {/* Quem só mora na unidade recebe os avisos dela: não há o que escolher. */}
                <div className={user?.accessScope === 'unit' ? 'hidden' : 'grid grid-cols-1 gap-x-4 sm:grid-cols-2'}>
                  <Field label="Quais alertas">
                    <select className="input" value={device.minSeverity} disabled={prefs.isPending} onChange={(e) => prefs.mutate({ minSeverity: e.target.value as PushSeverity })}>
                      {SEVERITIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </Field>
                  <Field label="De onde">
                    <select className="input" value={device.topics} disabled={prefs.isPending} onChange={(e) => prefs.mutate({ topics: e.target.value as PushTopic })}>
                      {TOPICS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </Field>
                </div>
                <button className="btn" disabled={test.isPending} onClick={() => test.mutate()}>
                  <Send size={15} /> Enviar aviso de teste
                </button>
              </>
            )}
          </>
        )}

        {install && (
          <div className="mt-4 border-t border-line pt-4">
            <button className="btn btn-primary" onClick={() => void install()}>
              <Download size={15} /> Instalar o {brand.productName}
            </button>
            <p className="mt-2 text-xs text-ink-3">Cria um ícone na tela inicial e abre em tela cheia, sem passar pela loja de aplicativos.</p>
          </div>
        )}
        {support === 'ok' && !install && !isInstalled() && /Android/.test(navigator.userAgent) && (
          <p className="mt-4 border-t border-line pt-4 text-xs text-ink-3">Para criar o ícone na tela inicial, abra o menu do navegador e toque em &quot;Instalar aplicativo&quot; ou &quot;Adicionar à tela inicial&quot;.</p>
        )}

        {others.length > 0 && (
          <div className="mt-4 border-t border-line pt-4">
            <div className="label mb-1.5">Seus outros aparelhos com avisos ligados</div>
            {others.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <div className="min-w-0">
                  <div className="truncate">{d.deviceLabel || 'Aparelho'}</div>
                  <div className="text-xs text-ink-3">{d.lastSentAt ? `Último aviso em ${dateTime(d.lastSentAt)}` : `Ligado em ${dateTime(d.createdAt)}`}</div>
                </div>
                <button className="btn btn-ghost p-1.5" title="Desligar neste aparelho" aria-label={`Desligar em ${d.deviceLabel}`} disabled={remove.isPending} onClick={() => remove.mutate(d.id)}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

const DISMISSED_KEY = 'sigmapi.mobileInvite';

/** Convite discreto no celular para quem ainda não ligou os avisos. Some de vez ao fechar. */
export function MobileInvite({ account = '/conta' }: { account?: string }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [hidden, setHidden] = useState(() => localStorage.getItem(DISMISSED_KEY) === '1');
  const phone = /Android|Mobile/.test(navigator.userAgent) || isIos();
  const support = pushSupport();
  const { data: device, isSuccess } = useQuery({
    queryKey: ['push', 'current', user?.id ?? ''],
    queryFn: () => currentPush(user?.id ?? ''),
    enabled: phone && !hidden && support === 'ok' && !!user?.id,
  });
  if (hidden || !phone || support === 'unsupported' || pathname === account) return null;
  if (support === 'ok' && (!isSuccess || device)) return null;
  return (
    <div className="card mb-4 flex items-center gap-3 px-4 py-3 text-sm">
      <Smartphone size={18} className="shrink-0 text-accent" />
      <Link to={`${account}#avisos`} className="min-w-0 flex-1">
        <span className="font-medium">Receba os alertas no celular</span>
        <span className="block text-xs text-ink-3">Mesmo com o painel fechado. Toque para ligar.</span>
      </Link>
      <button
        className="btn btn-ghost p-1.5"
        aria-label="Não mostrar de novo"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, '1');
          setHidden(true);
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
