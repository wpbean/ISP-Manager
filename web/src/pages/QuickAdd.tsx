import { useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Link2, ListPlus, Plus, Save, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { CUSTOMER_STATUS_LABELS, cleanPhone, quickCustomerSchema, type CustomerOnu, type CustomerStatus, type QuickAddResult } from '@isp/shared';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLinkOnu, useQuickAddCustomers } from '@/lib/queries';
import { OnuPickerModal } from '@/components/OnuPickerModal';
import { HeaderActions } from '@/components/layout/HeaderActions';
import { Button, Card, CardHeader, IconButton, Input, PageHeader, Select } from '@/components/ui';

const COLS = ['name', 'radiusId', 'pppoeUsername', 'phone'] as const;
type Col = (typeof COLS)[number];
type Row = Record<Col, string> & { key: number; onu: CustomerOnu | null; errors: Partial<Record<Col, string>>; error?: string };

const COL_META: Record<Col, { label: string; placeholder: string; required?: boolean; numeric?: boolean; inputMode?: 'numeric' | 'tel' }> = {
  name: { label: 'Name', placeholder: 'Customer name', required: true },
  radiusId: { label: 'RADIUS ID', placeholder: 'e.g. 24545', numeric: true, inputMode: 'numeric' },
  pppoeUsername: { label: 'PPPoE ID', placeholder: 'e.g. user123', numeric: true },
  phone: { label: 'Phone', placeholder: '01XXXXXXXXX', required: true, numeric: true, inputMode: 'tel' },
};

const GRID = 'lg:grid-cols-[2rem_1.3fr_0.8fr_1fr_1fr_2.25rem]';
const GRID_WITH_ONU = 'lg:grid-cols-[2rem_1.3fr_0.8fr_1fr_1fr_1.4fr_2.25rem]';

type Added = QuickAddResult['created'][number] & { onu?: string; onuError?: string };

let nextKey = 1;
const emptyRow = (): Row => ({ key: nextKey++, name: '', radiusId: '', pppoeUsername: '', phone: '', onu: null, errors: {} });
const isBlank = (r: Row) => !r.onu && COLS.every((c) => !r[c].trim());

/** Client-side check (same zod schema as the server) + duplicates within the batch. */
function validate(rows: Row[]): Row[] {
  const seen: Partial<Record<Col, Map<string, number>>> = { radiusId: new Map(), pppoeUsername: new Map() };
  return rows.map((r) => {
    const errors: Row['errors'] = {};
    const parsed = quickCustomerSchema.safeParse({ ...Object.fromEntries(COLS.map((c) => [c, r[c]])) });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const f = issue.path[0] as Col;
        errors[f] ??= issue.message;
      }
    }
    for (const c of ['radiusId', 'pppoeUsername'] as const) {
      const v = c === 'pppoeUsername' ? r[c].trim() : r[c].trim().toUpperCase();
      if (!v) continue;
      if (seen[c]!.has(v)) errors[c] ??= `Same as row ${seen[c]!.get(v)! + 1}`;
      else seen[c]!.set(v, rows.indexOf(r));
    }
    return { ...r, errors, error: undefined };
  });
}

