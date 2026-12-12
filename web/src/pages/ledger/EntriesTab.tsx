import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Lock, Pencil, ReceiptText, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { PAYMENT_METHOD_LABELS, type LedgerDirection, type LedgerEntry, type LedgerEntryListQuery } from '@isp/shared';
import { exportLedgerEntries, useDeleteLedgerEntry, useLedgerCategories, useLedgerEntries, usePartners } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtMoney, todayISO } from '@/lib/format';
import { useDebounce } from '@/hooks/useDebounce';
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Pagination, Select, Skeleton, Td, Th } from '@/components/ui';
import { EntryModal } from './EntryModal';
import { NetAmount, SignedAmount, firstOfMonth } from './common';

export interface EntryFilters {
  settlementId?: string;
  partnerId?: string;
}

export function EntriesTab({ preset, onClearPreset }: { preset?: EntryFilters; onClearPreset: () => void }) {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<LedgerDirection | ''>('');
  const [categoryId, setCategoryId] = useState('');
  const [partnerId, setPartnerId] = useState(preset?.partnerId ?? '');
  const [settled, setSettled] = useState<'' | 'settled' | 'unsettled'>('');
  // Viewing one settlement's entries → whole history, not just this month.
  const [from, setFrom] = useState(preset?.settlementId ? '' : firstOfMonth());
  const [to, setTo] = useState(preset?.settlementId ? '' : todayISO());
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LedgerEntry | null>(null);
  const [toDelete, setToDelete] = useState<LedgerEntry | null>(null);
  const [exporting, setExporting] = useState(false);
  const q = useDebounce(search.trim());
  const del = useDeleteLedgerEntry();
  const { data: categories } = useLedgerCategories();
  const { data: partners } = usePartners();

  const params: Partial<LedgerEntryListQuery> = {
    q: q || undefined,
    direction: direction || undefined,
    categoryId: categoryId || undefined,
    partnerId: partnerId || undefined,
    settled: settled || undefined,
    settlementId: preset?.settlementId,
    from: from || undefined,
    to: to || undefined,
  };
  const { data, isLoading, isFetching } = useLedgerEntries({ ...params, page, pageSize: 25 });
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };
  const meta = data?.meta;
  const cats = (categories ?? []).filter((c) => !direction || c.direction === direction);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-[13px] font-medium text-muted">Income</p>
          <p className="num mt-2 text-[28px] leading-none font-bold tracking-tight text-up">+{fmtMoney(meta?.totalIn ?? 0)}</p>
          <p className="mt-2 text-xs text-muted">{from || to ? `${fmtDate(from || null)} – ${fmtDate(to || null)}` : 'All dates'}</p>
        </Card>
        <Card className="p-5">
          <p className="text-[13px] font-medium text-muted">Expenses</p>
          <p className="num mt-2 text-[28px] leading-none font-bold tracking-tight text-down">−{fmtMoney(meta?.totalOut ?? 0)}</p>
          <p className="num mt-2 text-xs text-muted">{meta?.total ?? 0} entries match</p>
        </Card>
        <Card className="p-5">
          <p className="text-[13px] font-medium text-muted">Net (income − expenses)</p>
          <p className="mt-2 text-[28px] leading-none font-bold tracking-tight">
            <NetAmount value={(meta?.totalIn ?? 0) - (meta?.totalOut ?? 0)} />
          </p>
          <p className="mt-2 text-xs text-muted">{(meta?.totalIn ?? 0) >= (meta?.totalOut ?? 0) ? 'Profit' : 'Loss'} for the filtered entries</p>
        </Card>
      </div>

      <Card>
        {preset?.settlementId && (
          <div className="flex items-center justify-between gap-3 border-b border-hairline px-6 py-3 text-sm">
            <span className="flex items-center gap-2 text-muted-strong"><Lock className="size-4 text-muted" /> Showing entries cleared in one settlement</span>
            <Button size="sm" variant="ghost" onClick={onClearPreset}>Show all entries</Button>
          </div>
        )}
        <div className="space-y-3 px-6 py-4">
          <div className="flex gap-3">
            <div className="flex-1">
              <Input placeholder="Search note, category, partner, customer, receipt…" leading={<Search className="size-4" />} value={search} onChange={(e) => reset(setSearch)(e.target.value)} />
            </div>
            <Button
              variant="secondary"
              loading={exporting}
              onClick={async () => {
                setExporting(true);
                try {
                  await exportLedgerEntries(params);
                } catch (e) {
                  toast.error(errorMessage(e));
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Download className="size-4" /> CSV
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Select value={direction} onChange={(e) => { reset(setDirection)(e.target.value as LedgerDirection | ''); setCategoryId(''); }} aria-label="Type">
              <option value="">In & out</option>
              <option value="IN">Income</option>
              <option value="OUT">Expenses</option>
            </Select>
            <Select value={categoryId} onChange={(e) => reset(setCategoryId)(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Select value={partnerId} onChange={(e) => reset(setPartnerId)(e.target.value)} aria-label="Partner">
              <option value="">All partners</option>
              {partners?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Select value={settled} onChange={(e) => reset(setSettled)(e.target.value as typeof settled)} disabled={!!preset?.settlementId} aria-label="Settlement">
              <option value="">Any status</option>
              <option value="unsettled">Open (unsettled)</option>
              <option value="settled">Settled</option>
            </Select>
            <Input type="date" numeric value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} aria-label="From date" />
            <Input type="date" numeric value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} aria-label="To date" />
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2 px-6 pb-6">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !data?.data.length ? (
          <EmptyState icon={<ReceiptText className="size-6" />} title="No entries found" message="Try another date range or filter, or add an expense / income." />
        ) : (
          <div className={isFetching ? 'opacity-70' : undefined}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-y border-hairline">
                  <tr><Th>Date & time</Th><Th>Category</Th><Th>Partner</Th><Th>Customer</Th><Th>Note</Th><Th>Status</Th><Th align="right">Amount</Th><Th /></tr>
                </thead>
                <tbody>
                  {data.data.map((e) => (
                    <tr key={e.id} className="border-b border-hairline last:border-0 hover:bg-surface-2/50">
                      <Td className="num whitespace-nowrap text-muted-strong">{fmtDateTime(e.occurredAt)}</Td>
                      <Td>
                        <p className="font-medium text-strong">{e.category.name}</p>
                        <p className="text-xs text-muted">{e.direction === 'IN' ? 'Income' : 'Expense'} · {PAYMENT_METHOD_LABELS[e.method]}</p>
                      </Td>
                      <Td className="whitespace-nowrap text-muted-strong">
                        {e.partner.name}
                        <p className="text-xs text-muted">{e.direction === 'IN' ? 'received' : 'paid'}</p>
                      </Td>
                      <Td>
                        {e.customer ? (
                          <>
                            <Link to={`/customers/${e.customer.id}`} className="font-medium text-strong hover:text-accent">{e.customer.name}</Link>
                            <p className="num text-xs text-muted">
                              {e.customer.customerCode}
                              {e.payment && <> · <Link to={`/payments/${e.payment.id}/receipt`} className="hover:text-accent">{e.payment.receiptNo}</Link></>}
                            </p>
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </Td>
                      <Td className="max-w-[280px] text-muted-strong"><p className="line-clamp-2">{e.note || <span className="text-muted">—</span>}</p></Td>
                      <Td>
                        {e.settlement ? (
                          <Badge tone="neutral"><Lock className="size-3" /> Settled <span className="num">#{e.settlement.seq}</span></Badge>
                        ) : (
                          <Badge tone="info" dot>Open</Badge>
                        )}
                      </Td>
                      <Td align="right"><SignedAmount direction={e.direction} amount={e.amount} /></Td>
                      <Td align="right">
                        {can('ledger:write') && !e.settlement && (
                          <div className="flex justify-end gap-1">
                            <IconButton label="Edit entry" onClick={() => setEditing(e)}><Pencil className="size-4" /></IconButton>
                            <IconButton label="Delete entry" className="hover:text-down" onClick={() => setToDelete(e)}><Trash2 className="size-4" /></IconButton>
                          </div>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.meta.page} totalPages={data.meta.totalPages} total={data.meta.total} pageSize={data.meta.pageSize} onPage={setPage} />
          </div>
        )}
      </Card>

      <EntryModal open={!!editing} entry={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        danger
        loading={del.isPending}
        title="Delete entry?"
        confirmLabel="Delete"
        message={
          toDelete?.payment
            ? `Remove this ${fmtMoney(toDelete.amount)} income from the ledger? Payment receipt ${toDelete.payment.receiptNo} itself is kept.`
            : `Delete this ${toDelete?.direction === 'IN' ? 'income' : 'expense'} of ${fmtMoney(toDelete?.amount)} (${toDelete?.category.name})?`
        }
        onConfirm={async () => {
          try {
            await del.mutateAsync(toDelete!.id);
            toast.success('Entry deleted');
            setToDelete(null);
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
    </div>
  );
}
