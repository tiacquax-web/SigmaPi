import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { fetchImage } from '../lib/api';

/** Foto da leitura (rota protegida). Toque para ampliar. */
export function FieldPhoto({ id, alt, path = `/admin/field/readings/${id}/photo` }: { id: string; alt: string; path?: string }) {
  const { data, error } = useQuery({ queryKey: ['field-photo', path], queryFn: () => fetchImage(path), staleTime: Infinity });
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!data) return;
    const u = URL.createObjectURL(data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [data]);
  if (error) return <div className="grid h-full place-items-center text-xs text-ink-3">Foto indisponível</div>;
  if (!url) return <div className="h-full animate-pulse bg-surface-3" />;
  return (
    <>
      <button className="block h-full w-full" onClick={() => setOpen(true)} aria-label={`Ampliar: ${alt}`}>
        <img src={url} alt={alt} className="h-full w-full object-cover" />
      </button>
      {open && (
        <button className="fixed inset-0 z-[2500] grid place-items-center bg-black/85 p-4" onClick={() => setOpen(false)} aria-label="Fechar a foto">
          <img src={url} alt={alt} className="max-h-full max-w-full object-contain" />
        </button>
      )}
    </>
  );
}
