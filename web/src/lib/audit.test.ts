import { describe, expect, it } from 'vitest';
import { auditChangeText, auditTitle, auditValue } from './audit';

describe('registro de alterações', () => {
  it('descreve a operação em português', () => {
    expect(auditTitle({ action: 'update', entity: 'condominium', label: null, count: 1 })).toBe('Alterou o condomínio');
    expect(auditTitle({ action: 'create', entity: 'unit', label: null, count: 12 })).toBe('Criou 12 unidades');
    expect(auditTitle({ action: 'delete', entity: 'unit', label: null, count: 1 })).toBe('Excluiu a unidade');
    expect(auditTitle({ action: 'action', entity: 'condominium', label: 'Enviou o resumo do dia', count: 1 })).toBe('Enviou o resumo do dia');
  });

  it('mostra antes e depois, sem revelar segredos', () => {
    expect(auditChangeText('update', { field: 'active', from: true, to: false })).toBe('sim → não');
    expect(auditChangeText('update', { field: 'city', from: null, to: 'Santos' })).toBe('vazio → Santos');
    expect(auditChangeText('update', { field: 'password_hash', secret: true })).toBe('alterada');
    expect(auditValue('role', 'viewer')).toBe('Leitura');
    expect(auditValue('threshold', 1.5)).toBe('1,5');
  });
});
