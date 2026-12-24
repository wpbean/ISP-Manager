import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { clsx } from 'clsx';
import { useCustomers } from '@/lib/queries';
import { useDebounce } from '@/hooks/useDebounce';
import { Input, StatusBadge } from '@/components/ui';

const RESULTS_ID = 'header-customer-results';

/**
 * Find a customer from any page: pick a match to open it, or press Enter to see every match
 * on the Customers list (`/customers?q=…`).
 */
export function HeaderSearch({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = text.trim();
  const q = useDebounce(typed);
  const { data, isError, isPlaceholderData } = useCustomers({ q, page: 1, pageSize: 8, sort: 'name', order: 'asc' }, !!q);

  // Rows are only shown (and selectable by keyboard) when they belong to the text in the box.
  const ready = !!data && !isPlaceholderData && q === typed;
  const rows = ready ? data.data : [];
  const showPanel = open && !!typed;
  const listUrl = `/customers?q=${encodeURIComponent(typed)}`;

  useEffect(() => setActive(-1), [typed]);

  const finish = () => {
    setText('');
    setOpen(false);
    ref.current?.querySelector('input')?.blur();
    onDone?.();
  };
  const go = (to: string) => {
    navigate(to);
    finish();
  };

  return (
    <div
      ref={ref}
      className="relative w-full"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Input
        autoFocus={autoFocus}
        placeholder="Search customers…"
        leading={<Search className="size-4" />}
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onClear={() => setText('')}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            if (showPanel) setOpen(false);
            else onDone?.();
          } else if (e.key === 'Enter' && typed) {
            const row = showPanel ? rows[active] : undefined;
            go(row ? `/customers/${row.id}` : listUrl);
          } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
            e.preventDefault();
            setOpen(true);
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActive((i) => (i < 0 && step < 0 ? rows.length - 1 : (i + step + rows.length) % rows.length));
          }
        }}
        autoComplete="off"
        role="combobox"
        aria-label="Search customers"
        aria-expanded={showPanel}
        aria-controls={RESULTS_ID}
        aria-activedescendant={showPanel && rows[active] ? `${RESULTS_ID}-${active}` : undefined}
      />

      {showPanel && (
        <div
          // Keep focus in the input so the blur handler doesn't close the panel before the click lands.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-12 overflow-hidden rounded-lg border border-hairline bg-surface shadow-xl"
        >
          <div id={RESULTS_ID} role="listbox" aria-label="Customers" className="max-h-[60dvh] overflow-y-auto">
            {rows.map((c, i) => (
              <Link
                key={c.id}
                id={`${RESULTS_ID}-${i}`}
                role="option"
                aria-selected={i === active}
                to={`/customers/${c.id}`}
                onClick={finish}
                onMouseEnter={() => setActive(i)}
                className={clsx('flex items-center gap-3 px-4 py-2.5', i === active && 'bg-surface-2')}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-strong">{c.name}</p>
                  <p className="num truncate text-xs text-muted">{c.customerCode} · {c.phone}</p>
                </div>
                <StatusBadge status={c.status} />
              </Link>
            ))}
          </div>
          {!rows.length ? (
            <p className="px-4 py-3 text-sm text-muted" role="status">
              {ready ? 'No customers found' : isError ? 'Search failed. Please try again.' : 'Searching…'}
            </p>
          ) : (
            <Link
              to={listUrl}
              onClick={finish}
              className="block border-t border-hairline px-4 py-2.5 text-[13px] font-medium text-accent hover:bg-surface-2"
            >
              View all <span className="num">{data?.meta.total}</span> in Customers
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
