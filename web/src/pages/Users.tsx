import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Pencil, Plus, Trash2, Users as UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Segmented, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, roleLabel } from '../lib/format';
import type { Role, User } from '../lib/types';
import { useCondos, useNotificationStatus } from './Condominiums';

const ROLE_HELP: Record<Role, string> = {
  reader: 'Só a tela de leitura no celular: lê os medidores e envia as fotos.',
  viewer: 'Vê painéis, mapas, alertas e relatórios.',
  operator: 'Tudo da leitura, mais reconhecer e resolver alertas.',
  admin: 'Acesso total: cadastros, regras, integrações, chaves e usuários.',
};

export function UsersPage() {
  const { data, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/admin/users') });
  const { user: me } = useAuth();
  const [editing, setEditing] = useState<Partial<User> | null>(null);
  const condos = useCondos();
  const condoName = new Map((condos.data ?? []).map((c) => [c.id, c.name]));
  return (
    <>
      <PageHeader
        title="Usuários"
        subtitle="Quem acessa o painel e o que cada um pode fazer."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing({})}>
            <Plus size={15} /> Novo usuário
          </button>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {(Object.keys(ROLE_HELP) as Role[]).map((r) => (
          <div key={r} className="card p-4">
            <div className="text-sm font-semibold">{roleLabel[r]}</div>
            <div className="mt-1 text-xs text-ink-2">{ROLE_HELP[r]}</div>
          </div>
        ))}
      </div>
      <Card bodyClass="p-0">
        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <Empty icon={<UsersIcon size={28} />} title="Nenhum usuário" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Perfil</th>
                <th>Último acesso</th>
                <th>Situação</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="font-medium">
                      {u.name} {u.id === me?.id && <Tag tone="accent">você</Tag>}
                    </div>
                    <div className="text-xs text-ink-3">{u.email}</div>
                  </td>
                  <td>
                    {roleLabel[u.role]}
                    {u.condominiumIds && (
                      <div className="text-xs text-ink-3" title={u.condominiumIds.map((c) => condoName.get(c)).filter(Boolean).join(', ')}>
                        {u.condominiumIds.length === 0 ? 'Sem condomínio liberado' : u.condominiumIds.length === 1 ? `Só ${condoName.get(u.condominiumIds[0]) ?? 'um condomínio'}` : `${u.condominiumIds.length} condomínios`}
                      </div>
                    )}
                  </td>
                  <td className="text-ink-2">{ago(u.lastLoginAt)}</td>
                  <td>{u.active ? <Tag tone="good">Ativo</Tag> : <Tag>Desativado</Tag>}</td>
                  <td className="text-right">
                    <button className="btn btn-ghost p-1.5" onClick={() => setEditing(u)}>
                      <Pencil size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {editing && <UserForm u={editing} self={editing.id === me?.id} onClose={() => setEditing(null)} />}
    </>
  );
}

