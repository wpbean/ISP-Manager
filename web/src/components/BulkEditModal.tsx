import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import {
  BULK_EDIT_FIELDS,
  CUSTOMER_STATUSES,
  CUSTOMER_STATUS_LABELS,
  FIBER_COLORS,
  NETWORK_FIELDS,
  SPLITTER_RATIOS,
  customerBulkUpdateSchema,
  type BulkEditField,
} from '@isp/shared';
import { useAreas, useBulkUpdateCustomers } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { Button, Input, Modal, Select } from '@/components/ui';

type Kind = 'text' | 'number' | 'date' | 'select';
interface FieldDef {
  label: string;
  kind: Kind;
  placeholder?: string;
  trailing?: string;
  options?: readonly { value: string; label: string }[];
  datalist?: 'areas';
}

const colorOptions = FIBER_COLORS.map((c) => ({ value: c, label: c }));

const FIELDS: Record<BulkEditField, FieldDef> = {
  area: { label: 'Area / zone', kind: 'text', placeholder: 'e.g. Mirpur', datalist: 'areas' },
  address: { label: 'Address', kind: 'text', placeholder: 'House, road, area, city' },
  status: {
    label: 'Status',
    kind: 'select',
    options: CUSTOMER_STATUSES.map((s) => ({ value: s, label: CUSTOMER_STATUS_LABELS[s] })),
  },
  packageSpeed: { label: 'Package speed', kind: 'text', placeholder: 'e.g. 20', trailing: 'Mbps' },
  monthlyFee: { label: 'Monthly fee', kind: 'number', placeholder: 'e.g. 500', trailing: '৳' },
  connectionDate: { label: 'Join date', kind: 'date' },
  expireDate: { label: 'Expire date', kind: 'date' },
  onuModel: { label: 'ONU model', kind: 'text', placeholder: 'e.g. HG8546M' },
  ponId: { label: 'PON ID', kind: 'number', placeholder: 'e.g. 2' },
  oltName: { label: 'OLT name', kind: 'text' },
  ponPort: { label: 'PON port', kind: 'text', placeholder: 'e.g. 0/1/3' },
  splitterName: { label: 'Splitter name', kind: 'text', placeholder: 'e.g. SPL-MIR-4' },
  splitterRatio: { label: 'Splitter ratio', kind: 'select', options: SPLITTER_RATIOS.map((r) => ({ value: r, label: r })) },
  boxName: { label: 'Distribution / TJ box', kind: 'text', placeholder: 'e.g. TJ-MIR-9' },
  cableId: { label: 'Cable ID / route', kind: 'text' },
  tubeColor: { label: 'Tube color', kind: 'select', options: colorOptions },
};

const NUMERIC = new Set<BulkEditField>(['packageSpeed', 'monthlyFee', 'ponId', 'ponPort', 'cableId', 'connectionDate', 'expireDate']);

const GROUPS: { title: string; fields: BulkEditField[] }[] = [
  { title: 'Basic', fields: ['area', 'address', 'status'] },
  { title: 'Package & billing', fields: ['packageSpeed', 'monthlyFee', 'connectionDate', 'expireDate'] },
  {
    title: 'Network & fiber',
    fields: ['onuModel', 'ponId', 'oltName', 'ponPort', 'splitterName', 'splitterRatio', 'boxName', 'cableId', 'tubeColor'],
  },
];

