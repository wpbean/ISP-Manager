import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type Customer,
  type LedgerDirection,
  type LedgerEntry,
  type PaymentMethod,
} from '@isp/shared';
import { useLedgerCategories, usePartners, useSaveLedgerEntry } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { Button, Field, Input, Modal, Textarea } from '@/components/ui';
import { ChipGroup, CustomerSearch, DirectionToggle, fromLocalInput, myPartner, toLocalInput } from './common';

type PickedCustomer = Pick<Customer, 'id' | 'customerCode' | 'name' | 'phone'>;

/** Quick notes for common entries — tap to append to the note. */
const QUICK_NOTES: Record<LedgerDirection, string[]> = {
  OUT: ['Monthly bill', 'Advance', 'Purchase', 'Repair', 'Field work'],
  IN: ['Monthly bill', 'Due collected', 'Advance', 'Connection fee'],
};

interface State {
  direction: LedgerDirection;
  amount: string;
  categoryId: string;
  partnerId: string;
  occurredAt: string;
  method: PaymentMethod;
  customer: PickedCustomer | null;
  note: string;
}

/**
 * Add or edit one ledger entry. `entry` = edit; otherwise create (optionally starting as income / expense).
 */
export function EntryModal({
  open,
  onClose,
  entry,
  initialDirection = 'OUT',
}: {
  open: boolean;
  onClose: () => void;
  entry?: LedgerEntry | null;
  initialDirection?: LedgerDirection;
}) {
  const { user } = useAuth();
  const { data: categories } = useLedgerCategories(open);
  const { data: partners } = usePartners(open);
  const save = useSaveLedgerEntry(entry?.id);
  const [v, setV] = useState<State | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof State, string>>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setV(
      entry
        ? {
            direction: entry.direction,
            amount: String(entry.amount),
            categoryId: entry.category.id,
            partnerId: entry.partner.id,
            occurredAt: toLocalInput(entry.occurredAt),
            method: entry.method,
            customer: entry.customer,
            note: entry.note ?? '',
          }
        : {
            direction: initialDirection,
            amount: '',
            categoryId: '',
            partnerId: '',
            occurredAt: toLocalInput(),
            method: 'CASH',
            customer: null,
            note: '',
          },
    );
  }, [open, entry, initialDirection]);

  // New entry: default "paid / received by" to the logged-in partner once partners load.
  useEffect(() => {
    if (open && !entry && v && !v.partnerId) {
      const mine = myPartner(partners, user);
      if (mine) setV((s) => s && { ...s, partnerId: mine.id });
    }
  }, [open, entry, partners, user, v]);

  // New income: default the category to "Customer bill" (also after switching Expense → Income).
  useEffect(() => {
    if (open && !entry && v?.direction === 'IN' && !v.categoryId) {
      const bill = categories?.find((c) => c.direction === 'IN' && c.isActive && c.isCustomerBill);
      if (bill) setV((s) => s && { ...s, categoryId: bill.id });
    }
  }, [open, entry, categories, v]);

  const options = useMemo(
    () => (categories ?? []).filter((c) => v && c.direction === v.direction && (c.isActive || c.id === entry?.category.id)),
    [categories, v, entry],
  );
  const category = categories?.find((c) => c.id === v?.categoryId);
  const activePartners = (partners ?? []).filter((p) => p.isActive || p.id === entry?.partner.id);
  const linkedPayment = entry?.payment ?? null;

  if (!v) return null;
  const set = <K extends keyof State>(k: K, val: State[K]) => {
    setV((s) => s && { ...s, [k]: val });
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const submit = async () => {
    const errs: typeof errors = {};
    if (!(Number(v.amount) > 0)) errs.amount = 'Enter an amount greater than 0';
    if (!v.categoryId) errs.categoryId = 'Choose a category';
    if (!v.partnerId) errs.partnerId = v.direction === 'IN' ? 'Who received the money?' : 'Who paid?';
    if (category?.isCustomerBill && !v.customer) errs.customer = 'Choose the customer who paid';
    if (!v.occurredAt) errs.occurredAt = 'Required';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await save.mutateAsync({
        direction: v.direction,
        amount: Number(v.amount),
        categoryId: v.categoryId,
        partnerId: v.partnerId,
        occurredAt: fromLocalInput(v.occurredAt),
        method: v.method,
        customerId: v.customer?.id ?? '',
        note: v.note,
      });
      toast.success(entry ? 'Entry updated' : v.direction === 'IN' ? 'Income added' : 'Expense added');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const showCustomer = v.direction === 'IN';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={entry ? 'Edit entry' : v.direction === 'IN' ? 'Add income' : 'Add expense'}
      subtitle={entry ? `Entered by ${entry.createdBy?.name ?? '—'}` : 'Money in or out of the business, and which partner handled it.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending}>{entry ? 'Save changes' : 'Save entry'}</Button>
        </>
      }
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!linkedPayment && (
          <DirectionToggle
            value={v.direction}
            onChange={(d) => {
              if (d === v.direction) return;
              setV((s) => s && { ...s, direction: d, categoryId: '', customer: d === 'IN' ? s.customer : null });
            }}
          />
        )}

        <label className="block rounded-lg border border-transparent bg-surface-2 p-4 transition-colors focus-within:border-primary/70">
          <span className="text-xs text-muted">Amount</span>
          <div className="mt-1 flex items-baseline gap-1">
            <span className={v.direction === 'IN' ? 'shrink-0 text-2xl font-bold whitespace-nowrap text-up' : 'shrink-0 text-2xl font-bold whitespace-nowrap text-down'}>
              {v.direction === 'IN' ? '+' : '−'}৳
            </span>
            <input
              value={v.amount}
              onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))}
              inputMode="decimal"
              enterKeyHint="done"
              autoFocus={!entry}
              disabled={!!linkedPayment}
              placeholder="0"
              className="num w-full min-w-0 bg-transparent text-[40px] leading-tight font-bold tracking-tight text-strong outline-none placeholder:text-muted focus-visible:shadow-none disabled:opacity-70"
              aria-label="Amount"
            />
          </div>
          {errors.amount && <span className="block text-xs text-down">{errors.amount}</span>}
          {linkedPayment && (
            <span className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <Lock className="size-3" /> From payment receipt <span className="num text-muted-strong">{linkedPayment.receiptNo}</span> — amount and customer are fixed.
            </span>
          )}
        </label>

        <Field label="Category" required error={errors.categoryId}>
          {options.length ? (
            <ChipGroup
              label="Category"
              value={v.categoryId}
              onChange={(id) => set('categoryId', id)}
              invalid={!!errors.categoryId}
              options={options.map((c) => ({ value: c.id, label: `${c.name}${c.isActive ? '' : ' (inactive)'}` }))}
            />
          ) : (
            <p className="text-sm text-muted">
              {categories ? <Link to="/expenses?tab=setup" className="text-accent">Add categories first</Link> : 'Loading…'}
            </p>
          )}
        </Field>

        {showCustomer && (
          <Field
            label={category?.isCustomerBill ? 'Customer' : 'Customer (optional)'}
            required={category?.isCustomerBill}
            error={errors.customer}
            hint={category?.isCustomerBill ? 'Books the bill in the ledger only — use Payments → Record payment to also renew service.' : undefined}
          >
            {linkedPayment ? (
              <div className="flex h-10 items-center rounded-md border border-hairline bg-input px-4 text-sm text-strong">
                {v.customer?.name} <span className="num ml-2 text-xs text-muted">{v.customer?.customerCode}</span>
              </div>
            ) : (
              <CustomerSearch value={v.customer} onChange={(c) => set('customer', c)} invalid={!!errors.customer} />
            )}
          </Field>
        )}

        <Field label={v.direction === 'IN' ? 'Received by' : 'Paid by'} required error={errors.partnerId}>
          {activePartners.length ? (
            <ChipGroup
              label={v.direction === 'IN' ? 'Received by' : 'Paid by'}
              value={v.partnerId}
              onChange={(id) => set('partnerId', id)}
              invalid={!!errors.partnerId}
              options={activePartners.map((p) => ({ value: p.id, label: `${p.name}${p.userId === user?.id ? ' (you)' : ''}` }))}
            />
          ) : (
            <p className="text-sm text-muted">
              {partners ? <Link to="/expenses?tab=setup" className="text-accent">Add partners first</Link> : 'Loading…'}
            </p>
          )}
        </Field>

        <Field label="Method">
          <ChipGroup
            label="Method"
            value={v.method}
            onChange={(m) => set('method', m)}
            options={PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))}
          />
        </Field>

        <Field label="Date & time" required error={errors.occurredAt}>
          <Input type="datetime-local" numeric value={v.occurredAt} onChange={(e) => set('occurredAt', e.target.value)} max={toLocalInput()} />
        </Field>

        <Field label="Note">
          <Textarea value={v.note} onChange={(e) => set('note', e.target.value)} className="min-h-[64px]" placeholder="What was it for? e.g. 2 boxes of patch cord from Elephant Road" maxLength={1000} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK_NOTES[v.direction].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => set('note', v.note.trim() ? `${v.note.trim()} · ${n}` : n)}
                className="h-8 rounded-full border border-hairline px-3 text-xs text-muted-strong hover:border-primary/60 hover:text-strong sm:h-7"
              >
                + {n}
              </button>
            ))}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
