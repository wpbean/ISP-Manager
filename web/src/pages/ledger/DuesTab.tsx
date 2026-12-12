import { useState } from 'react';
import { clsx } from 'clsx';
import { ArrowRight, CheckCircle2, ChevronDown, HandCoins, History, Info, ListChecks, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { DuesLine, DuesTransfer, Settlement } from '@isp/shared';
import { useCreateSettlement, useDeleteSettlement, useDues, useSettlements } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { fmtDateTime, fmtMoney } from '@/lib/format';
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, Modal, Skeleton, Textarea } from '@/components/ui';
import { NetAmount, fromLocalInput, toLocalInput } from './common';

/** What a partner's balance means in words — never color alone. */
function BalanceText({ value }: { value: number }) {
  if (Math.abs(value) < 0.005) return <span className="text-muted">Even</span>;
  return value < 0 ? (
    <span className="num font-semibold text-up">Gets back {fmtMoney(-value)}</span>
  ) : (
    <span className="num font-semibold text-down">Pays {fmtMoney(value)}</span>
  );
}

function LinesTable({ lines }: { lines: DuesLine[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-y border-hairline">
          <tr className="text-xs text-muted">
            <th className="px-6 py-2 text-left font-medium">Partner</th>
            <th className="px-4 py-2 text-right font-medium">Share</th>
            <th className="px-4 py-2 text-right font-medium" title="Income this partner received">Received</th>
            <th className="px-4 py-2 text-right font-medium" title="Expenses this partner paid">Paid</th>
            <th className="px-4 py-2 text-right font-medium" title="Received − paid: business money with this partner">Holding</th>
            <th className="px-4 py-2 text-right font-medium" title="Share × (income − expenses)">Fair share</th>
            <th className="px-6 py-2 text-right font-medium">To clear</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.partnerId} className="border-b border-hairline last:border-0">
              <td className="px-6 py-3 font-medium whitespace-nowrap text-strong">{l.name}</td>
              <td className="num px-4 py-3 text-right text-muted-strong">{l.sharePercent}%</td>
              <td className="num px-4 py-3 text-right text-strong">{fmtMoney(l.received)}</td>
              <td className="num px-4 py-3 text-right text-strong">{fmtMoney(l.paid)}</td>
              <td className="px-4 py-3 text-right whitespace-nowrap"><NetAmount value={l.held} /></td>
              <td className="px-4 py-3 text-right"><NetAmount value={l.fairShare} className="text-muted-strong" /></td>
              <td className="px-6 py-3 text-right whitespace-nowrap"><BalanceText value={l.balance} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TransferList({ transfers, empty = 'Everyone is even — nothing to transfer.' }: { transfers: DuesTransfer[]; empty?: string }) {
  if (!transfers.length) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-strong">
        <CheckCircle2 className="size-4 text-up" /> {empty}
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {transfers.map((t, i) => (
        <li key={i} className="flex items-center gap-3 rounded-lg bg-surface-2 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1 truncate font-medium text-strong">{t.fromName}</span>
          <span className="flex shrink-0 items-center gap-2 text-muted">
            pays <ArrowRight className="size-4" />
          </span>
          <span className="min-w-0 flex-1 truncate text-right font-medium text-strong">{t.toName}</span>
          <span className="num w-28 shrink-0 text-right font-semibold text-accent">{fmtMoney(t.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

function SettleModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [asOf, setAsOf] = useState(toLocalInput());
  const [note, setNote] = useState('');
  const iso = fromLocalInput(asOf);
  const { data: dues, isFetching } = useDues(open ? iso : undefined);
  const create = useCreateSettlement();

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Clear partner dues"
      subtitle="Record that the transfers below were made. Included entries are locked and the next calculation starts from zero."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={create.isPending}
            disabled={!dues?.entryCount || isFetching}
            onClick={async () => {
              try {
                const s = await create.mutateAsync({ asOf: iso, note });
                toast.success(`Settlement #${s.seq} saved`, { description: `${s.entryCount} entries cleared` });
                onClose();
              } catch (e) {
                toast.error(errorMessage(e));
              }
            }}
          >
            <CheckCircle2 className="size-4" /> Confirm — dues cleared
          </Button>
        </>
      }
    >
      <div className={clsx('space-y-5', isFetching && 'opacity-70')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Include entries up to" hint="Entries dated after this stay open for the next settlement.">
            <Input type="datetime-local" numeric value={asOf} max={toLocalInput()} onChange={(e) => setAsOf(e.target.value)} />
          </Field>
          <div className="rounded-lg bg-surface-2 p-4 text-sm">
            <p className="text-xs text-muted">Included</p>
            <p className="num mt-1 text-strong"><span className="font-semibold">{dues?.entryCount ?? 0}</span> entries</p>
            <p className="mt-1 text-xs text-muted">
              Income <span className="num text-up">{fmtMoney(dues?.totalIn)}</span> · Expenses <span className="num text-down">{fmtMoney(dues?.totalOut)}</span>
            </p>
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-muted-strong">Transfers to make</p>
          {dues && <TransferList transfers={dues.transfers} />}
        </div>
        <Field label="Note">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-[64px]" placeholder="Optional — e.g. paid in cash at the office meeting" maxLength={1000} />
        </Field>
      </div>
    </Modal>
  );
}

function SettlementRow({ s, latest, onViewEntries, onUndo }: { s: Settlement; latest: boolean; onViewEntries: () => void; onUndo?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-hairline">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-4 px-6 py-4 text-left hover:bg-surface-2/50" aria-expanded={open}>
        <span className="num flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-sm font-semibold text-strong">#{s.seq}</span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-strong">
            <span className="num">{fmtDateTime(s.createdAt)}</span>
            {latest && <Badge tone="info" className="ml-2">Latest</Badge>}
          </p>
          <p className="text-xs text-muted">
            <span className="num">{s.entryCount}</span> entries · <span className="num">{fmtDateTime(s.periodFrom)}</span> → <span className="num">{fmtDateTime(s.periodTo)}</span>
            {s.createdBy && <> · by {s.createdBy.name}</>}
          </p>
        </div>
        <div className="hidden text-right text-xs sm:block">
          <p className="text-muted">Net</p>
          <NetAmount value={s.net} className="text-sm font-semibold" />
        </div>
        <ChevronDown className={clsx('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-4 pb-5">
          <div className="grid gap-4 px-6 text-sm sm:grid-cols-3">
            <p className="text-muted">Income <span className="num ml-1 text-up">+{fmtMoney(s.totalIn)}</span></p>
            <p className="text-muted">Expenses <span className="num ml-1 text-down">−{fmtMoney(s.totalOut)}</span></p>
            <p className="text-muted">Entries up to <span className="num ml-1 text-strong">{fmtDateTime(s.asOf)}</span></p>
          </div>
          <LinesTable lines={s.lines} />
          <div className="px-6">
            <p className="mb-2 text-xs font-medium text-muted-strong">Transfers made</p>
            <TransferList transfers={s.transfers} empty="Everyone was even — no transfers." />
            {s.note && <p className="mt-3 rounded-lg border border-hairline px-4 py-3 text-sm text-muted-strong">{s.note}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={onViewEntries}><ListChecks className="size-4" /> View entries</Button>
              {onUndo && (
                <Button size="sm" variant="ghost" className="hover:text-down" onClick={onUndo}><Undo2 className="size-4" /> Undo settlement</Button>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

export function DuesTab({ onViewSettlement }: { onViewSettlement: (id: string) => void }) {
  const { can } = useAuth();
  const { data: dues, isLoading } = useDues();
  const { data: history } = useSettlements();
  const undo = useDeleteSettlement();
  const [settling, setSettling] = useState(false);
  const [toUndo, setToUndo] = useState<Settlement | null>(null);

  if (isLoading || !dues) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  const last = dues.lastSettlement;

  return (
    <div className="space-y-6">
      <Card className="grid gap-6 p-6 md:grid-cols-[1.3fr_1fr_1fr_auto] md:items-center md:p-8">
        <div>
          <p className="text-[13px] font-medium text-muted">Last cleared</p>
          {last ? (
            <>
              <p className="num mt-2 text-2xl font-bold text-strong">{fmtDateTime(last.createdAt)}</p>
              <p className="mt-1 text-xs text-muted">Settlement <span className="num">#{last.seq}</span> · entries up to <span className="num">{fmtDateTime(last.asOf)}</span></p>
            </>
          ) : (
            <>
              <p className="mt-2 text-2xl font-bold text-strong">Never</p>
              <p className="mt-1 text-xs text-muted">No dues have been cleared yet</p>
            </>
          )}
        </div>
        <div>
          <p className="text-[13px] font-medium text-muted">Open since then</p>
          <p className="num mt-2 text-2xl font-bold text-strong">{dues.entryCount} <span className="text-sm font-medium text-muted">entries</span></p>
          <p className="mt-1 text-xs text-muted">
            {dues.periodFrom ? <><span className="num">{fmtDateTime(dues.periodFrom)}</span> → <span className="num">{fmtDateTime(dues.periodTo)}</span></> : 'Nothing recorded'}
          </p>
        </div>
        <div>
          <p className="text-[13px] font-medium text-muted">Net result (open)</p>
          <p className="mt-2 text-2xl font-bold"><NetAmount value={dues.net} /></p>
          <p className="mt-1 text-xs text-muted">
            In <span className="num text-up">{fmtMoney(dues.totalIn)}</span> · Out <span className="num text-down">{fmtMoney(dues.totalOut)}</span>
          </p>
        </div>
        {can('ledger:settle') && (
          <Button size="lg" disabled={!dues.entryCount} onClick={() => setSettling(true)}>
            <HandCoins className="size-4" /> Clear dues
          </Button>
        )}
      </Card>

      <div className="grid gap-6 min-[1800px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Partner balances" subtitle="Open entries only — who is out of pocket and who holds business money" />
          {!dues.lines.length ? (
            <EmptyState title="No partners yet" message="Add partners in the Partners & categories tab." />
          ) : (
            <div className="pb-2"><LinesTable lines={dues.lines} /></div>
          )}
        </Card>
        <Card>
          <CardHeader title="To clear the dues" subtitle="Fewest transfers that make everyone even" icon={<HandCoins className="size-[18px]" />} />
          <div className="px-6 pb-6">
            <TransferList transfers={dues.transfers} />
            <div className="mt-5 flex gap-3 rounded-lg border border-hairline px-4 py-3 text-xs leading-relaxed text-muted">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-strong" />
              <p>
                <span className="text-muted-strong">How it works:</span> net = income − expenses. Each partner's fair share = share % × net.
                Holding = what they received − what they paid. The difference is what they pay (holding more than their share)
                or get back (paid more than their share). Example: 3 equal partners, one paid ৳3,000 of expenses → the other two each give them ৳1,000.
              </p>
            </div>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Settlement history" subtitle="Every time the dues were cleared, with the balances at that moment" icon={<History className="size-[18px]" />} />
        {!history?.length ? (
          <EmptyState title="No settlements yet" message="When partners even out, press “Clear dues” to record it here." />
        ) : (
          <ul>
            {history.map((s, i) => (
              <SettlementRow
                key={s.id}
                s={s}
                latest={i === 0}
                onViewEntries={() => onViewSettlement(s.id)}
                onUndo={i === 0 && can('ledger:settle') ? () => setToUndo(s) : undefined}
              />
            ))}
          </ul>
        )}
      </Card>

      {settling && <SettleModal open onClose={() => setSettling(false)} />}
      <ConfirmDialog
        open={!!toUndo}
        onClose={() => setToUndo(null)}
        danger
        loading={undo.isPending}
        title={`Undo settlement #${toUndo?.seq}?`}
        confirmLabel="Undo"
        message={`Its ${toUndo?.entryCount} entries become open (editable) again and count toward the current dues. Only do this if the transfers were not actually made.`}
        onConfirm={async () => {
          try {
            await undo.mutateAsync(toUndo!.id);
            toast.success('Settlement undone');
            setToUndo(null);
          } catch (e) {
            toast.error(errorMessage(e));
          }
        }}
      />
    </div>
  );
}
