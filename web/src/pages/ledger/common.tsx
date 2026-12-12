import { useEffect, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Search, X } from 'lucide-react';
import type { Customer, LedgerDirection, Partner } from '@isp/shared';
import { useCustomers } from '@/lib/queries';
import { useDebounce } from '@/hooks/useDebounce';
import { fmtMoney, todayISO } from '@/lib/format';
import { Input, StatusBadge } from '@/components/ui';

/** "+৳500" green for income, "−৳500" red for expenses (direction as text sign + color). */
export function SignedAmount({ direction, amount, className }: { direction: LedgerDirection; amount: number; className?: string }) {
  return (
    <span className={clsx('num font-semibold whitespace-nowrap', direction === 'IN' ? 'text-up' : 'text-down', className)}>
      {direction === 'IN' ? '+' : '−'}
      {fmtMoney(amount)}
    </span>
  );
}

/** Signed net: green when ≥ 0, red when negative. */
export function NetAmount({ value, className }: { value: number; className?: string }) {
  return (
    <span className={clsx('num whitespace-nowrap', value >= 0 ? 'text-up' : 'text-down', className)}>
      {value < 0 ? '−' : ''}
      {fmtMoney(Math.abs(value))}
    </span>
  );
}

/** Income / Expense segmented control. */
export function DirectionToggle({ value, onChange }: { value: LedgerDirection; onChange: (v: LedgerDirection) => void }) {
  return (
    <div className="grid grid-cols-2 rounded-md bg-surface-2 p-1" role="radiogroup" aria-label="Type">
      {(['OUT', 'IN'] as const).map((d) => (
        <button
          key={d}
          type="button"
          role="radio"
          aria-checked={value === d}
          onClick={() => onChange(d)}
          className={clsx(
            'flex h-10 items-center justify-center gap-1.5 rounded text-sm font-medium transition-colors sm:h-8',
            value === d ? 'bg-surface text-strong' : 'text-muted hover:text-muted-strong',
          )}
        >
          <span className={clsx('num', d === 'IN' ? 'text-up' : 'text-down')}>{d === 'IN' ? '+' : '−'}</span>
          {d === 'IN' ? 'Income (in)' : 'Expense (out)'}
        </button>
      ))}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO timestamp → value for <input type="datetime-local"> (browser local time). */
export function toLocalInput(iso?: string | null) {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : '');

/**
 * The logged-in staff member's partner: the one linked to their account, else (no link set up yet)
 * the active, unlinked partner whose name matches theirs — full name or first name.
 */
export function myPartner(partners: Partner[] | undefined, user: { id: string; name: string } | null | undefined) {
  if (!partners || !user) return undefined;
  const active = partners.filter((p) => p.isActive);
  const linked = active.find((p) => p.userId === user.id);
  if (linked) return linked;
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const full = norm(user.name);
  const first = full.split(' ')[0] ?? '';
  const free = active.filter((p) => !p.userId);
  return free.find((p) => norm(p.name) === full) ?? (first ? free.find((p) => norm(p.name).split(' ')[0] === first) : undefined);
}

/** Single-choice pill buttons — quicker to tap than a <select>, especially on phones. */
export function ChipGroup<T extends string>({
  options,
  value,
  onChange,
  invalid,
  label,
}: {
  options: { value: T; label: ReactNode }[];
  value: T | '';
  onChange: (v: T) => void;
  invalid?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={clsx('flex flex-wrap gap-2', invalid && 'rounded-md ring-1 ring-down/60 ring-offset-4 ring-offset-surface')}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={clsx(
              'h-10 rounded-full border px-4 text-sm font-medium transition-colors sm:h-9',
              on ? 'border-primary bg-primary text-on-primary' : 'border-hairline bg-surface-2 text-muted-strong hover:border-primary/60 hover:text-strong',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export const firstOfMonth = () => `${todayISO().slice(0, 8)}01`;

/** Common date ranges for filters / reports. */
export function rangePresets() {
  const today = todayISO();
  const [y, m] = today.split('-').map(Number) as [number, number];
  const iso = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  return [
    { key: 'this-month', label: 'This month', from: iso(y, m, 1), to: today },
    { key: 'last-month', label: 'Last month', from: iso(y, m - 1, 1), to: iso(y, m, 0) },
    { key: 'last-3', label: 'Last 3 months', from: iso(y, m - 2, 1), to: today },
    { key: 'last-12', label: 'Last 12 months', from: iso(y, m - 11, 1), to: today },
    { key: 'this-year', label: 'This year', from: iso(y, 1, 1), to: today },
    { key: 'last-year', label: 'Last year', from: iso(y - 1, 1, 1), to: iso(y - 1, 12, 31) },
  ];
}

type PickedCustomer = Pick<Customer, 'id' | 'customerCode' | 'name' | 'phone'>;

/** Inline customer search (name, phone, code, PPPoE, RADIUS ID) with a dropdown of matches. */
export function CustomerSearch({
  value,
  onChange,
  invalid,
}: {
  value: PickedCustomer | null;
  onChange: (c: PickedCustomer | null) => void;
  invalid?: boolean;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const q = useDebounce(text.trim());
  const ref = useRef<HTMLDivElement>(null);
  const { data, isFetching } = useCustomers({ q: q || undefined, page: 1, pageSize: 6, sort: 'name', order: 'asc' });

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  if (value) {
    return (
      <div className="flex h-10 items-center gap-3 rounded-md border border-hairline bg-input px-4">
        <div className="min-w-0 flex-1 truncate text-sm">
          <span className="font-medium text-strong">{value.name}</span>
          <span className="num ml-2 text-xs text-muted">{value.customerCode} · {value.phone}</span>
        </div>
        <button type="button" onClick={() => onChange(null)} className="rounded p-0.5 text-muted hover:text-strong" aria-label="Clear customer">
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <Input
        placeholder="Search name, phone, code, PPPoE or RADIUS ID…"
        leading={<Search className="size-4" />}
        value={text}
        invalid={invalid}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
        aria-label="Search customer"
      />
      {open && (
        <ul
          className={clsx(
            'absolute inset-x-0 top-11 z-10 max-h-64 overflow-y-auto rounded-lg border border-hairline bg-surface py-1 shadow-xl',
            isFetching && 'opacity-70',
          )}
        >
          {!data?.data.length ? (
            <li className="px-4 py-3 text-sm text-muted">{isFetching ? 'Searching…' : 'No customers found'}</li>
          ) : (
            data.data.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(c);
                    setText('');
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-strong">{c.name}</p>
                    <p className="num truncate text-xs text-muted">{c.customerCode} · {c.phone} · {fmtMoney(c.monthlyFee)}/mo</p>
                  </div>
                  <StatusBadge status={c.status} />
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
