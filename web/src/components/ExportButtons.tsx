import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useState } from 'react';
import { downloadFile, type FileFormat } from '../lib/api';
import { useToast } from './ui';

const FORMATS: { format: FileFormat; label: string; title: string; icon: typeof Download }[] = [
  { format: 'pdf', label: 'PDF', title: 'Documento pronto para enviar, com a marca', icon: FileText },
  { format: 'xlsx', label: 'Excel', title: 'Planilha com a marca', icon: FileSpreadsheet },
  { format: 'csv', label: 'CSV', title: 'Só os dados, para importar em outro sistema', icon: Download },
];

/** Baixar o mesmo relatório em PDF, Excel ou CSV. */
export function ExportButtons({ path, query, filename, disabled }: { path: string; query: Parameters<typeof downloadFile>[1]; filename: string; disabled?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<FileFormat | null>(null);
  const run = async (format: FileFormat) => {
    setBusy(format);
    try {
      await downloadFile(path, query, format, filename);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex gap-1.5">
      {FORMATS.map(({ format, label, title, icon: Icon }) => (
        <button key={format} className="btn" title={title} disabled={disabled || !!busy} onClick={() => void run(format)}>
          <Icon size={15} /> {busy === format ? 'Gerando…' : label}
        </button>
      ))}
    </div>
  );
}