export function BulkEditModal({
  open,
  onClose,
  ids,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  ids: string[];
  onDone: () => void;
}) {
  const { can } = useAuth();
  const networkOnly = !can('customers:update');
  const { data: areas } = useAreas();
  const save = useBulkUpdateCustomers();
  const [enabled, setEnabled] = useState<Set<BulkEditField>>(new Set());
  const [values, setValues] = useState<Partial<Record<BulkEditField, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<BulkEditField, string>>>({});

  useEffect(() => {
    if (!open) return;
    setEnabled(new Set());
    setValues({});
    setErrors({});
  }, [open]);

  const allowed = (f: BulkEditField) => !networkOnly || (NETWORK_FIELDS as readonly string[]).includes(f);

  const toggle = (f: BulkEditField, on: boolean) => {
    setEnabled((prev) => {
      const next = new Set(prev);
      if (on) next.add(f);
      else next.delete(f);
      return next;
    });
    setErrors((e) => ({ ...e, [f]: undefined }));
  };

  const setValue = (f: BulkEditField, v: string) => {
    setValues((prev) => ({ ...prev, [f]: v }));
    if (!enabled.has(f)) toggle(f, true);
    setErrors((e) => ({ ...e, [f]: undefined }));
  };

  const submit = async () => {
    const data: Record<string, string> = {};
    for (const f of BULK_EDIT_FIELDS) {
      if (!enabled.has(f)) continue;
      let v = values[f] ?? '';
      if (f === 'packageSpeed') {
        const speed = v.trim();
        v = /^\d+(\.\d+)?$/.test(speed) ? `${speed} Mbps` : speed;
      }
      if (f === 'status' && !v) v = CUSTOMER_STATUSES[0];
      data[f] = v;
    }
    const parsed = customerBulkUpdateSchema.safeParse({ ids, data });
    if (!parsed.success) {
      const fieldErrors: Partial<Record<BulkEditField, string>> = {};
      let general: string | undefined;
      for (const issue of parsed.error.issues) {
        const key = issue.path[1] as BulkEditField | undefined;
        if (issue.path[0] === 'data' && key) fieldErrors[key] ??= issue.message;
        else general ??= issue.message;
      }
      setErrors(fieldErrors);
      if (general) toast.error(general);
      return;
    }
    try {
      const r = await save.mutateAsync({ ids, data });
      toast.success(`Updated ${r.updated} customer${r.updated === 1 ? '' : 's'}`);
      onDone();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const renderControl = (f: BulkEditField): ReactNode => {
    const def = FIELDS[f];
    const value = values[f] ?? '';
    const common = {
      id: `bulk-${f}`,
      value,
      invalid: !!errors[f],
    };
    if (def.kind === 'select') {
      return (
        <Select {...common} onChange={(e) => setValue(f, e.target.value)} className={clsx(!enabled.has(f) && 'opacity-60')}>
          {f === 'status' ? null : <option value="">— (clear)</option>}
          {def.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      );
    }
    return (
      <Input
        {...common}
        type={def.kind === 'date' ? 'date' : 'text'}
        inputMode={def.kind === 'number' ? 'decimal' : undefined}
        numeric={NUMERIC.has(f)}
        trailing={def.trailing}
        placeholder={enabled.has(f) ? (def.placeholder ?? 'Leave empty to clear') : 'Unchanged'}
        list={def.datalist}
        onChange={(e) => setValue(f, e.target.value)}
        className={clsx(!enabled.has(f) && 'opacity-60')}
      />
    );
  };

  const count = enabled.size;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Bulk edit customers"
      subtitle={
        <>
          Tick the fields to change — they are set to the same value for all <span className="num">{ids.length}</span>{' '}
          selected customer{ids.length === 1 ? '' : 's'}. Unticked fields stay as they are.
        </>
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending} disabled={!count}>
            Update <span className="num">{ids.length}</span> customer{ids.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <datalist id="areas">{areas?.map((a) => <option key={a} value={a} />)}</datalist>
      <div className="space-y-6">
        {GROUPS.map((g) => {
          const fields = g.fields.filter(allowed);
          if (!fields.length) return null;
          return (
            <section key={g.title}>
              <h3 className="mb-3 text-xs font-semibold tracking-wide text-muted uppercase">{g.title}</h3>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                {fields.map((f) => (
                  <div key={f}>
                    <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-strong">
                      <input
                        type="checkbox"
                        className="size-4 accent-[#FCD535]"
                        checked={enabled.has(f)}
                        onChange={(e) => toggle(f, e.target.checked)}
                      />
                      <span className={enabled.has(f) ? 'text-strong' : undefined}>{FIELDS[f].label}</span>
                    </label>
                    {renderControl(f)}
                    {errors[f] ? (
                      <p className="mt-1 text-xs text-down">{errors[f]}</p>
                    ) : f === 'expireDate' && enabled.has(f) ? (
                      <p className="mt-1 text-xs text-muted">Next bill date is set to the same day.</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
