import { describe, expect, it } from 'vitest';
import { MAX_PHOTO_BYTES, parsePhoto } from './photo.js';

const url = (b: Buffer, type = 'image/jpeg') => `data:${type};base64,${b.toString('base64')}`;
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);

describe('foto da leitura', () => {
  it('reconhece o tipo pelos bytes', () => {
    expect(parsePhoto(url(jpeg, 'image/png'))?.contentType).toBe('image/jpeg');
  });
  it('recusa o que não é imagem, mesmo dizendo que é', () => {
    expect(parsePhoto(url(Buffer.from('<svg onload="alert(1)"></svg>')))).toBeNull();
    expect(parsePhoto('data:text/html;base64,AAAA')).toBeNull();
    expect(parsePhoto(undefined)).toBeNull();
  });
  it('recusa foto grande demais', () => {
    expect(parsePhoto(url(Buffer.concat([jpeg, Buffer.alloc(MAX_PHOTO_BYTES)])))).toBeNull();
  });
});
