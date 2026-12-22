import { describe, expect, it } from 'vitest';
import { buildMessages, friendly, isPushEndpoint, PushAlert, PushTarget, wantsPush } from './push-rules.js';

const alert = (o: Partial<PushAlert> = {}): PushAlert => ({ id: 'a1', severity: 'warning', message: 'Consumo alto', condominiumId: 'c1', condominiumName: 'Vila Mariana', place: 'Unidade 101', fromReservoir: false, ...o });
const target = (o: Partial<PushTarget> = {}): PushTarget => ({ minSeverity: 'warning', topics: 'all', condominiumIds: null, ...o });
const icons = { icon: '/i.png', badge: '/b.png' };

describe('quem recebe', () => {
  it('síndico só recebe do próprio condomínio', () => {
    expect(wantsPush(target({ condominiumIds: ['c1'] }), alert())).toBe(true);
    expect(wantsPush(target({ condominiumIds: ['c2'] }), alert())).toBe(false);
    expect(wantsPush(target({ condominiumIds: ['c1'] }), alert({ condominiumId: null }))).toBe(false);
  });
  it('administradora recebe de todos os condomínios dela; restrito sem vínculo não recebe nada', () => {
    const t = target({ condominiumIds: ['c1', 'c2'] });
    expect(['c1', 'c2', 'c3'].map((c) => wantsPush(t, alert({ condominiumId: c })))).toEqual([true, true, false]);
    expect(buildMessages(t, [alert({ condominiumId: 'c2' })], icons)[0].url).toBe('/condominios/c2');
    expect(wantsPush(target({ condominiumIds: [] }), alert())).toBe(false);
  });
  it('morador recebe só o que interessa a ele, da própria unidade', () => {
    const t = target({ condominiumIds: [], unitIds: ['u1'] });
    expect(wantsPush(t, alert({ residentUnitId: 'u1' }))).toBe(true);
    expect(wantsPush(t, alert({ residentUnitId: 'u2' }))).toBe(false);
    expect(wantsPush(t, alert({ residentUnitId: null }))).toBe(false);
    expect(buildMessages(t, [alert({ residentUnitId: 'u1' }), alert({ residentUnitId: 'u2' })], icons).map((m) => m.url)).toEqual(['/morador']);
  });
  it('síndico que mora em outro condomínio recebe os dois', () => {
    const t = target({ condominiumIds: ['c1'], unitIds: ['u9'] });
    expect(buildMessages(t, [alert(), alert({ id: 'a2', condominiumId: 'c2', residentUnitId: 'u9' }), alert({ id: 'a3', condominiumId: 'c2' })], icons).map((m) => m.url)).toEqual(['/', '/morador']);
  });
  it('respeita severidade e assunto escolhidos no aparelho', () => {
    expect(wantsPush(target({ minSeverity: 'critical' }), alert())).toBe(false);
    expect(wantsPush(target({ minSeverity: 'info' }), alert({ severity: 'info' }))).toBe(true);
    expect(wantsPush(target({ topics: 'reservoirs' }), alert())).toBe(false);
    expect(wantsPush(target({ topics: 'meters' }), alert({ fromReservoir: true }))).toBe(false);
  });
});

describe('texto do aviso', () => {
  it('um aviso por alerta, com condomínio e unidade', () => {
    const [m] = buildMessages(target(), [alert({ severity: 'critical' })], icons);
    expect(m).toMatchObject({ title: 'Crítico · Vila Mariana', body: 'Unidade 101: Consumo alto', tag: 'alert-a1', url: '/alertas', urgent: true });
  });
  it('não repete o lugar que já está na mensagem e leva o síndico ao condomínio', () => {
    const [m] = buildMessages(target({ condominiumIds: ['c1'] }), [alert({ message: 'Unidade 101 com vazamento' })], icons);
    expect(m).toMatchObject({ body: 'Unidade 101 com vazamento', url: '/' });
  });
  it('traduz o trecho técnico das regras', () => {
    expect(friendly('Nível baixo: level_percent = 10.5 (< 20)')).toBe('Nível baixo: nível em 10,5% (alerta abaixo de 20%)');
    expect(friendly('Vazão alta: flow = 3 (≥ 2.5)')).toBe('Vazão alta: vazão em 3 m³/h (alerta a partir de 2,5 m³/h)');
    expect(friendly('Consumo contínuo (3 h)')).toBe('Consumo contínuo (3 h)');
  });
  it('muitos alertas juntos viram um resumo, contando só os que o aparelho quer', () => {
    const many = [1, 2, 3, 4].map((n) => alert({ id: `a${n}`, severity: n === 1 ? 'critical' : 'warning' }));
    const out = buildMessages(target(), [...many, alert({ id: 'x', severity: 'info' })], icons);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: '4 novos alertas (1 crítico)', body: 'Vila Mariana', urgent: true });
  });
});

describe('endereço do aparelho', () => {
  it('aceita só os serviços de push dos navegadores', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evilpush.apple.com/x', 'x']) expect(isPushEndpoint(bad)).toBe(false);
  });
});
