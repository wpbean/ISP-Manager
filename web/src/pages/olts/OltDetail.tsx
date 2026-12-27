import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileDown, Link2, Pencil, RefreshCw, Router, Search, Trash2, TriangleAlert, Unlink } from 'lucide-react';
import { toast } from 'sonner';
import { OLT_VENDOR_LABELS, RX_WEAK_DBM, type Onu } from '@isp/shared';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { downloadSnmpReport, useDeleteOlt, useLinkOnu, useOlt, useOnus, useSyncOlt } from '@/lib/queries';
import { CustomerPickerModal } from '@/components/CustomerPickerModal';
import {
  Button, Card, ConfirmDialog, DataItem, EmptyState, IconButton, Input, Modal, PageHeader, PageLoader, Pagination, Select, Skeleton, StatusBadge, Tabs, Td, Th,
} from '@/components/ui';
import { OltModal } from './OltModal';
import { OltPorts, OltStats } from './OltStats';
import { OnuStatusBadge, RxPower, flat, fmtUptime, onuHaystack, ponOf } from './shared';

type Filter = 'all' | 'online' | 'offline' | 'weak' | 'unlinked';
const PAGE_SIZE = 50;

const MATCH: Record<Filter, (o: Onu) => boolean> = {
  all: () => true,
  online: (o) => o.present && o.status === 'ONLINE',
  offline: (o) => o.present && o.status !== 'ONLINE' && o.status !== 'UNKNOWN',
  weak: (o) => o.rxPower != null && o.rxPower < RX_WEAK_DBM,
  unlinked: (o) => o.present && !o.customer,
};

