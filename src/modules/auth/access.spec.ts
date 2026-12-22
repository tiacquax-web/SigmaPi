import { describe, expect, it } from 'vitest';
import { AccessScope, allowedCondos, assertCondoAccess, assertUnitAccess, isRestricted, scopeCondos } from './access.js';

const manager = { accessScope: AccessScope.CONDOMINIUMS, condominiumId: 'a', condominiumIds: ['a', 'b'], unitIds: null };
const resident = { accessScope: AccessScope.UNIT, condominiumId: 'a', condominiumIds: ['a'], unitIds: ['u1'] };

describe('alcance do usuário', () => {
  it('empresa inteira e rotinas internas não têm filtro', () => {
    expect(scopeCondos(undefined)).toBeNull();
    expect(scopeCondos({ accessScope: AccessScope.COMPANY, condominiumIds: null })).toBeNull();
    expect(isRestricted({ accessScope: AccessScope.COMPANY })).toBe(false);
    expect(scopeCondos({ accessScope: AccessScope.COMPANY }, 'x')).toEqual(['x']);
  });

  it('administradora enxerga todos os seus condomínios e só eles', () => {
    expect(scopeCondos(manager)).toEqual(['a', 'b']);
    expect(scopeCondos(manager, 'b')).toEqual(['b']);
    expect(() => scopeCondos(manager, 'c')).toThrow();
    expect(() => assertCondoAccess(manager, 'b')).not.toThrow();
    expect(() => assertUnitAccess(manager, { id: 'u9', condominiumId: 'b' })).not.toThrow();
    expect(() => assertUnitAccess(manager, { id: 'u9', condominiumId: 'c' })).toThrow();
  });

  it('restrito sem nenhum condomínio (o dele foi excluído) não enxerga nada', () => {
    expect(allowedCondos({ accessScope: AccessScope.CONDOMINIUMS, condominiumIds: [] })).toEqual([]);
    expect(allowedCondos({ accessScope: AccessScope.CONDOMINIUMS })).toEqual([]);
    expect(() => assertCondoAccess({ accessScope: AccessScope.CONDOMINIUMS, condominiumIds: [] }, 'a')).toThrow();
  });

  it('morador só acessa a própria unidade, nunca os dados do condomínio', () => {
    expect(() => assertUnitAccess(resident, { id: 'u1', condominiumId: 'a' })).not.toThrow();
    expect(() => assertUnitAccess(resident, { id: 'u2', condominiumId: 'a' })).toThrow();
    expect(() => assertCondoAccess(resident, 'a')).toThrow();
    expect(() => scopeCondos(resident, 'a')).toThrow();
    expect(scopeCondos(resident)).toEqual([]);
  });
});
