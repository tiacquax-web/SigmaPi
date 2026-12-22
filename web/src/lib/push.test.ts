import { describe, expect, it } from 'vitest';
import { deviceLabel, isIos, keyBytes } from './push';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';

describe('aparelho', () => {
  it('reconhece iPhone e iPad (que se apresenta como Mac)', () => {
    expect(isIos(IPHONE, 5)).toBe(true);
    expect(isIos(MAC, 5)).toBe(true);
    expect(isIos(MAC, 0)).toBe(false);
    expect(isIos(ANDROID, 5)).toBe(false);
  });
  it('dá um nome fácil de reconhecer na lista', () => {
    expect(deviceLabel(IPHONE, 5)).toBe('iPhone · Safari');
    expect(deviceLabel(MAC, 5)).toBe('iPad · Safari');
    expect(deviceLabel(ANDROID, 5)).toBe('Android · Chrome');
    expect(deviceLabel(EDGE, 0)).toBe('Windows · Edge');
  });
  it('converte a chave do servidor (base64url)', () => {
    expect([...keyBytes('-_8A')]).toEqual([251, 255, 0]);
  });
});
