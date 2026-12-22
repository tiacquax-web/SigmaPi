import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Download, History } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Card, Empty, ErrorBox, PageHeader, Spinner, Tag, useToast } from '../components/ui';
import { api, downloadFile } from '../lib/api';
import { AUDIT_ENTITY, auditChangeText, auditField, auditTitle } from '../lib/audit';
import { dateTime } from '../lib/format';
import type { AuditChange, AuditItem } from '../lib/types';
import { useCondos } from './Condominiums';

const PERIODS = [
  { days: 7, label: 'Últimos 7 dias' },
  { days: 30, label: 'Últimos 30 dias' },
  { days: 90, label: 'Últimos 90 dias' },
  { days: 0, label: 'Todo o período' },
];

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Quem alterou o quê, com o valor de antes e o de depois. */
export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const [days, setDays] = useState(30);
  const [search, setSearch] = useState('');
  const condos = useCondos();
  const actors = useQuery({ queryKey: ['audit-actors'], queryFn: () => api.get<{ id: string; name: string }[]>('/admin/audit/actors') });
  const toast = useToast();
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) =>
    setParams(
      (p) => {
        if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { replace: true },
    );
  const filters = () => ({
    from: days ? new Date(Date.now() - days * 86_400_000).toISOString() : undefined,
    condominiumId: get('condominio'),
    actorId: get('quem'),
    entity: get('tipo'),
    search: search.trim(),
  });
  const { data, isLoading, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['audit', days, params.toString(), search.trim()],
    queryFn: ({ pageParam }) => api.get<{ items: AuditItem[]; next: string | null }>('/admin/audit', { ...filters(), before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const condoName = new Map((condos.data ?? []).map((c) => [c.id, c.name]));

  return (
    <>
      <PageHeader
        title="Histórico de alterações"
        subtitle="Quem criou, alterou, excluiu ou enviou o quê, com o valor de antes e o de depois. Ninguém consegue editar ou apagar este registro pelo painel."
        actions={
          <button className="btn" onClick={() => downloadFile('/admin/audit', filters(), 'csv', 'alteracoes').catch((e) => toast((e as Error).message, 'error'))}>
            <Download size={15} /> Baixar planilha
          </button>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <input className="input" placeholder="Buscar por nome" aria-label="Buscar por nome" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input" aria-label="Período" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {PERIODS.map((p) => (
            <option key={p.days} value={p.days}>
              {p.label}
            </option>
          ))}
        </select>
        <select className="input" aria-label="Quem" value={get('quem')} onChange={(e) => set('quem', e.target.value)}>
          <option value="">Todas as pessoas</option>
          {(actors.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select className="input" aria-label="Condomínio" value={get('condominio')} onChange={(e) => set('condominio', e.target.value)}>
          <option value="">Todos os condomínios</option>
          {(condos.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select className="input" aria-label="Tipo" value={get('tipo')} onChange={(e) => set('tipo', e.target.value)}>
          <option value="">Todos os tipos</option>
          {Object.entries(AUDIT_ENTITY).map(([k, [one]]) => (
            <option key={k} value={k}>
              {upper(one)}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorBox error={error} />}
      <Card bodyClass="p-0">
        {isLoading ? (
          <Spinner />
        ) : !items.length ? (
          <Empty icon={<History size={28} />} title="Nenhuma alteração encontrada">
            O registro começa a partir desta versão. Leituras e alertas automáticos não entram aqui.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <Row key={i.id} item={i} condo={i.condominiumId && i.entity !== 'condominium' ? condoName.get(i.condominiumId) : undefined} />
            ))}
          </ul>
        )}
      </Card>
      {hasNextPage && (
        <button className="btn mx-auto mt-4 flex" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          {isFetchingNextPage ? 'Carregando…' : 'Mostrar mais'}
        </button>
      )}
    </>
  );
}

function Row({ item, condo }: { item: AuditItem; condo?: string }) {
  const [open, setOpen] = useState(false);
  const many = item.count > 1;
  const expandable = many || item.changes.length > 0;
  const group = useQuery({
    queryKey: ['audit-group', item.requestId, item.entity, item.action],
    queryFn: () => api.get<AuditItem[]>(`/admin/audit/requests/${item.requestId}/${item.entity}/${item.action}`),
    enabled: open && many,
  });
  return (
    <li>
      <button className="flex w-full items-start gap-3 px-4 py-3 text-left enabled:hover:bg-surface-2" disabled={!expandable} aria-expanded={expandable ? open : undefined} onClick={() => setOpen((v) => !v)}>
        <span className="mt-0.5 w-4 shrink-0 text-ink-3">{expandable && (open ? <ChevronDown size={16} /> : <ChevronRight size={16} />)}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm">
            <span className="font-medium">{auditTitle(item)}</span>
            {!many && item.entityName && <span> {item.label ? `· ${item.entityName}` : item.entityName}</span>}
            {condo && <span className="text-ink-3"> · {condo}</span>}
          </span>
          {!many && item.action === 'update' && item.changes.length > 0 && !open && (
            <span className="mt-0.5 block truncate text-xs text-ink-2">
              {item.changes.map((c) => `${auditField(c.field)}: ${auditChangeText(item.action, c)}`).join(' · ')}
            </span>
          )}
          <span className="mt-0.5 block text-xs text-ink-3">
            {item.actorName} · {dateTime(item.at)}
          </span>
        </span>
        {item.actorSupport && <Tag tone="warning">Suporte da plataforma</Tag>}
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 pl-11">
          {!many ? (
            <Changes action={item.action} changes={item.changes} />
          ) : group.isLoading ? (
            <Spinner />
          ) : (
            (group.data ?? []).map((g) => (
              <div key={g.id}>
                <div className="text-sm font-medium">{g.entityName ?? g.entityId}</div>
                <Changes action={g.action} changes={g.changes} />
              </div>
            ))
          )}
        </div>
      )}
    </li>
  );
}

function Changes({ action, changes }: { action: string; changes: AuditChange[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-[200px_1fr]">
      {changes.map((c) => (
        <div key={c.field} className="contents">
          <dt className="text-ink-3">{auditField(c.field)}</dt>
          <dd className="mb-1 break-words sm:mb-0">{auditChangeText(action, c)}</dd>
        </div>
      ))}
    </dl>
  );
}
