import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, Unlink } from 'lucide-react';
import type { CustomerOnu } from '@isp/shared';
import { useAuth } from '@/lib/auth';
import { Button, DataItem } from '@/components/ui';
import { OnuPickerModal } from '@/components/OnuPickerModal';
import { OnuStatusBadge, RxPower } from '@/pages/olts/shared';

/** The OLT's ONU of a customer, with link / change / unlink. The parent decides when the choice is saved. */
export function LinkedOnu({ onu, savedSerial, onChange, busy, note }: {
  onu: CustomerOnu | null;
  /** Serial saved on the customer, shown while no ONU is linked. */
  savedSerial?: string | null;
  /** May return a promise: the picker closes when it resolves to true. */
  onChange: (onu: CustomerOnu | null) => boolean | Promise<boolean>;
  busy?: boolean;
  note?: string;
}) {
  const { can } = useAuth();
  const [picking, setPicking] = useState(false);
  return (
    <div className="rounded-lg border border-hairline p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {onu ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <p className="num font-semibold text-strong">ONU {onu.position}</p>
                <OnuStatusBadge status={onu.status} present={onu.present} />
              </div>
              <Link to={`/olts/${onu.olt.id}`} className="mt-0.5 block truncate text-xs text-muted hover:text-accent">{onu.olt.name}</Link>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-strong">No ONU linked</p>
              {savedSerial && <p className="mt-0.5 text-xs text-muted">Saved serial <span className="num">{savedSerial}</span> is not linked to an ONU on your OLTs.</p>}
            </>
          )}
        </div>
        {can('network:manage') && (
          <div className="flex gap-2">
            {onu && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onChange(null)}><Unlink className="size-4" /> Unlink</Button>}
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPicking(true)}><Link2 className="size-4" /> {onu ? 'Change' : 'Link ONU'}</Button>
          </div>
        )}
      </div>
      {onu && (
        <dl className="mt-4 grid grid-cols-2 gap-4">
          <DataItem label="Serial / MAC" value={onu.serial ?? onu.mac} mono />
          <DataItem label="RX power (dBm)" value={onu.rxPower != null ? <RxPower value={onu.rxPower} /> : null} />
        </dl>
      )}
      {note && <p className="mt-3 text-xs text-warn">{note}</p>}
      <OnuPickerModal open={picking} busy={busy} onClose={() => setPicking(false)} onPick={async (o) => { if (await onChange(o)) setPicking(false); }} />
    </div>
  );
}
