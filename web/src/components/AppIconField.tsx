import { ImageUp, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { readImage } from '../lib/image';
import { Field, useToast } from './ui';

/** Ícone do aplicativo no celular: opcional, sem ele o servidor monta um com a logo e a cor. */
export function AppIconField({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  return (
    <Field label="Ícone do aplicativo" hint="Quadrado, de preferência com 512 × 512 pixels e até 300 KB. Aparece na tela inicial do celular e nos avisos. Vazio usa a logo.">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-14 w-14 place-items-center overflow-hidden rounded-[13px] border border-line bg-surface-2">
          {value ? <img src={value} alt="Ícone do aplicativo" className="h-full w-full object-cover" /> : <span className="text-xs text-ink-3">Logo</span>}
        </div>
        <button type="button" className="btn" onClick={() => file.current?.click()}>
          <ImageUp size={15} /> Enviar ícone
        </button>
        {value && (
          <button type="button" className="btn btn-ghost" onClick={() => onChange('')}>
            <Trash2 size={14} /> Remover
          </button>
        )}
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/webp"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              onChange(await readImage(f));
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      </div>
    </Field>
  );
}
