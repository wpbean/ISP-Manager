import { OLT_LIMITS, ONU_STATUS_LABELS, RX_POOR_DBM, RX_STRONG_DBM, RX_WEAK_DBM, type Onu, type OnuStatus } from '@isp/shared';
import { clsx } from 'clsx';
import { Badge } from '@/components/ui';

const TONE = { ONLINE: 'up', OFFLINE: 'down', LOS: 'down', POWER_OFF: 'warn', UNKNOWN: 'neutral' } as const;

export function OnuStatusBadge({ status, present = true }: { status: OnuStatus; present?: boolean }) {
  if (!present) return <Badge>Not on OLT</Badge>;
  return <Badge tone={TONE[status]} dot>{ONU_STATUS_LABELS[status]}</Badge>;
}

/** RX level with its quality in words, never by color alone. */
export function RxPower({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted">—</span>;
  const [label, color] = value < RX_POOR_DBM ? ['Poor', 'text-down'] : value < RX_WEAK_DBM ? ['Weak', 'text-warn'] : value > RX_STRONG_DBM ? ['Too strong', 'text-warn'] : ['Good', 'text-up'];
  return (
    <span className="whitespace-nowrap">
      <span className="num text-strong">{value.toFixed(2)}</span> <span className={clsx('text-xs', color)}>{label}</span>
    </span>
  );
}

/** CPU / RAM (%) or temperature (°C) of an OLT, with a word when it is too high. */
export function HealthLevel({ kind, value }: { kind: keyof typeof OLT_LIMITS; value: number | null | undefined }) {
  if (value == null) return <span className="text-muted">—</span>;
  const { warn, high } = OLT_LIMITS[kind];
  const [label, color] = value >= high ? ['Too high', 'text-down'] : value >= warn ? ['High', 'text-warn'] : [null, 'text-strong'];
  return (
    <span className="whitespace-nowrap">
      <span className={clsx('num', color)}>{value}{kind === 'temperature' ? ' °C' : '%'}</span>
      {label && <span className={clsx('ml-1.5 text-xs font-medium tracking-normal', color)}>{label}</span>}
    </span>
  );
}

/** PON port as the OLT names it: "0/1/4:12" → "0/1/4". */
export const ponOf = (o: Onu) => (o.position.includes(':') ? o.position.slice(0, o.position.lastIndexOf(':')) : null);

/** Search ignores the separators of MAC addresses. */
export const flat = (s: string) => s.toLowerCase().replace(/[:.\s-]/g, '');
export const onuHaystack = (o: Onu) =>
  [o.serial, o.mac, o.name, o.position, o.vendor, o.model, o.customer?.name, o.customer?.phone, o.customer?.customerCode].filter(Boolean).map((s) => flat(s!)).join('|');

export const fmtUptime = (s: number | null) => {
  if (s == null) return null;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  return d ? `${d}d ${h}h` : `${h}h ${Math.floor((s % 3600) / 60)}m`;
};