export function QuickAddPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canLink = can('network:manage');
  const quickAdd = useQuickAddCustomers();
  const linkOnu = useLinkOnu();
  const [saving, setSaving] = useState(false);
  /** Key of the row whose ONU is being picked. */
  const [picking, setPicking] = useState<number | null>(null);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(), emptyRow(), emptyRow()]);
  const [status, setStatus] = useState<CustomerStatus>('ACTIVE');
  const [added, setAdded] = useState<Added[]>([]);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  const focus = (rowKey: number, col: Col) =>
    requestAnimationFrame(() => inputs.current.get(`${rowKey}:${col}`)?.focus());

  const setCell = (key: number, col: Col, value: string) =>
    setRows((rs) =>
      rs.map((r) => (r.key === key ? { ...r, [col]: value, errors: { ...r.errors, [col]: undefined }, error: undefined } : r)),
    );

  const setOnu = (key: number, onu: CustomerOnu | null) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, onu } : r)));

  /** An ONU belongs to one customer: those chosen in the other rows cannot be picked again. */
  const chosenElsewhere = useMemo(
    () => new Map(rows.flatMap((r, i) => (r.onu && r.key !== picking ? [[r.onu.id, `Chosen in row ${i + 1}`] as const] : []))),
    [rows, picking],
  );

  const addRows = (n = 1) => {
    const fresh = Array.from({ length: n }, emptyRow);
    setRows((rs) => [...rs, ...fresh]);
    focus(fresh[0].key, 'name');
  };

  const removeRow = (key: number) =>
    setRows((rs) => (rs.length === 1 ? [emptyRow()] : rs.filter((r) => r.key !== key)));

  /** Enter moves to the next field; on the last field of the last row it adds a new row. */
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, rowIdx: number, colIdx: number) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (colIdx < COLS.length - 1) return focus(rows[rowIdx].key, COLS[colIdx + 1]);
    if (rowIdx < rows.length - 1) return focus(rows[rowIdx + 1].key, 'name');
    addRows(1);
  };

  /** Pasting several lines / tab-separated cells (from Excel or Sheets) fills the grid from this cell. */
  const onPaste = (e: ClipboardEvent<HTMLInputElement>, rowIdx: number, colIdx: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!/[\t\n]/.test(text.trim())) return; // single value → normal paste
    e.preventDefault();
    const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
    setRows((rs) => {
      const next = [...rs];
      lines.forEach((line, i) => {
        const at = rowIdx + i;
        if (!next[at]) next[at] = emptyRow();
        const row = { ...next[at], errors: {}, error: undefined };
        line.split('\t').forEach((cell, j) => {
          const col = COLS[colIdx + j];
          if (col) row[col] = cell.trim();
        });
        next[at] = row;
      });
      return next;
    });
  };

  const submit = async () => {
    if (saving) return;
    const filled = rows.filter((r) => !isBlank(r));
    if (!filled.length) {
      toast.error('Enter at least one customer');
      return;
    }
    const checked = validate(filled);
    if (checked.some((r) => Object.values(r.errors).some(Boolean))) {
      setRows(checked);
      toast.error('Fix the highlighted fields');
      return;
    }
    setSaving(true);
    try {
      const res = await quickAdd.mutateAsync({
        status,
        customers: checked.map((r) => ({
          name: r.name,
          radiusId: r.radiusId,
          pppoeUsername: r.pppoeUsername,
          phone: cleanPhone(r.phone),
        })),
      });
      const failedByIndex = new Map(res.failed.map((f) => [f.index, f]));
      const remaining = checked
        .map((r, i): Row | null => {
          const f = failedByIndex.get(i);
          if (!f) return null;
          const col = COLS.find((c) => c === f.field);
          return { ...r, errors: col ? { [col]: f.message } : {}, error: col ? undefined : f.message };
        })
        .filter((r): r is Row => !!r);
      setRows(remaining.length ? remaining : [emptyRow(), emptyRow(), emptyRow()]);
      // The customers are saved: an ONU that cannot be linked is only reported, and can be linked on the customer's page.
      const created: Added[] = [];
      for (const c of res.created) {
        const onu = checked[c.index].onu;
        if (!onu) {
          created.push(c);
          continue;
        }
        try {
          await linkOnu.mutateAsync({ oltId: onu.olt.id, onuId: onu.id, customerId: c.id });
          created.push({ ...c, onu: onu.position });
        } catch (e) {
          created.push({ ...c, onuError: errorMessage(e) });
        }
      }
      setAdded((a) => [...created, ...a]);
      const unlinked = created.filter((c) => c.onuError).length;
      if (unlinked) toast.error(`${unlinked} ONU${unlinked > 1 ? 's' : ''} not linked — see the Added list`);
      if (res.created.length) toast.success(`Added ${res.created.length} customer${res.created.length > 1 ? 's' : ''}`);
      if (res.failed.length) toast.error(`${res.failed.length} row${res.failed.length > 1 ? 's' : ''} not added — see errors`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const filledCount = rows.filter((r) => !isBlank(r)).length;

  return (
    <div>
      <HeaderActions>
        <Button size="sm" variant="secondary" onClick={() => navigate('/customers')}>Done</Button>
        <Button size="sm" onClick={submit} loading={saving}>
          <Save className="size-4" /> Save {filledCount > 0 && <span className="num">{filledCount}</span>}
        </Button>
      </HeaderActions>
      <PageHeader
        back={
          <Link to="/customers" className="mb-2 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-strong">
            <ArrowLeft className="size-4" /> Back
          </Link>
        }
        title="Quick add customers"
        subtitle="Add one or many customers with just the essentials. Fill in address, package and fiber details later from Edit."
      />

      <Card>
        <CardHeader
          title="Customers"
          subtitle="Enter moves to the next field. You can paste rows straight from Excel (Name, RADIUS ID, PPPoE ID, Phone)."
          icon={<ListPlus className="size-[18px]" />}
          className="border-b border-hairline"
          action={
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted sm:inline">Status</span>
              <Select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)} className="w-32">
                {(['ACTIVE', 'PENDING'] as const).map((s) => (
                  <option key={s} value={s}>{CUSTOMER_STATUS_LABELS[s]}</option>
                ))}
              </Select>
            </div>
          }
        />

        {/* Column headers (desktop) */}
        <div className={`hidden gap-3 border-b border-hairline px-6 py-2.5 text-xs font-medium text-muted lg:grid ${canLink ? GRID_WITH_ONU : GRID}`}>
          <span>#</span>
          {COLS.map((c) => (
            <span key={c}>
              {COL_META[c].label}
              {COL_META[c].required && <span className="ml-0.5 text-down">*</span>}
            </span>
          ))}
          {canLink && <span>ONU</span>}
          <span />
        </div>

        <div className="divide-y divide-hairline">
          {rows.map((row, ri) => (
            <div key={row.key} className="px-6 py-3">
              <div className={`grid grid-cols-2 gap-3 lg:items-start ${canLink ? GRID_WITH_ONU : GRID}`}>
                <div className="col-span-2 flex items-center justify-between lg:col-span-1 lg:h-10">
                  <span className="num text-sm text-muted">{ri + 1}</span>
                  <IconButton label="Remove row" onClick={() => removeRow(row.key)} className="lg:hidden">
                    <Trash2 className="size-4" />
                  </IconButton>
                </div>
                {COLS.map((c, ci) => {
                  const m = COL_META[c];
                  return (
                    <div key={c} className={c === 'name' ? 'col-span-2 lg:col-span-1' : undefined}>
                      <label className="mb-1 block text-xs font-medium text-muted-strong lg:hidden">
                        {m.label}
                        {m.required && <span className="ml-0.5 text-down">*</span>}
                      </label>
                      <Input
                        ref={(el) => {
                          if (el) inputs.current.set(`${row.key}:${c}`, el);
                          else inputs.current.delete(`${row.key}:${c}`);
                        }}
                        value={row[c]}
                        onChange={(e) => setCell(row.key, c, e.target.value)}
                        onKeyDown={(e) => onKeyDown(e, ri, ci)}
                        onPaste={(e) => onPaste(e, ri, ci)}
                        placeholder={m.placeholder}
                        numeric={m.numeric}
                        inputMode={m.inputMode}
                        autoComplete="off"
                        invalid={!!row.errors[c]}
                        aria-label={`${m.label} row ${ri + 1}`}
                      />
                      {row.errors[c] && <p className="mt-1 text-xs text-down">{row.errors[c]}</p>}
                    </div>
                  );
                })}
                {canLink && (
                  <div className="col-span-2 min-w-0 lg:col-span-1">
                    <p className="mb-1 text-xs font-medium text-muted-strong lg:hidden">ONU</p>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-10 min-w-0 flex-1 justify-start"
                        disabled={saving}
                        onClick={() => setPicking(row.key)}
                        title={row.onu ? [row.onu.position, row.onu.serial ?? row.onu.mac, row.onu.olt.name].filter(Boolean).join(' · ') : undefined}
                        aria-label={`${row.onu ? `Change ONU ${row.onu.position}` : 'Link ONU'} row ${ri + 1}`}
                      >
                        <Link2 className="size-4 shrink-0" />
                        {row.onu ? <span className="num truncate">{row.onu.position} · {row.onu.serial ?? row.onu.mac ?? row.onu.olt.name}</span> : 'Link ONU'}
                      </Button>
                      {row.onu && (
                        <IconButton label="Remove ONU" disabled={saving} onClick={() => setOnu(row.key, null)}>
                          <X className="size-4" />
                        </IconButton>
                      )}
                    </div>
                    {row.onu?.customer && <p className="mt-1 text-xs text-warn">Moves from {row.onu.customer.name} when you save.</p>}
                  </div>
                )}
                <IconButton label="Remove row" onClick={() => removeRow(row.key)} className="max-lg:hidden">
                  <Trash2 className="size-4" />
                </IconButton>
              </div>
              {row.error && <p className="mt-1.5 text-xs text-down lg:pl-11">{row.error}</p>}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-6 py-4">
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => addRows(1)}>
              <Plus className="size-4" /> Add row
            </Button>
            <Button variant="ghost" size="sm" onClick={() => addRows(5)}>
              +5 rows
            </Button>
          </div>
          <Button onClick={submit} loading={saving}>
            <Save className="size-4" /> Save {filledCount > 0 ? <span className="num">{filledCount}</span> : null} customer
            {filledCount === 1 ? '' : 's'}
          </Button>
        </div>
      </Card>

      {added.length > 0 && (
        <Card className="mt-6">
          <CardHeader
            title="Added"
            subtitle="Open a customer to add address, package, fee and fiber details."
            icon={<CheckCircle2 className="size-[18px] text-up" />}
            className="border-b border-hairline"
          />
          <ul className="divide-y divide-hairline">
            {added.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-6 py-3">
                <Link to={`/customers/${c.id}`} className="min-w-0 truncate text-sm text-strong hover:text-accent">
                  <span className="num mr-2 text-muted">{c.customerCode}</span>
                  {c.name}
                  {c.onu && <span className="ml-2 text-xs text-muted">ONU <span className="num">{c.onu}</span></span>}
                  {c.onuError && <span className="block truncate text-xs text-down">ONU not linked: {c.onuError}</span>}
                </Link>
                <Button size="sm" variant="ghost" onClick={() => navigate(`/customers/${c.id}/edit`)}>
                  Complete details
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <OnuPickerModal
        open={picking !== null}
        unavailable={chosenElsewhere}
        onClose={() => setPicking(null)}
        onPick={(onu) => {
          if (picking !== null) setOnu(picking, onu);
          setPicking(null);
        }}
      />
    </div>
  );
}
