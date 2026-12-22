import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { parseBr, toBr } from '../../lib/billing';

/** Campo numérico com vírgula decimal. Texto inválido fica marcado e vale NaN para quem usa. */
export function NumberInput({ value, onChange, className, ...rest }: { value: number | null | undefined; onChange: (v: number | null) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(toBr(value));
  useEffect(() => {
    // Só troca o texto quando o valor mudou por fora (não enquanto a pessoa digita "1," ou "1,0").
    setText((t) => (Object.is(parseBr(t), value ?? null) ? t : Number.isNaN(value) ? t : toBr(value)));
  }, [value]);
  const invalid = Number.isNaN(parseBr(text));
  return (
    <input
      {...rest}
      className={clsx('input tabular', invalid && 'border-critical', className)}
      inputMode="decimal"
      aria-invalid={invalid}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseBr(e.target.value));
      }}
    />
  );
}
