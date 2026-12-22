/** Foto recebida em data URL: confere o tipo pelos bytes, não pelo que o cliente declarou. */
export interface Photo {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: Buffer;
}

export const MAX_PHOTO_BYTES = 1_500_000;

export function parsePhoto(dataUrl: string | null | undefined): Photo | null {
  const m = dataUrl?.match(/^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/]+=*)$/);
  if (!m) return null;
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.length > MAX_PHOTO_BYTES) return null;
  const contentType = sniff(bytes);
  return contentType ? { contentType, bytes } : null;
}

function sniff(b: Buffer): Photo['contentType'] | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
