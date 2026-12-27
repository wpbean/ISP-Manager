import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Router, Search } from 'lucide-react';
import type { CustomerOnu } from '@isp/shared';
import { useOlts, useOnus } from '@/lib/queries';
import { EmptyState, Input, Modal, Select, Skeleton, Tabs } from '@/components/ui';
import { OnuStatusBadge, RxPower, flat, onuHaystack } from '@/pages/olts/shared';

const MAX_ROWS = 50;

interface PickerProps {
  onClose: () => void;
  onPick: (onu: CustomerOnu) => void;
  busy?: boolean;
  /** ONUs that cannot be picked: ONU id → reason shown in the list. */
  unavailable?: ReadonlyMap<string, string>;
}

/** Search and pick one ONU from the lists read from the OLTs. */
export function OnuPickerModal({ open, ...props }: PickerProps & { open: boolean }) {
  return open ? <Picker {...props} /> : null;
}

function Picker({ onClose, onPick, busy, unavailable }: PickerProps) {
  const { data: olts, isLoading } = useOlts();
  const [oltId, setOltId] = useState('');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'free' | 'all'>('free');

  useEffect(() => {
    if (!oltId && olts?.length) setOltId(olts[0].id);
  }, [olts, oltId]);
  const olt = olts?.find((o) => o.id === oltId);

  return (
    <Modal open onClose={onClose} title="Link an ONU" subtitle="Search by serial, MAC, PON : ONU, name or current customer." size="lg">
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : !olts?.length ? (
        <EmptyState icon={<Router className="size-6" />} title="No OLT yet" message="Add your OLT first, then its ONUs can be linked." action={<Link to="/olts" className="text-accent">OLT & ONUs</Link>} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex-1">
              <Input autoFocus placeholder="Search ONUs…" aria-label="Search ONUs" leading={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} />
            </div>
            {olts.length > 1 && (
              <div className="sm:w-56">
                <Select value={oltId} aria-label="OLT" onChange={(e) => setOltId(e.target.value)}>
                  {olts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </div>
            )}
          </div>
          {olt && <OnuList key={olt.id} olt={olt} q={q} tab={tab} onTab={setTab} onPick={onPick} busy={busy} unavailable={unavailable} />}
        </div>
      )}
    </Modal>
  );
}

function OnuList({ olt, q, tab, onTab, onPick, busy, unavailable }: {
  olt: { id: string; name: string; lastSyncAt: string | null };
  q: string;
  tab: 'free' | 'all';
  onTab: (t: 'free' | 'all') => void;
  onPick: (onu: CustomerOnu) => void;
  busy?: boolean;
  unavailable?: ReadonlyMap<string, string>;
}) {
  const { data, isLoading, isPlaceholderData } = useOnus(olt.id, olt.lastSyncAt);
  const found = useMemo(() => {
    const needle = flat(q);
    return (data ?? []).filter((o) => o.present && (!needle || onuHaystack(o).includes(needle)));
  }, [data, q]);
  const free = found.filter((o) => !o.customer);
  const rows = tab === 'free' ? free : found;

  if (isLoading) return <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>;
  return (
    <div className="space-y-2">
      <Tabs value={tab} onChange={onTab} items={[{ value: 'free', label: 'Not linked', count: free.length }, { value: 'all', label: 'All', count: found.length }]} />
      {!rows.length ? (
        <EmptyState icon={<Router className="size-6" />} title="No ONU found" message={tab === 'free' && found.length ? 'The matching ONUs are already linked. See “All”.' : 'Try another search, or sync the OLT to read new ONUs.'} />
      ) : (
        <ul className="divide-y divide-hairline">
          {rows.slice(0, MAX_ROWS).map((o) => (
            <li key={o.id}>
              <button
                type="button"
                disabled={busy || isPlaceholderData || unavailable?.has(o.id)}
                onClick={() => onPick({ ...o, olt: { id: olt.id, name: olt.name } })}
                className="group flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-surface-2 disabled:opacity-60"
              >
                <div className="min-w-0 flex-1">
                  <p className="num truncate font-medium text-strong">{o.position} <span className="ml-2 font-normal text-muted-strong">{o.serial ?? o.mac ?? '—'}</span></p>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {unavailable?.get(o.id) ?? (o.customer ? <>Linked to {o.customer.name} <span className="num">({o.customer.customerCode})</span>, will be moved</> : o.name || 'No customer')}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-[13px]">
                  <OnuStatusBadge status={o.status} />
                  {o.rxPower != null && <RxPower value={o.rxPower} />}
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted group-hover:text-accent" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > MAX_ROWS && <p className="num text-xs text-muted">Showing {MAX_ROWS} of {rows.length}. Refine your search to narrow down.</p>}
    </div>
  );
}
