import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, Users as UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, roleLabel } from '../lib/format';
import type { Role, User } from '../lib/types';
import { useCondos } from './Condominiums';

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
                    {u.condominiumId && <div className="text-xs text-ink-3">Só {condoName.get(u.condominiumId) ?? 'um condomínio'}</div>}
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
  const [condominiumId, setCondominiumId] = useState(u.condominiumId ?? '');
  const condos = useCondos();
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { name, email, role, active, condominiumId: condominiumId || null, ...(password ? { password } : {}) };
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
          <button className="btn btn-primary" disabled={!name || !email || (!u.id && password.length < 8) || save.isPending} onClick={() => save.mutate()}>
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
          {(Object.keys(roleLabel) as Role[]).map((r) => (
            <option key={r} value={r}>
              {roleLabel[r]}
            </option>
          ))}
        </select>
      </Field>
      {!self && (
        <Field label="Acesso" hint="Síndicos e administradoras podem ver só o próprio condomínio: unidades, consumo, alertas e envios.">
          <select className="input" value={condominiumId} onChange={(e) => setCondominiumId(e.target.value)}>
            <option value="">Todos os condomínios e dispositivos</option>
            {(condos.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                Só o condomínio {c.name}
              </option>
            ))}
          </select>
        </Field>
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
