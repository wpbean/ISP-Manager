import { useState } from 'react';
import { clsx } from 'clsx';
import { BarChart3, Table2 } from 'lucide-react';
import { PAYMENT_METHOD_LABELS, type LedgerDirection, type LedgerReport } from '@isp/shared';
import { useLedgerReport, usePartners } from '@/lib/queries';
import { fmtCompactMoney, fmtDate, fmtMoney, monthLabel } from '@/lib/format';
import { BarTrend } from '@/components/BarTrend';
import { Card, CardHeader, EmptyState, Input, Select, Skeleton } from '@/components/ui';
import { NetAmount, rangePresets } from './common';

type Series = 'out' | 'in' | 'net';
const SERIES_LABEL: Record<Series, string> = { out: 'Expenses', in: 'Income', net: 'Net' };

function Segmented<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: React.ReactNode }[] }) {
  return (
    <div className="flex rounded-md bg-surface-2 p-0.5" role="group">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          onClick={() => onChange(it.value)}
          aria-pressed={value === it.value}
          className={clsx('flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium', value === it.value ? 'bg-surface text-strong' : 'text-muted')}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Ranked horizontal bars (single hue, labelled values) — one per category. */
function CategoryBars({ rows, direction, total }: { rows: LedgerReport['byCategory']; direction: LedgerDirection; total: number }) {
  const list = rows.filter((r) => r.direction === direction);
  if (!list.length) return <EmptyState title={direction === 'OUT' ? 'No expenses' : 'No income'} message="Nothing recorded in this range." />;
  const max = Math.max(...list.map((r) => r.total));
  return (
    <ul className="space-y-3 px-6 pb-6">
      {list.map((r) => (
        <li key={r.categoryId}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-muted-strong">{r.name} <span className="num text-xs text-muted">· {r.count}</span></span>
            <span className="shrink-0">
              <span className="num font-medium text-strong">{fmtMoney(r.total)}</span>
              <span className="num ml-2 inline-block w-10 text-right text-xs text-muted">{total ? ((r.total / total) * 100).toFixed(0) : 0}%</span>
            </span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-sm bg-surface-2">
            <div className="h-full rounded-sm" style={{ width: `${(r.total / max) * 100}%`, background: 'var(--chart-bar)' }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ReportsTab() {
  const presets = rangePresets();
  const [preset, setPreset] = useState('last-12');
  const [from, setFrom] = useState(presets.find((p) => p.key === 'last-12')!.from);
  const [to, setTo] = useState(presets.find((p) => p.key === 'last-12')!.to);
  const [partnerId, setPartnerId] = useState('');
  const [series, setSeries] = useState<Series>('out');
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const { data: partners } = usePartners();
  const { data, isLoading, isFetching } = useLedgerReport({ from, to, partnerId: partnerId || undefined });

  const choosePreset = (key: string) => {
    setPreset(key);
    const p = presets.find((x) => x.key === key);
    if (p) {
      setFrom(p.from);
      setTo(p.to);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-3 px-6 py-4 lg:flex-row lg:items-center">
        <p className="text-sm font-medium text-strong lg:mr-auto">
          Report for <span className="num">{fmtDate(from)}</span> – <span className="num">{fmtDate(to)}</span>
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:flex">
          <Select value={preset} onChange={(e) => choosePreset(e.target.value)} className="lg:w-40" aria-label="Range">
            {presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            <option value="custom">Custom range</option>
          </Select>
          <Input type="date" numeric value={from} max={to} onChange={(e) => { setPreset('custom'); setFrom(e.target.value); }} aria-label="From date" />
          <Input type="date" numeric value={to} min={from} onChange={(e) => { setPreset('custom'); setTo(e.target.value); }} aria-label="To date" />
          <Select value={partnerId} onChange={(e) => setPartnerId(e.target.value)} className="lg:w-44" aria-label="Partner">
            <option value="">All partners</option>
            {partners?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </div>
      </Card>

      {isLoading || !data ? (
        <div className="space-y-4">
          <Skeleton className="h-32 rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : (
        <div className={clsx('space-y-6', isFetching && 'opacity-70')}>
          <Card className="grid gap-8 p-6 sm:grid-cols-2 md:p-8 xl:grid-cols-4">
            <div>
              <p className="text-[13px] font-medium text-muted">Net result</p>
              <p className="mt-2 text-[36px] leading-[1.1] font-bold tracking-tight"><NetAmount value={data.totals.net} /></p>
              <p className="mt-2 text-xs text-muted">{data.totals.net >= 0 ? 'Profit' : 'Loss'} · income − expenses</p>
            </div>
            <div>
              <p className="text-[13px] font-medium text-muted">Income</p>
              <p className="num mt-2 text-2xl font-bold text-up">+{fmtMoney(data.totals.in)}</p>
            </div>
            <div>
              <p className="text-[13px] font-medium text-muted">Expenses</p>
              <p className="num mt-2 text-2xl font-bold text-down">−{fmtMoney(data.totals.out)}</p>
              <p className="mt-2 text-xs text-muted">
                <span className="num text-muted-strong">{data.totals.in ? ((data.totals.out / data.totals.in) * 100).toFixed(0) : '—'}%</span> of income
              </p>
            </div>
            <div>
              <p className="text-[13px] font-medium text-muted">Entries</p>
              <p className="num mt-2 text-2xl font-bold text-strong">{data.totals.entries}</p>
              <p className="mt-2 text-xs text-muted">
                Avg / month <span className="num text-muted-strong">{fmtMoney(data.monthly.length ? data.totals.out / data.monthly.length : 0)}</span> spent
              </p>
            </div>
          </Card>

          <Card>
            <CardHeader
              title={`Monthly ${SERIES_LABEL[series].toLowerCase()}`}
              subtitle={series === 'net' ? 'Income minus expenses per month (below zero = loss)' : `Total ${SERIES_LABEL[series].toLowerCase()} per month`}
              action={
                <div className="flex flex-wrap justify-end gap-2">
                  <Segmented value={series} onChange={setSeries} items={(['out', 'in', 'net'] as const).map((s) => ({ value: s, label: SERIES_LABEL[s] }))} />
                  <Segmented
                    value={view}
                    onChange={setView}
                    items={[
                      { value: 'chart', label: <><BarChart3 className="size-3.5" /> Chart</> },
                      { value: 'table', label: <><Table2 className="size-3.5" /> Table</> },
                    ]}
                  />
                </div>
              }
            />
            <div className="px-4 pb-5 md:px-6">
              {view === 'chart' ? (
                <BarTrend data={data.monthly} valueKey={series} format={fmtMoney} tickFormat={fmtCompactMoney} height={320} />
              ) : (
                <div className="scrollbar-thin max-h-[320px] overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-muted">
                        <th className="py-2 text-left font-medium">Month</th>
                        <th className="py-2 text-right font-medium">Income</th>
                        <th className="py-2 text-right font-medium">Expenses</th>
                        <th className="py-2 text-right font-medium">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...data.monthly].reverse().map((m) => (
                        <tr key={m.month} className="border-t border-hairline">
                          <td className="py-2 text-muted-strong">{monthLabel(m.month)} <span className="num">{m.month.slice(0, 4)}</span></td>
                          <td className="num py-2 text-right text-strong">{fmtMoney(m.in)}</td>
                          <td className="num py-2 text-right text-strong">{fmtMoney(m.out)}</td>
                          <td className="py-2 text-right"><NetAmount value={m.net} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title="Expenses by category" subtitle={<>Total <span className="num">{fmtMoney(data.totals.out)}</span></>} />
              <CategoryBars rows={data.byCategory} direction="OUT" total={data.totals.out} />
            </Card>
            <Card>
              <CardHeader title="Income by category" subtitle={<>Total <span className="num">{fmtMoney(data.totals.in)}</span></>} />
              <CategoryBars rows={data.byCategory} direction="IN" total={data.totals.in} />
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title="By partner" subtitle="Money each partner received and paid for the business in this range" />
              {!data.byPartner.length ? (
                <EmptyState title="No entries" />
              ) : (
                <div className="overflow-x-auto pb-2">
                  <table className="w-full text-sm">
                    <thead className="border-y border-hairline">
                      <tr className="text-xs text-muted">
                        <th className="px-6 py-2 text-left font-medium">Partner</th>
                        <th className="px-4 py-2 text-right font-medium">Received</th>
                        <th className="px-4 py-2 text-right font-medium">Paid</th>
                        <th className="px-6 py-2 text-right font-medium">Holding</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byPartner.map((p) => (
                        <tr key={p.partnerId} className="border-b border-hairline last:border-0">
                          <td className="px-6 py-3 font-medium text-strong">{p.name}</td>
                          <td className="num px-4 py-3 text-right text-up">+{fmtMoney(p.in)}</td>
                          <td className="num px-4 py-3 text-right text-down">−{fmtMoney(p.out)}</td>
                          <td className="px-6 py-3 text-right"><NetAmount value={p.in - p.out} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card>
              <CardHeader title="By payment method" subtitle="Cash, mobile banking and bank" />
              {!data.byMethod.length ? (
                <EmptyState title="No entries" />
              ) : (
                <div className="overflow-x-auto pb-2">
                  <table className="w-full text-sm">
                    <thead className="border-y border-hairline">
                      <tr className="text-xs text-muted">
                        <th className="px-6 py-2 text-left font-medium">Method</th>
                        <th className="px-4 py-2 text-right font-medium">In</th>
                        <th className="px-4 py-2 text-right font-medium">Out</th>
                        <th className="px-6 py-2 text-right font-medium">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byMethod.map((m) => (
                        <tr key={m.method} className="border-b border-hairline last:border-0">
                          <td className="px-6 py-3 text-muted-strong">{PAYMENT_METHOD_LABELS[m.method]}</td>
                          <td className="num px-4 py-3 text-right text-strong">{fmtMoney(m.in)}</td>
                          <td className="num px-4 py-3 text-right text-strong">{fmtMoney(m.out)}</td>
                          <td className="px-6 py-3 text-right"><NetAmount value={m.in - m.out} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
