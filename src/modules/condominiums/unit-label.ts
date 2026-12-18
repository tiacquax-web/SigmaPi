/** Separa "Torre A - 101", "Bloco 2 Apto 34", "Apto 101 - Bloco A" etc. em bloco e número. */
export function splitUnit(s: string): { block: string; number: string } {
  const t = s.trim();
  // "Apto 101 - Bloco A" / "Ap 12 Torre 3": unidade antes do bloco
  const rev = t.match(/^(?:apto\.?|ap\.?|apartamento|unidade)\s*([\w-]+)[\s·\-/,]+((?:bloco|torre|bl\.?)\s*[\w-]+)$/i);
  if (rev) return { block: rev[2].trim(), number: rev[1] };
  const m = t.match(/^(.*?)[\s·\-/,]+(?:apto\.?|ap\.?|apartamento|unidade|casa|loja|sala)?\s*([\w-]+)$/i);
  if (m && m[1] && /\d|bloco|torre|ed/i.test(m[1])) return { block: m[1].trim().replace(/[\s·\-/,]+$/, ''), number: m[2] };
  return { block: '', number: t.replace(/^(apto\.?|ap\.?|apartamento|unidade)\s*/i, '') };
}
