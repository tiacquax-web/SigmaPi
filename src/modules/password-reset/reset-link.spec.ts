import { describe, expect, it } from 'vitest';
import { panelBase, RateLimit, resetUrl } from './reset-link.js';

describe('link de redefinição de senha', () => {
  const base = { domains: ['painel.hidro.com.br'], panelUrl: 'https://app.sigmapi.com.br/', port: 3000 };

  it('usa o domínio da empresa só quando a pessoa está nele', () => {
    expect(panelBase({ ...base, host: 'Painel.hidro.com.br:443' })).toBe('https://painel.hidro.com.br');
    expect(panelBase({ ...base, host: 'app.sigmapi.com.br' })).toBe('https://app.sigmapi.com.br');
  });

  it('host desconhecido nunca vai para o link', () => {
    expect(panelBase({ ...base, host: 'site-falso.com' })).toBe('https://app.sigmapi.com.br');
    expect(panelBase({ ...base, panelUrl: '', host: 'site-falso.com' })).toBe('https://painel.hidro.com.br');
    expect(panelBase({ domains: [], port: 3000, host: 'site-falso.com' })).toBe('http://localhost:3000');
  });

  it('leva a empresa na busca (marca) e o código depois do #', () => {
    expect(resetUrl('https://x', 'hidro', 'abc')).toBe('https://x/redefinir-senha?empresa=hidro#abc');
    expect(resetUrl('https://x', null, 'abc')).toBe('https://x/redefinir-senha#abc');
  });

  it('limita tentativas por janela de tempo', () => {
    const l = new RateLimit(2, 1000);
    expect([l.take('a', 0), l.take('a', 1), l.take('a', 2), l.take('b', 2), l.take('a', 1500)]).toEqual([true, true, false, true, true]);
  });
});
