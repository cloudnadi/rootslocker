'use client';

import { COUNTRIES, EU_MEMBER_STATES, groupDestinations } from '@rootslocker/shared';
import { useState } from 'react';

/**
 * Pick destination countries by name instead of typing 2-letter codes. The 27 European Union
 * member states are grouped under "Europe" with a one-click select/clear. Values are submitted
 * as repeated `name` checkboxes (read them with FormData.getAll).
 */
export function CountryChecklist({ name, label, defaultValue }: { name: string; label: string; defaultValue: readonly string[] }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(defaultValue.map((c) => c.toUpperCase())));
  const { europe, other } = groupDestinations(COUNTRIES.map((c) => c.code));
  const toggle = (code: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(code);
      else next.delete(code);
      return next;
    });
  const setEurope = (on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const c of EU_MEMBER_STATES) {
        if (on) next.add(c);
        else next.delete(c);
      }
      return next;
    });
  const euCount = EU_MEMBER_STATES.filter((c) => selected.has(c)).length;
  // Codes saved earlier that are not in our country list would otherwise be dropped silently.
  const unknown = [...selected].filter((c) => !COUNTRIES.some((x) => x.code === c));

  const group = (title: string, items: { code: string; name: string }[]) => (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((c) => (
          <li key={c.code}>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={name} value={c.code} checked={selected.has(c.code)} onChange={(e) => toggle(c.code, e.target.checked)} />
              {c.name} <span className="text-xs text-muted">{c.code}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>Europe (European Union): {euCount} of {EU_MEMBER_STATES.length} selected</span>
        <button type="button" className="font-semibold underline" onClick={() => setEurope(true)}>Select all {EU_MEMBER_STATES.length} EU countries</button>
        <button type="button" className="font-semibold underline" onClick={() => setEurope(false)}>Clear EU</button>
      </div>
      {group('Europe (European Union)', europe)}
      {group('Rest of the world', other)}
      {unknown.map((c) => <input key={c} type="hidden" name={name} value={c} />)}
    </fieldset>
  );
}
