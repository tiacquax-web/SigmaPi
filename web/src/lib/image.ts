const MAX_OUT = 300 * 1024;

/**
 * Prepara o logo para uso em tudo: painel, e-mail, Excel e PDF (que só aceitam PNG e JPG).
 * SVG, WebP e imagens grandes viram PNG de até 800×400; PNG e JPG pequenos ficam como estão.
 */
export async function readLogo(file: File, maxWidth = 800, maxHeight = 400): Promise<string> {
  if (!/^image\/(png|jpeg|svg\+xml|webp)$/.test(file.type)) throw new Error('Use PNG, JPG, SVG ou WebP');
  if (file.size > 8 * 1024 * 1024) throw new Error('Imagem muito grande: use uma de até 8 MB');
  // PNG entrelaçado (byte 28) não é aceito nos PDFs: passa pela conversão.
  const interlaced = file.type === 'image/png' && new Uint8Array(await file.slice(28, 29).arrayBuffer())[0] === 1;
  if (/png|jpeg/.test(file.type) && file.size <= MAX_OUT && !interlaced) return toDataUrl(file);

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error('Não foi possível ler a imagem');
    });
    // SVG sem tamanho próprio vem com 0 em alguns navegadores.
    const [w, h] = [img.naturalWidth || 600, img.naturalHeight || 200];
    const fit = Math.min(maxWidth / w, maxHeight / h);
    const scale = file.type === 'image/svg+xml' ? fit : Math.min(1, fit);
    for (const k of [1, 0.7, 0.5, 0.35]) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale * k));
      canvas.height = Math.max(1, Math.round(h * scale * k));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/png');
      if (out.length * 0.75 <= MAX_OUT) return out;
    }
    throw new Error('Logo com detalhes demais: use uma imagem mais simples ou menor');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Ícone do aplicativo: mesmo tratamento, até 512×512. */
export const readImage = (file: File) => readLogo(file, 512, 512);

function toDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Não foi possível ler a imagem'));
    r.readAsDataURL(file);
  });
}
