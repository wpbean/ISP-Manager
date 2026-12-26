import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, RefreshCw, Router } from 'lucide-react';
import { toast } from 'sonner';
import { OLT_VENDOR_LABELS } from '@isp/shared';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useOlts, useSyncOlt } from '@/lib/queries';
import { Badge, Button, Card, EmptyState, IconButton, PageHeader, PageLoader, Td, Th } from '@/components/ui';
import { OltModal } from './OltModal';

export function OltsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data: olts, isLoading, error } = useOlts();
  const sync = useSyncOlt();
  const [adding, setAdding] = useState(false);
  const manage = can('network:manage');

  if (isLoading) return <PageLoader />;
  const addButton = manage && <Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add OLT</Button>;

  return (
    <div className="space-y-6">
      <PageHeader title="OLT & ONUs" subtitle="ONUs, their status and signal levels, read from your OLTs over SNMP." actions={olts?.length ? addButton : undefined} />
      <Card>
        {error ? (
          <EmptyState title="Could not load the OLTs" message={errorMessage(error)} />
        ) : !olts?.length ? (
          <EmptyState icon={<Router className="size-6" />} title="No OLT added yet" message="Add an OLT with its IP address and SNMP community to see its ONUs here." action={addButton} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-hairline">
                <tr><Th>OLT</Th><Th>Address</Th><Th align="right">ONUs</Th><Th align="right">Online</Th><Th align="right">Offline</Th><Th align="right">Weak signal</Th><Th align="right">Not linked</Th><Th>Last sync</Th><Th /></tr>
              </thead>
              <tbody>
                {olts.map((o) => (
                  <tr key={o.id} onClick={() => navigate(`/olts/${o.id}`)} className="cursor-pointer border-b border-hairline last:border-0 hover:bg-surface-2/60">
                    <Td>
                      <button className="font-medium text-strong" onClick={(e) => { e.stopPropagation(); navigate(`/olts/${o.id}`); }}>{o.name}</button>
                      <p className="text-xs text-muted">{[OLT_VENDOR_LABELS[o.vendor], o.detected && `${o.detected} tables`].filter(Boolean).join(' · ')}</p>
                    </Td>
                    <Td className="num whitespace-nowrap text-muted-strong">{o.host}:{o.snmpPort}</Td>
                    <Td align="right" className="num text-strong">{o.counts.total}</Td>
                    <Td align="right" className="num text-up">{o.counts.online}</Td>
                    <Td align="right" className="num text-down">{o.counts.offline}</Td>
                    <Td align="right" className="num text-warn">{o.counts.weak}</Td>
                    <Td align="right" className="num text-muted-strong">{o.counts.unlinked}</Td>
                    <Td className="whitespace-nowrap">
                      {o.syncing ? <Badge tone="info" dot>Syncing…</Badge> : o.lastError ? <span title={o.lastError}><Badge tone="down" dot>Failed</Badge></span> : null}
                      {!o.syncing && <p className="num text-xs text-muted">{o.lastSyncAt ? fmtDateTime(o.lastSyncAt) : 'Never synced'}</p>}
                    </Td>
                    <Td align="right" onClick={(e) => e.stopPropagation()}>
                      {manage && (
                        <IconButton label={`Sync ${o.name}`} disabled={o.syncing} onClick={() => sync.mutate(o.id, { onError: (e) => toast.error(errorMessage(e)) })}>
                          <RefreshCw className={o.syncing ? 'size-4 animate-spin' : 'size-4'} />
                        </IconButton>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <OltModal olt={null} open={adding} onClose={() => setAdding(false)} onSaved={(o) => navigate(`/olts/${o.id}`)} />
    </div>
  );
}