export function OltDetailPage() {
  const id = String(useParams().id);
  const { can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: olt, isLoading, error } = useOlt(id);
  const { data: onus, isLoading: onusLoading } = useOnus(id, olt?.lastSyncAt);
  const sync = useSyncOlt();
  const del = useDeleteOlt();
  const [filter, setFilter] = useState<Filter>('all');
  const [pon, setPon] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [linking, setLinking] = useState<Onu | null>(null);
  const link = useLinkOnu();
  const [openId, setOpenId] = useState<string | null>(null);
  const manage = can('network:manage');

  // A finished sync may have changed the signal levels of customers.
  const lastSync = useRef(olt?.lastSyncAt);
  useEffect(() => {
    if (lastSync.current && olt?.lastSyncAt !== lastSync.current) {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer'] });
    }
    lastSync.current = olt?.lastSyncAt;
  }, [olt?.lastSyncAt, qc]);

  const pons = useMemo(() => [...new Set((onus ?? []).map(ponOf).filter((p): p is string => !!p))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), [onus]);
  const scoped = useMemo(() => {
    const needle = flat(q);
    return (onus ?? []).filter((o) => (!pon || ponOf(o) === pon) && (!needle || onuHaystack(o).includes(needle)));
  }, [onus, pon, q]);
  const rows = scoped.filter(MATCH[filter]);
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, totalPages);
  const count = (f: Filter) => scoped.filter(MATCH[f]).length;

  if (isLoading) return <PageLoader />;
  if (!olt) return <EmptyState title="OLT not found" message={error ? errorMessage(error) : undefined} action={<Link to="/olts" className="text-accent">Back to OLTs</Link>} />;

  const report = async () => {
    setReporting(true);
    try {
      await downloadSnmpReport(id);
    } catch {
      toast.error('The report could not be created. Check that the OLT answers SNMP.');
    } finally {
      setReporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        back={<Link to="/olts" className="mb-2 inline-flex items-center gap-1 text-[13px] text-muted hover:text-strong"><ArrowLeft className="size-3.5" /> OLT & ONUs</Link>}
        title={olt.name}
        subtitle={<span className="num">{OLT_VENDOR_LABELS[olt.vendor]} · {olt.host}:{olt.snmpPort}</span>}
        actions={manage && (
          <>
            <Button variant="ghost" onClick={report} loading={reporting} title="Sample of the OLT's raw SNMP data, for adding support for a model">
              {!reporting && <FileDown className="size-4" />} SNMP report
            </Button>
            <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>
            <IconButton label="Delete OLT" className="hover:text-down" onClick={() => setDeleting(true)}><Trash2 className="size-4" /></IconButton>
            <Button onClick={() => sync.mutate(id, { onError: (e) => toast.error(errorMessage(e)) })} loading={olt.syncing || sync.isPending}>
              {!(olt.syncing || sync.isPending) && <RefreshCw className="size-4" />} {olt.syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          </>
        )}
      />

      {(olt.lastError || olt.lastWarning) && !olt.syncing && (
        <Card className="flex gap-3 p-4 text-sm">
          <TriangleAlert className={`size-5 shrink-0 ${olt.lastError ? 'text-down' : 'text-warn'}`} />
          <div className="min-w-0">
            <p className="font-semibold text-strong">{olt.lastError ? 'Last sync failed' : 'Some details are missing'}</p>
            <p className="mt-0.5 break-words text-muted-strong">{olt.lastError ?? olt.lastWarning}</p>
            {olt.lastError && olt.lastSyncAt && <p className="num mt-1 text-xs text-muted">The list below is from {fmtDateTime(olt.lastSyncAt)}.</p>}
          </div>
        </Card>
      )}

      <OltStats olt={olt} />

      <Card className="p-6">
        <dl className="grid grid-cols-2 gap-5 md:grid-cols-4">
          <DataItem label="ONU tables" value={olt.detected} />
          <DataItem label="System name" value={olt.sysName} />
          <DataItem label="Uptime at last sync" value={fmtUptime(olt.uptime)} mono />
          <DataItem label="Last sync" value={olt.lastSyncAt ? fmtDateTime(olt.lastSyncAt) : 'Never'} mono />
          <DataItem label="Description" value={olt.sysDescr} />
          {olt.health?.hardware && <DataItem label="Hardware version" value={olt.health.hardware} mono />}
          {olt.health?.firmware && <DataItem label="Firmware" value={olt.health.firmware} mono />}
          {olt.health?.serialNumber && <DataItem label="Serial number" value={olt.health.serialNumber} mono />}
          {olt.health?.fanMode && <DataItem label="Fan" value={olt.health.fanMode} mono />}
          {olt.health?.modules.map((m, i) => (
            <DataItem key={i} label={m.name} value={<span className={m.ok ? 'text-up' : m.ok === false ? 'text-down' : undefined}>{m.state}</span>} />
          ))}
          {olt.notes && <DataItem label="Notes" value={<span className="whitespace-pre-wrap">{olt.notes}</span>} className="col-span-2 md:col-span-4" />}
        </dl>
      </Card>

      <OltPorts olt={olt} onus={onus ?? []} />

      <Card>
        <div className="space-y-4 px-6 pt-5">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex-1">
              <Input
                placeholder="Search serial, MAC, name, customer, phone…"
                aria-label="Search ONUs"
                leading={<Search className="size-4" />}
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                onClear={() => setQ('')}
              />
            </div>
            <div className="sm:w-44">
              <Select value={pon} aria-label="PON port" onChange={(e) => { setPon(e.target.value); setPage(1); }}>
                <option value="">All PON ports</option>
                {pons.map((p) => <option key={p} value={p}>PON {p}</option>)}
              </Select>
            </div>
          </div>
          <Tabs
            value={filter}
            onChange={(f) => { setFilter(f); setPage(1); }}
            items={[
              { value: 'all', label: 'All', count: count('all') },
              { value: 'online', label: 'Online', count: count('online') },
              { value: 'offline', label: 'Offline', count: count('offline') },
              { value: 'weak', label: 'Weak signal', count: count('weak') },
              { value: 'unlinked', label: 'No customer', count: count('unlinked') },
            ]}
          />
        </div>
        {onusLoading ? (
          <div className="space-y-2 p-6">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !rows.length ? (
          <EmptyState
            icon={<Router className="size-6" />}
            title={onus?.length ? 'No ONU matches' : olt.syncing ? 'Reading ONUs…' : 'No ONUs yet'}
            message={onus?.length ? 'Try another search or filter.' : olt.syncing ? 'This can take a few minutes on a large OLT.' : 'They appear here after the first successful sync.'}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-hairline">
                  <tr><Th>PON : ONU</Th><Th>Serial / MAC</Th><Th>Status</Th><Th>RX power (dBm)</Th><Th align="right">Distance</Th><Th>Model</Th><Th>Customer</Th></tr>
                </thead>
                <tbody>
                  {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((o) => (
                    <tr key={o.id} onClick={() => setOpenId(o.id)} className="cursor-pointer border-b border-hairline last:border-0 hover:bg-surface-2/60">
                      <Td><button className="num font-medium text-strong" onClick={(e) => { e.stopPropagation(); setOpenId(o.id); }}>{o.position}</button></Td>
                      <Td>
                        <p className="num whitespace-nowrap text-muted-strong">{o.serial ?? o.mac ?? '—'}</p>
                        {o.name && <p className="max-w-56 truncate text-xs text-muted">{o.name}</p>}
                      </Td>
                      <Td><OnuStatusBadge status={o.status} present={o.present} /></Td>
                      <Td><RxPower value={o.rxPower} /></Td>
                      <Td align="right" className="num whitespace-nowrap text-muted-strong">{o.distance != null ? `${o.distance.toLocaleString()} m` : '—'}</Td>
                      <Td className="text-muted-strong">{[o.vendor, o.model].filter(Boolean).join(' ') || '—'}</Td>
                      <Td>
                        {o.customer ? (
                          <>
                            <Link to={`/customers/${o.customer.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-strong hover:text-accent">{o.customer.name}</Link>
                            <p className="num text-xs text-muted">{o.customer.customerCode}</p>
                          </>
                        ) : manage && o.present ? (
                          <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); setLinking(o); }}><Link2 className="size-4" /> Link customer</Button>
                        ) : <span className="text-muted">Not linked</span>}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={current} totalPages={totalPages} total={rows.length} pageSize={PAGE_SIZE} onPage={setPage} />
          </>
        )}
      </Card>

      <CustomerPickerModal
        open={!!linking}
        onClose={() => setLinking(null)}
        title={`Customer of ONU ${linking?.position ?? ''}`}
        onPick={async (c) => {
          if (!linking || link.isPending) return;
          try {
            await link.mutateAsync({ oltId: id, onuId: linking.id, customerId: c.id });
            toast.success(`ONU ${linking.position} linked to ${c.name}`);
            setLinking(null);
          } catch (e) {
            toast.error(errorMessage(e));
          }
        }}
      />
      <OnuModal oltId={id} onu={onus?.find((o) => o.id === openId) ?? null} canLink={manage} onClose={() => setOpenId(null)} />
      <OltModal olt={olt} open={editing} onClose={() => setEditing(false)} />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        danger
        title="Delete this OLT?"
        confirmLabel="Delete"
        loading={del.isPending}
        message={`${olt.name} and its ONU list are removed from this app. The OLT itself, your customers and the network map are not changed.`}
        onConfirm={async () => {
          try {
            await del.mutateAsync(id);
            toast.success('OLT deleted');
            navigate('/olts');
          } catch (e) {
            toast.error(errorMessage(e));
          }
        }}
      />
    </div>
  );
}

function OnuModal({ oltId, onu, canLink, onClose }: { oltId: string; onu: Onu | null; canLink: boolean; onClose: () => void }) {
  const link = useLinkOnu();
  const [picking, setPicking] = useState(false);
  if (!onu) return null;

  const setCustomer = async (customerId: string | null) => {
    try {
      await link.mutateAsync({ oltId, onuId: onu.id, customerId });
      toast.success(customerId ? 'Customer linked' : 'Customer unlinked');
      setPicking(false);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const dbm = (n: number | null) => (n != null ? `${n.toFixed(2)} dBm` : null);

  if (picking) {
    return <CustomerPickerModal open onClose={() => setPicking(false)} onPick={(c) => void setCustomer(c.id)} title={`Customer of ONU ${onu.position}`} />;
  }
  return (
    <Modal open onClose={onClose} size="lg" title={<span className="num">ONU {onu.position}</span>} subtitle={onu.name ?? undefined}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-2 p-4">
          {onu.customer ? (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Link to={`/customers/${onu.customer.id}`} className="truncate font-semibold text-strong hover:text-accent">{onu.customer.name}</Link>
                <StatusBadge status={onu.customer.status} />
              </div>
              <p className="num mt-0.5 text-xs text-muted">{onu.customer.customerCode} · {onu.customer.phone} · {onu.linkLocked ? 'linked by hand' : 'matched automatically'}</p>
            </div>
          ) : (
            <p className="text-sm text-muted-strong">{onu.linkLocked ? 'Unlinked by hand, not matched automatically.' : 'No customer has this serial or PON / ONU ID.'}</p>
          )}
          {canLink && (
            <div className="flex gap-2">
              {onu.customer && <Button size="sm" variant="ghost" loading={link.isPending} onClick={() => void setCustomer(null)}><Unlink className="size-4" /> Unlink</Button>}
              <Button size="sm" variant="secondary" onClick={() => setPicking(true)}><Link2 className="size-4" /> {onu.customer ? 'Change' : 'Link customer'}</Button>
            </div>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-5 md:grid-cols-3">
          <DataItem label="Status" value={<OnuStatusBadge status={onu.status} present={onu.present} />} />
          <DataItem label="Down reason" value={onu.downReason} />
          <DataItem label="Distance" value={onu.distance != null ? `${onu.distance.toLocaleString()} m` : null} mono />
          <DataItem label="RX power at ONU (dBm)" value={onu.rxPower != null ? <RxPower value={onu.rxPower} /> : null} />
          <DataItem label="TX power of ONU" value={dbm(onu.txPower)} mono />
          <DataItem label="RX power at OLT" value={dbm(onu.oltRxPower)} mono />
          <DataItem label="Serial number" value={onu.serial} mono />
          <DataItem label="MAC address" value={onu.mac} mono />
          <DataItem label="Vendor / model" value={[onu.vendor, onu.model].filter(Boolean).join(' ') || null} />
          <DataItem label="Hardware version" value={onu.hwVersion} mono />
          <DataItem label="Software version" value={onu.swVersion} mono />
          <DataItem label="Temperature" value={onu.temperature != null ? `${onu.temperature} °C` : null} mono />
          <DataItem label="Voltage" value={onu.voltage != null ? `${onu.voltage} V` : null} mono />
          <DataItem label="Last online (OLT clock)" value={onu.lastUp} mono />
          <DataItem label="Last offline (OLT clock)" value={onu.lastDown} mono />
          <DataItem label="First seen" value={fmtDateTime(onu.firstSeenAt)} mono />
          <DataItem label="Last seen" value={fmtDateTime(onu.lastSeenAt)} mono />
        </dl>
      </div>
    </Modal>
  );
}
