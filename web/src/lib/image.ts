/** Lê uma imagem como data URL (o servidor aceita até ~300 KB). */
export function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|svg\+xml|webp)$/.test(file.type)) return reject(new Error('Use PNG, JPG, SVG ou WebP'));
    if (file.size > 300 * 1024) return reject(new Error('Imagem muito grande: use uma de até 300 KB'));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Não foi possível ler a imagem'));
    r.readAsDataURL(file);
  });
}
