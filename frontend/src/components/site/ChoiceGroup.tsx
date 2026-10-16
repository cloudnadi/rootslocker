'use client';

import { useId } from 'react';
import { cx } from '@/components/ui';

/** Accessible single-choice "pill" group built on native radio buttons (keyboard arrows work). */
export function ChoiceGroup<T extends string | number>({
  legend,
  name,
  value,
  options,
  onChange,
  hint,
  error,
}: {
  legend: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  hint?: string;
  error?: string;
}) {
  const id = useId();
  return (
    <fieldset aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}>
      <legend className="mb-2 text-sm font-semibold text-charcoal-900">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={String(o.value)}
            className={cx(
              'cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brass-600 motion-reduce:transition-none',
              value === o.value ? 'border-forest-800 bg-forest-800 text-ivory-50' : 'border-line bg-white text-charcoal-900 hover:border-forest-700',
            )}
          >
            <input type="radio" name={name} value={String(o.value)} checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
      {hint && !error && <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted">{hint}</p>}
      {error && <p id={`${id}-err`} className="mt-1.5 text-xs font-semibold text-[#7A3522]">{error}</p>}
    </fieldset>
  );
}
