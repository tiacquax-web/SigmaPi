/** Lado maior da foto enviada: suficiente para ler os dígitos do visor, com cerca de 150 KB. */
const MAX_SIDE = 1280;

/** Reduz a foto da câmera e devolve em JPEG (data URL), já na orientação certa. */
export async function shrinkPhoto(file: Blob): Promise<string> {
  const img = await load(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img.source, 0, 0, canvas.width, canvas.height);
  img.close();
  return canvas.toDataURL('image/jpeg', 0.75);
}

async function load(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  const url = URL.createObjectURL(file);
  try {
    // <img> respeita a orientação EXIF em todos os navegadores atuais.
    const el = new Image();
    el.src = url;
    await el.decode();
    return { source: el, width: el.naturalWidth, height: el.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('Não foi possível abrir a foto. Tire outra.');
  }
}