function UserForm({ u, self, onClose }: { u: Partial<User>; self: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(u.name ?? '');
  const [email, setEmail] = useState(u.email ?? '');
  const [role, setRole] = useState<Role>(u.role ?? 'viewer');
  const [active, setActive] = useState(u.active ?? true);
  const [password, setPassword] = useState('');
  const [restricted, setRestricted] = useState(!!u.condominiumIds);
  const [condoIds, setCondoIds] = useState<string[]>(u.condominiumIds ?? []);
  const [link, setLink] = useState<{ url: string; email: string | null } | null>(null);
  const status = useNotificationStatus();
  const makeLink = useMutation({
    mutationFn: () => api.post<{ url: string; email: string | null }>(`/admin/users/${u.id}/reset-link`, { send: !!status.data?.emailConfigured }),
    onSuccess: setLink,
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { name, email, role, active, ...(self ? {} : { condominiumIds: restricted ? condoIds : null }), ...(password ? { password } : {}) };
      return u.id ? api.patch(`/admin/users/${u.id}`, body) : api.post('/admin/users', body);
    },
    onSuccess: () => done(u.id ? 'Usuário atualizado' : 'Usuário criado'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/users/${u.id}`), onSuccess: () => done('Usuário excluído'), onError: (e) => toast((e as Error).message, 'error') });
  return (
    <Modal
      title={u.id ? 'Editar usuário' : 'Novo usuário'}
      open
      onClose={onClose}
      footer={
        <>
          {u.id && !self && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir este usuário?') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!name || !email || (!u.id && password.length < 8) || (restricted && !condoIds.length) || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="E-mail">
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Perfil" hint={ROLE_HELP[role]}>
        <select className="input" value={role} disabled={self} onChange={(e) => setRole(e.target.value as Role)}>
          {/* Administrador é sempre da empresa inteira. */}
          {(Object.keys(roleLabel) as Role[]).filter((r) => !restricted || r !== 'admin').map((r) => (
            <option key={r} value={r}>
              {roleLabel[r]}
            </option>
          ))}
        </select>
      </Field>
      {!self && (
        <CondoAccess
          restricted={restricted}
          onRestricted={(v) => {
            setRestricted(v);
            if (v && role === 'admin') setRole('viewer');
          }}
          ids={condoIds}
          onIds={setCondoIds}
        />
      )}
      {u.id && !self && (
        <div className="mb-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          {link ? (
            <>
              <div className="text-xs text-ink-2">
                {link.email === 'sent' ? `Link enviado para ${u.email}.` : link.email === 'failed' ? 'O e-mail não saiu. Copie o link e envie você mesmo.' : 'Copie o link e envie para a pessoa.'} Vale por 24 horas, uma única vez.
              </div>
              <div className="mt-2 flex gap-2">
                <input className="input text-xs" readOnly value={link.url} aria-label="Link para criar senha" onFocus={(e) => e.target.select()} />
                <button className="btn shrink-0" onClick={() => void navigator.clipboard.writeText(link.url).then(() => toast('Link copiado'))}>
                  <Copy size={14} /> Copiar
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-ink-2">A pessoa esqueceu a senha? Gere um link para ela criar outra, sem você precisar saber qual é.</span>
              <button className="btn shrink-0" disabled={makeLink.isPending} onClick={() => makeLink.mutate()}>
                <KeyRound size={14} /> {status.data?.emailConfigured ? 'Enviar link' : 'Gerar link'}
              </button>
            </div>
          )}
        </div>
      )}
      <Field label={u.id ? 'Nova senha (opcional)' : 'Senha inicial'} hint="Mínimo de 8 caracteres.">
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </Field>
      {!self && (
        <Field label="Ativo">
          <Toggle checked={active} onChange={setActive} />
        </Field>
      )}
    </Modal>
  );
}

/** Empresa inteira ou só os condomínios marcados (síndico: um; administradora: vários). */
function CondoAccess({ restricted, onRestricted, ids, onIds }: { restricted: boolean; onRestricted: (v: boolean) => void; ids: string[]; onIds: (v: string[]) => void }) {
  const condos = useCondos();
  const [search, setSearch] = useState('');
  const s = search.trim().toLowerCase();
  const shown = (condos.data ?? []).filter((c) => !s || c.name.toLowerCase().includes(s) || c.city?.toLowerCase().includes(s));
  const toggle = (id: string) => onIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  return (
    <fieldset className="mb-4">
      <legend className="label">Acesso</legend>
      <Segmented
        value={restricted ? 'some' : 'all'}
        onChange={(v) => onRestricted(v === 'some')}
        options={[
          { value: 'all', label: 'Empresa inteira' },
          { value: 'some', label: 'Só alguns condomínios' },
        ]}
      />
      <span className="mt-1.5 block text-xs text-ink-3">
        {restricted ? 'Para síndico, marque um; para administradora, todos os que ela cuida. A pessoa consulta unidades, consumo, alertas e envios deles.' : 'Vê todos os condomínios, medidores e dispositivos, conforme o perfil.'}
      </span>
      {restricted && (
        <div className="mt-2 rounded-lg border border-line">
          <div className="flex items-center gap-2 border-b border-line p-2">
            <input className="input h-8" placeholder="Buscar condomínio" aria-label="Buscar condomínio" value={search} onChange={(e) => setSearch(e.target.value)} />
            <span className="shrink-0 whitespace-nowrap text-xs text-ink-2">
              {ids.length} {ids.length === 1 ? 'marcado' : 'marcados'}
            </span>
          </div>
          <div className="scroll-thin max-h-48 overflow-y-auto p-1">
            {shown.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                <input type="checkbox" className="accent-[var(--accent)]" checked={ids.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                {c.city && <span className="shrink-0 text-xs text-ink-3">{c.city}</span>}
              </label>
            ))}
            {!shown.length && <div className="px-2 py-3 text-xs text-ink-3">Nenhum condomínio encontrado.</div>}
          </div>
        </div>
      )}
    </fieldset>
  );
}
