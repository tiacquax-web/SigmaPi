import { useDevices } from '../lib/queries';
import type { DeviceKind } from '../lib/types';

/** Seleção de dispositivo de telemetria (prioriza os do tipo indicado). */
export function DevicePicker({ value, onChange, prefer }: { value: string; onChange: (v: string) => void; prefer?: DeviceKind }) {
  const { data } = useDevices();
  const list = [...(data ?? [])].sort((a, b) => Number(b.kind === prefer) - Number(a.kind === prefer) || a.name.localeCompare(b.name));
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Sem dispositivo (cadastro manual)</option>
      {list.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name} · {d.externalId}
        </option>
      ))}
    </select>
  );
}
