'use client';

import Link from 'next/link';
import { Children, cloneElement, isValidElement, useId, useState, type ButtonHTMLAttributes, type ReactElement, type Ref, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { t } from '@/i18n';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-navy-800 text-mist-50 hover:bg-navy-700',
  accent: 'bg-accent-400 text-navy-950 hover:bg-accent-300',
  secondary: 'border border-navy-800/25 bg-white text-navy-900 hover:border-navy-800/60',
  ghost: 'text-charcoal-900 hover:bg-charcoal-900/5',
  danger: 'bg-earth-clay text-white hover:brightness-110',
};
const base =
  'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 disabled:cursor-not-allowed disabled:opacity-50';

export function Button({ variant = 'primary', className, loading, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button className={cx(base, variants[variant], className)} disabled={loading || rest.disabled} aria-busy={loading || undefined} {...rest}>
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function LinkButton({ href, variant = 'primary', className, children }: { href: string; variant?: Variant; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={cx(base, variants[variant], className)}>
      {children}
    </Link>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={cx('inline-block animate-spin rounded-full border-2 border-current border-r-transparent', small ? 'h-4 w-4' : 'h-6 w-6')} aria-hidden="true" />;
}

export function Loading({ label = t('common.loading') }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 py-10 text-charcoal-600">
      <Spinner /> <span>{label}</span>
    </div>
  );
}

export function Card({ children, className, as: Tag = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' }) {
  // Only apply default surface/border colours when the caller does not override them.
  const customBg = /(^|\s)bg-/.test(className ?? '');
  const customBorder = /(^|\s)border-(accent|navy|earth|charcoal|mist)/.test(className ?? '');
  return <Tag className={cx('rounded-2xl border p-5 shadow-card sm:p-6', !customBg && 'bg-white', !customBorder && 'border-charcoal-900/10', className)}>{children}</Tag>;
}

export function PageHeader({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-2xl font-semibold text-charcoal-900 sm:text-3xl">{title}</h1>
        {intro && <p className="mt-1 max-w-2xl text-charcoal-600">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

type Tone = 'neutral' | 'accent' | 'green' | 'red' | 'blue';
const tones: Record<Tone, string> = {
  neutral: 'bg-charcoal-900/5 text-charcoal-800',
  accent: 'bg-accent-100 text-accent-800',
  green: 'bg-[#E4EBDD] text-[#34432A]',
  red: 'bg-[#F6E1DA] text-[#7A3522]',
  blue: 'bg-[#E3E8EE] text-[#2B3A4A]',
};

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: Tone }) {
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', tones[tone])}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  DELIVERED: 'green', PAID: 'green', COMPLETED: 'green', STORED: 'green', APPROVED: 'green', RESOLVED: 'green', ACTIVE: 'green', PUBLISHED: 'green', ALLOWED: 'green', GOOD: 'green',
  CUSTOMER_APPROVAL_REQUIRED: 'accent', REQUESTED: 'accent', QUOTATION_PENDING: 'accent', PAYMENT_PENDING: 'accent', SENT: 'accent', PENDING: 'accent', WAITING_FOR_CUSTOMER: 'accent', PENDING_PAYMENT: 'accent', INSPECTION_PENDING: 'accent', RESTRICTED: 'accent', UNVERIFIED: 'accent',
  FAILED: 'red', CANCELLED: 'red', EXCEPTION: 'red', SUSPENDED: 'red', DAMAGED: 'red', NOT_ALLOWED: 'red', REFUNDED: 'blue', PARTIALLY_REFUNDED: 'blue',
  IN_TRANSIT: 'blue', CUSTOMS: 'blue', OUT_FOR_DELIVERY: 'blue', PICKED_UP: 'blue', SHIPPED: 'blue',
};

/** Renders a status via the dictionary (status.<entity>.<VALUE>) — never raw codes. */
/** The words for a shipment status: a one-item shipment is "Shipping requested", never "Consolidation requested". */
export function shipmentStatusLabel(status: string, itemCount?: number) {
  const single = itemCount === 1 ? t(`status.shipmentSingle.${status}`) : undefined;
  return single && single !== `status.shipmentSingle.${status}` ? single : t(`status.shipment.${status}`);
}

export function StatusBadge({ entity, status, itemCount }: { entity: string; status: string; /** Shipments: how many items, so one item is not called a consolidation. */ itemCount?: number }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{entity === 'shipment' ? shipmentStatusLabel(status, itemCount) : t(`status.${entity}.${status}`)}</Badge>;
}

/** "My Locker › Item name": every link but the last; the last is the current page. */
export function Breadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label={t('common.breadcrumb')} className="mb-3 text-sm text-charcoal-600">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, n) => (
          <li key={it.label} className="flex items-center gap-1.5">
            {n > 0 && <span aria-hidden="true">›</span>}
            {it.href ? <Link href={it.href} className="font-semibold text-navy-800 underline underline-offset-2">{it.label}</Link> : <span aria-current="page" className="text-charcoal-900">{it.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: 'info' | 'warning' | 'error' | 'success'; title?: string; children?: ReactNode }) {
  const styles = {
    info: 'border-charcoal-900/15 bg-mist-100',
    warning: 'border-accent-400 bg-accent-50',
    error: 'border-earth-clay bg-[#F6E1DA]',
    success: 'border-earth-sage bg-[#E4EBDD]',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-xl border-l-4 px-4 py-3 text-sm text-charcoal-900', styles)}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={title ? 'mt-1' : ''}>{children}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error?: { message: string; code?: string }; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <Alert tone="error" title={t('common.errorGeneric')}>
      <p>{error.message}</p>
      {onRetry && (
        <button className="mt-2 font-semibold underline" onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
    </Alert>
  );
}

export function EmptyState({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-charcoal-900/20 bg-mist-50 px-6 py-12 text-center">
      <p className="text-charcoal-600">{title}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form fields — every input has a visible label and an associated error message.
// ---------------------------------------------------------------------------

interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
}

function FieldShell({ id, label, error, hint, optional, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-charcoal-900">
        {label} {optional && <span className="font-normal text-charcoal-500">({t('common.optional')})</span>}
      </label>
      {children}
      {hint && !error && (typeof hint === 'string' ? <p id={`${id}-hint`} className="text-xs text-charcoal-600">{hint}</p> : <div id={`${id}-hint`}>{hint}</div>)}
      {error && <p id={`${id}-error`} className="text-xs font-semibold text-[#7A3522]">{error}</p>}
    </div>
  );
}

const inputCls =
  'w-full rounded-xl border border-charcoal-900/20 bg-white px-3.5 py-2.5 text-sm text-charcoal-900 placeholder:text-charcoal-500 focus:border-navy-700 focus:outline-none focus:ring-2 focus:ring-navy-200 aria-[invalid=true]:border-earth-clay';

function describedBy(id: string, error?: string, hint?: ReactNode) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

/** What is wrong with a field, in our wording (not the browser's), from its HTML constraints. */
function validityMessage(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  const v = el.validity;
  const input = el as HTMLInputElement;
  if (v.valueMissing) return t('common.fieldErrors.required');
  if (v.typeMismatch) return input.type === 'url' ? t('common.fieldErrors.url') : t('common.fieldErrors.email');
  if (v.tooShort) return t('common.fieldErrors.minLength', { min: input.minLength });
  if (v.rangeUnderflow) return t('common.fieldErrors.min', { min: input.min });
  if (v.rangeOverflow) return t('common.fieldErrors.max', { max: input.max });
  if (v.badInput || v.stepMismatch) return t('common.fieldErrors.number');
  if (v.patternMismatch) return el.title || t('common.fieldErrors.pattern');
  return t('common.fieldErrors.invalid');
}

// When a form is submitted with several invalid fields the browser fires `invalid` on each, in order:
// only the first should take focus.
let focusClaimed = false;

type FieldEl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/**
 * Inline validation for every field: when the browser finds a field invalid on submit, its own pop-up
 * bubble is replaced by our styled message under the field, the first invalid field gets focus, and the
 * message clears as soon as the person edits it. An `error` passed in (server or custom rules) wins.
 */
function useInlineError<E extends FieldEl>(error: string | undefined, handlers: { onInvalid?: React.FormEventHandler<E>; onInput?: React.FormEventHandler<E> }) {
  const [local, setLocal] = useState<string>();
  return {
    error: error ?? local,
    onInvalid: (e: React.FormEvent<E>) => {
      e.preventDefault(); // no browser bubble
      setLocal(validityMessage(e.currentTarget));
      if (!focusClaimed) {
        focusClaimed = true;
        e.currentTarget.focus();
        setTimeout(() => { focusClaimed = false; }, 0);
      }
      handlers.onInvalid?.(e);
    },
    onInput: (e: React.FormEvent<E>) => {
      if (local) setLocal(undefined);
      handlers.onInput?.(e);
    },
  };
}

export function Input({ label, error, hint, optional, className, onInvalid, onInput, ...rest }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const f = useInlineError<HTMLInputElement>(error, { onInvalid, onInput });
  return (
    <FieldShell id={id} label={label} error={f.error} hint={hint} optional={optional}>
      <input id={id} className={cx(inputCls, className)} aria-invalid={!!f.error || undefined} aria-describedby={describedBy(id, f.error, hint)} required={!optional && rest.required} {...rest} onInvalid={f.onInvalid} onInput={f.onInput} />
    </FieldShell>
  );
}

export function Select({ label, error, hint, optional, children, className, onInvalid, onInput, ...rest }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  const f = useInlineError<HTMLSelectElement>(error, { onInvalid, onInput });
  return (
    <FieldShell id={id} label={label} error={f.error} hint={hint} optional={optional}>
      <select id={id} className={cx(inputCls, className)} aria-invalid={!!f.error || undefined} aria-describedby={describedBy(id, f.error, hint)} {...rest} onInvalid={f.onInvalid} onInput={f.onInput}>
        {children}
      </select>
    </FieldShell>
  );
}

export function Textarea({ label, error, hint, optional, className, onInvalid, onInput, ...rest }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  const id = useId();
  const f = useInlineError<HTMLTextAreaElement>(error, { onInvalid, onInput });
  return (
    <FieldShell id={id} label={label} error={f.error} hint={hint} optional={optional}>
      <textarea id={id} rows={4} className={cx(inputCls, className)} aria-invalid={!!f.error || undefined} aria-describedby={describedBy(id, f.error, hint)} {...rest} onInvalid={f.onInvalid} onInput={f.onInput} />
    </FieldShell>
  );
}

export function Checkbox({ label, error, onInvalid, onInput, ...rest }: { label: ReactNode; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const f = useInlineError<HTMLInputElement>(error, { onInvalid, onInput });
  return (
    <div>
      <div className="flex items-start gap-3">
        <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 rounded border-charcoal-900/30 accent-navy-800" aria-invalid={!!f.error || undefined} aria-describedby={f.error ? `${id}-error` : undefined} {...rest} onInvalid={f.onInvalid} onInput={f.onInput} />
        <label htmlFor={id} className="text-sm text-charcoal-800">
          {label}
        </label>
      </div>
      {f.error && <p id={`${id}-error`} className="mt-1 text-xs font-semibold text-[#7A3522]">{f.error}</p>}
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      <span aria-live="polite">{copied ? t('common.copied') : label}</span>
    </Button>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-charcoal-600">{label}</p>
      <p className="mt-1 text-2xl font-bold text-charcoal-900">{value}</p>
      {sub && <p className="text-xs text-charcoal-600">{sub}</p>}
    </div>
  );
}

/**
 * A data table that becomes a stack of cards below 768 px: every row is a card and every cell shows its
 * column heading above its value, so Status and "What happens next" are always in view and nothing needs
 * sideways scrolling. Explicit roles keep it a table for screen readers when the layout changes.
 */
export function DataTable({ head, children, caption }: { head: string[]; children: ReactNode; caption?: string }) {
  const rows = Children.toArray(children).map((row) =>
    isValidElement<{ children?: ReactNode }>(row) && row.type === 'tr'
      ? cloneElement(
          row as ReactElement<{ children?: ReactNode; className?: string; role?: string }>,
          { role: 'row', className: 'mb-3 block rounded-2xl border border-charcoal-900/10 bg-white p-4 shadow-sm last:mb-0 md:mb-0 md:table-row md:rounded-none md:border-0 md:bg-transparent md:p-0 md:shadow-none' },
          Children.toArray(row.props.children).map((cell, i) => (isValidElement<{ label?: string }>(cell) ? cloneElement(cell, { label: head[i] }) : cell)),
        )
      : row,
  );
  return (
    <div className="md:overflow-x-auto md:rounded-2xl md:border md:border-charcoal-900/10 md:bg-white">
      <table role="table" className="block w-full text-left text-sm md:table md:min-w-[640px]">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="hidden bg-mist-100 text-xs uppercase tracking-wider text-charcoal-600 md:table-header-group">
          <tr role="row">
            {head.map((h) => (
              <th key={h} role="columnheader" scope="col" className="px-4 py-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block md:table-row-group md:divide-y md:divide-charcoal-900/5">{rows}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className, label }: { children?: ReactNode; className?: string; label?: string }) {
  return (
    <td role="cell" className={cx('block py-1.5 align-top md:table-cell md:px-4 md:py-3', className)}>
      {label && <span className="block text-xs font-semibold uppercase tracking-wider text-charcoal-600 md:hidden">{label}</span>}
      {children}
    </td>
  );
}

export function DefinitionList({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-semibold uppercase tracking-wider text-charcoal-600">{k}</dt>
          <dd className="mt-0.5 text-sm text-charcoal-900">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export { cx };

/**
 * A wide table in a box that scrolls sideways on narrow screens. It always says so ("Swipe sideways…") and the box can
 * be scrolled with the keyboard, so nobody misses the columns that are out of sight.
 */
export function ScrollableTable({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  return (
    <div data-scroll-hint>
      <p className="mb-2 text-xs text-muted sm:hidden" data-testid="scroll-hint"><span aria-hidden="true">⇆ </span>{t('common.scrollHint')}</p>
      <div role="region" aria-label={label} tabIndex={0} className={cx('overflow-x-auto', className)}>{children}</div>
    </div>
  );
}
