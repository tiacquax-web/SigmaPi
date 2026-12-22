import { describe, expect, it } from 'vitest';
import { actorSetting, currentActor, NO_TENANT, runAsSystem, runRequest, runWithTenant, setRequestActor, setRequestTenant, tenantSetting } from './tenant-context.js';

describe('contexto de empresa', () => {
  it('rotina sem contexto roda como sistema', () => {
    expect(tenantSetting()).toBe('');
  });

  it('requisição sem identificação não enxerga nenhuma empresa', () => {
    runRequest(() => expect(tenantSetting()).toBe(NO_TENANT));
  });

  it('guard fixa a empresa e ela segue pelas chamadas assíncronas', async () => {
    await runRequest(async () => {
      setRequestTenant('11111111-1111-1111-1111-111111111111');
      await new Promise((r) => setTimeout(r, 1));
      expect(tenantSetting()).toBe('11111111-1111-1111-1111-111111111111');
      // trecho em modo sistema não altera a requisição
      await runAsSystem(async () => expect(tenantSetting()).toBe(''));
      expect(tenantSetting()).toBe('11111111-1111-1111-1111-111111111111');
    });
  });

  it('empresas diferentes em paralelo não se misturam', async () => {
    const seen = await Promise.all(
      ['a', 'b'].map((x) =>
        runWithTenant(`${x}`, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return tenantSetting();
        }),
      ),
    );
    expect(seen).toEqual(['a', 'b']);
  });

  it('autoria vale na requisição e não passa para rotinas, a menos que seja pedida', () => {
    runRequest(() => {
      expect(actorSetting()).toBe('');
      setRequestActor({ id: null, name: "Zoé d'Ávila" });
      expect(JSON.parse(Buffer.from(actorSetting(), 'hex').toString())).toMatchObject({ name: "Zoé d'Ávila" });
      expect(actorSetting()).toMatch(/^[0-9a-f]+$/);
      runWithTenant('x', () => expect(actorSetting()).toBe(''));
      runAsSystem(() => expect(actorSetting()).not.toBe(''), currentActor());
    });
  });

  it('fixar empresa sem contexto de requisição falha (nunca cai no modo sistema)', () => {
    expect(() => setRequestTenant('x')).toThrow();
    runAsSystem(() => expect(() => setRequestTenant('x')).toThrow());
  });
});
