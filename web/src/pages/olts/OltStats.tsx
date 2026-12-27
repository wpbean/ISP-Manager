import { useMemo, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { BarChart3, Cpu, MemoryStick, Router, Table2, Thermometer } from 'lucide-react';
import { OLT_LIMITS, RX_POOR_DBM, RX_STRONG_DBM, RX_WEAK_DBM, type Olt, type OltHistoryPoint, type OltOptic, type Onu } from '@isp/shared';
import { fmtDateTime } from '@/lib/format';
import { useOltHistory } from '@/lib/queries';
import { LineTrend } from '@/components/LineTrend';
import { Badge, Card, CardHeader, Skeleton, Td, Th } from '@/components/ui';
import { RxPower, ponOf } from './shared';

const RANGES = [
  { hours: 24, label: '24 hours' },
  { hours: 24 * 7, label: '7 days' },
  { hours: 24 * 30, label: '30 days' },
];
type Metric = 'cpu' | 'memory' | 'temperature' | 'online';

function Segmented<T extends string | number>({ label, value, onChange, items }: { label: string; value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div className="flex rounded-md bg-surface-2 p-0.5" role="group" aria-label={label}>
      {items.map((it) => (
        <button
          key={it.value}
          onClick={() => onChange(it.value)}
          aria-pressed={it.value === value}
          className={clsx('flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium', it.value === value ? 'bg-surface text-strong' : 'text-muted hover:text-muted-strong')}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** CPU, RAM, temperature and online ONUs: latest value, how close it is to its limit, and the trend once there are two syncs to draw. */
export function OltStats({ olt }: { olt: Olt }) {
  const [hours, setHours] = useState(24);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const { data, isLoading, isError, dataUpdatedAt } = useOltHistory(olt.id, hours, olt.lastSyncAt);
  const points = data ?? [];
  const to = dataUpdatedAt || Date.now();
  const h = olt.health;
  const { online, total } = olt.counts;
  const samples = points.filter((p) => p.online != null).length;
  // An OLT added today has nothing to choose from until its second sync.
  const controls = samples > 1 || hours !== 24 || view === 'table' || to - Date.parse(olt.createdAt) > 24 * 3_600_000;
  const chart = { points, from: to - hours * 3_600_000, to, loading: isLoading };
  const percent = (n: number) => `${n}%`;
  const celsius = (n: number) => `${n} °C`;
  const top = (k: Metric) => Math.max(0, ...points.map((p) => p[k] ?? 0));
  const note = isLoading || samples > 1 ? null : isError ? 'The history could not be loaded.' : controls ? 'Not enough syncs in this period to draw a trend.' : 'Trends appear after the next sync.';

  return (
    <section className="space-y-4" aria-label="Statistics">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="text-lg font-semibold text-strong">Statistics</h2>
          {view === 'chart' && note && <p className="text-[13px] text-muted">{note}</p>}
        </div>
        {controls && (
          <div className="flex flex-wrap gap-2">
            <Segmented label="Period" value={hours} onChange={setHours} items={RANGES.map((r) => ({ value: r.hours, label: r.label }))} />
            <Segmented
              label="View"
              value={view}
              onChange={setView}
              items={[
                { value: 'chart', label: <><BarChart3 className="size-3.5" /> Chart</> },
                { value: 'table', label: <><Table2 className="size-3.5" /> Table</> },
              ]}
            />
          </div>
        )}
      </div>
      {view === 'chart' ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard {...chart} metric="cpu" title="CPU load" icon={<Cpu className="size-4" />} value={h?.cpu} unit="%" level={levelOf('cpu', h?.cpu)} hint={`Warning from ${OLT_LIMITS.cpu.warn}%`} format={percent} max={100} />
          <StatCard {...chart} metric="memory" title="RAM used" icon={<MemoryStick className="size-4" />} value={h?.memory} unit="%" level={levelOf('memory', h?.memory)} hint={`Warning from ${OLT_LIMITS.memory.warn}%`} format={percent} max={100} />
          <StatCard {...chart} metric="temperature" title="Temperature" icon={<Thermometer className="size-4" />} value={h?.temperature} unit=" °C" level={levelOf('temperature', h?.temperature)} hint={`Warning from ${OLT_LIMITS.temperature.warn} °C`} format={celsius} max={Math.max(80, Math.ceil(Math.max(top('temperature'), h?.temperature ?? 0) / 20) * 20)} />
          <StatCard
            {...chart}
            metric="online"
            title="ONUs online"
            icon={<Router className="size-4" />}
            value={olt.lastSyncAt ? online : null}
            unit={` / ${total}`}
            hint={total ? `${Math.floor((online / total) * 100)}% of ONUs online` : 'No ONUs on this OLT'}
            format={(n) => `${n} online`}
            max={Math.max(top('online'), total, 1)}
          />
        </div>
      ) : (
        <Card className="scrollbar-thin max-h-[420px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-surface"><tr><Th>Time</Th><Th align="right">CPU</Th><Th align="right">RAM</Th><Th align="right">Temperature</Th><Th align="right">ONUs online</Th></tr></thead>
            <tbody>
              {points.filter((p) => p.online != null).reverse().map((p) => (
                <tr key={p.at} className="num border-t border-hairline text-strong">
                  <Td className="whitespace-nowrap text-muted-strong">{fmtDateTime(p.at)}</Td>
                  <Td align="right">{p.cpu != null ? `${p.cpu}%` : '—'}</Td>
                  <Td align="right">{p.memory != null ? `${p.memory}%` : '—'}</Td>
                  <Td align="right">{p.temperature != null ? `${p.temperature} °C` : '—'}</Td>
                  <Td align="right">{p.online}</Td>
                </tr>
              ))}
            </tbody>
          </table>
          {!points.length && <p className="px-6 py-8 text-center text-sm text-muted">{isLoading ? 'Loading…' : isError ? 'The history could not be loaded.' : 'No samples in this period yet.'}</p>}
        </Card>
      )}
    </section>
  );
}

const LEVELS = {
  normal: { label: 'Normal', tone: 'up', bar: 'bg-up' },
  warn: { label: 'High', tone: 'warn', bar: 'bg-warn' },
  high: { label: 'Too high', tone: 'down', bar: 'bg-down' },
} as const;
type Level = keyof typeof LEVELS;
const levelOf = (kind: keyof typeof OLT_LIMITS, value: number | null | undefined): Level | undefined =>
  value == null ? undefined : value >= OLT_LIMITS[kind].high ? 'high' : value >= OLT_LIMITS[kind].warn ? 'warn' : 'normal';

function StatCard({ metric, title, icon, value, unit, level, hint, points, from, to, loading, format, max }: {
  metric: Metric;
  title: string;
  icon: ReactNode;
  value: number | null | undefined;
  unit: string;
  /** Shown as a word next to the title; left out when the metric has no limit. */
  level?: Level;
  hint: string;
  points: OltHistoryPoint[];
  from: number;
  to: number;
  loading: boolean;
  format: (n: number) => string;
  /** Full meter and top of the chart. */
  max: number;
}) {
  const data = useMemo(() => points.map((p) => ({ at: Date.parse(p.at), value: p[metric] })), [points, metric]);
  const values = data.flatMap((d) => (d.value == null ? [] : [d.value]));
  const known = value != null;
  return (
    <Card className="min-w-0 p-5">
      <div className="flex h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-strong">{icon}</span>
          <h3 className="truncate text-[13px] font-medium text-muted-strong">{title}</h3>
        </div>
        {level && <Badge tone={LEVELS[level].tone} dot>{LEVELS[level].label}</Badge>}
      </div>
      <p className="num mt-4 h-[34px] text-[32px] leading-none font-bold tracking-tight whitespace-nowrap text-strong">
        {known ? <>{value}<span className="text-base font-medium tracking-normal text-muted">{unit}</span></> : <span className="text-muted">—</span>}
      </p>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        {known && <div className={clsx('h-full rounded-full', LEVELS[level ?? 'normal'].bar)} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />}
      </div>
      <p className="num mt-2 text-xs text-muted">{known ? hint : 'Not reported by this OLT'}</p>
      {loading ? (
        <Skeleton className="mt-5 h-[120px]" />
      ) : values.length > 1 && (
        <div className="mt-5 border-t border-hairline pt-4">
          <LineTrend data={data} from={from} to={to} format={format} max={max} height={120} />
          <dl className="num mt-3 flex flex-wrap justify-between gap-x-3 text-xs text-muted">
            <div className="flex gap-1.5"><dt>Lowest</dt><dd className="text-muted-strong">{Math.min(...values)}{metric !== 'online' && unit}</dd></div>
            <div className="flex gap-1.5"><dt>Highest</dt><dd className="text-muted-strong">{Math.max(...values)}{metric !== 'online' && unit}</dd></div>
          </dl>
        </div>
      )}
    </Card>
  );
}

const portNumber = (s: string) => /\d+(?:\/\d+)*$/.exec(s)?.[0] ?? s;
const reading = (n: number | null | undefined, unit: string, digits = 1) => (n == null ? '—' : `${n.toFixed(digits)} ${unit}`);

const SIGNAL = [
  { key: 'good', label: 'Good', className: 'bg-up' },
  { key: 'strong', label: 'Too strong', className: 'bg-info' },
  { key: 'weak', label: 'Weak', className: 'bg-warn' },
  { key: 'poor', label: 'Poor', className: 'bg-down' },
  { key: 'none', label: 'No reading', className: 'bg-surface-3' },
] as const;
const signalOf = (rx: number | null): (typeof SIGNAL)[number]['key'] =>
  rx == null ? 'none' : rx < RX_POOR_DBM ? 'poor' : rx < RX_WEAK_DBM ? 'weak' : rx > RX_STRONG_DBM ? 'strong' : 'good';

/** ONUs and laser of each PON port, signal quality, interfaces and uplink modules. */
export function OltPorts({ olt, onus }: { olt: Olt; onus: Onu[] }) {
  const present = useMemo(() => onus.filter((o) => o.present), [onus]);
  const pons = useMemo(() => {
    const rows = new Map<string, { port: string; onus: Onu[]; optic?: OltOptic }>();
    const row = (port: string) => rows.get(port) ?? rows.set(port, { port, onus: [] }).get(port)!;
    for (const o of present) {
      const port = ponOf(o);
      if (port) row(port).onus.push(o);
    }
    for (const x of olt.health?.optics ?? []) if (x.kind === 'PON') row(portNumber(x.port)).optic = x;
    return [...rows.values()].sort((a, b) => a.port.localeCompare(b.port, 'en', { numeric: true }));
  }, [present, olt.health]);
  const laser = pons.some((p) => p.optic);
  const uplinks = olt.health?.optics.filter((x) => x.kind === 'UPLINK') ?? [];
  const interfaces = olt.health?.interfaces ?? [];
  if (!pons.length && !uplinks.length && !interfaces.length) return null;

  return (
    <>
      {!!pons.length && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="min-w-0 xl:col-span-2">
            <CardHeader title="PON ports" subtitle="ONUs online, their average signal, and the OLT's laser on each port" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-hairline">
                  <tr>
                    <Th>PON</Th><Th>ONUs online</Th><Th align="right">Weak</Th><Th align="right">Average RX</Th>
                    {laser && <><Th align="right">Laser TX</Th><Th align="right">Laser temp.</Th><Th align="right">Voltage</Th><Th align="right">Bias</Th></>}
                  </tr>
                </thead>
                <tbody>
                  {pons.map(({ port, onus: list, optic }) => {
                    const online = list.filter((o) => o.status === 'ONLINE').length;
                    const rx = list.flatMap((o) => (o.rxPower == null ? [] : [o.rxPower]));
                    const weak = rx.filter((n) => n < RX_WEAK_DBM).length;
                    return (
                      <tr key={port} className="border-b border-hairline last:border-0">
                        <Td className="num font-medium text-strong">{port}</Td>
                        <Td>
                          <div className="flex items-center gap-3">
                            <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                              <div className="h-full rounded-full bg-primary" style={{ width: `${list.length ? (online / list.length) * 100 : 0}%` }} />
                            </div>
                            <span className="num whitespace-nowrap text-strong">{online}<span className="text-muted"> / {list.length}</span></span>
                          </div>
                        </Td>
                        <Td align="right" className={clsx('num', weak ? 'text-warn' : 'text-muted-strong')}>{weak}</Td>
                        <Td align="right" className="num whitespace-nowrap text-muted-strong">{rx.length ? reading(rx.reduce((a, b) => a + b, 0) / rx.length, 'dBm') : '—'}</Td>
                        {laser && <OpticCells optic={optic} />}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <SignalQuality onus={present} />
        </div>
      )}

      {(!!interfaces.length || !!uplinks.length) && (
        <div className={clsx('grid gap-4', !!interfaces.length && !!uplinks.length && 'xl:grid-cols-2')}>
          {!!interfaces.length && (
            <Card className="min-w-0">
              <CardHeader title="Interfaces" subtitle="Traffic is the average between the last two syncs" />
              <div className="scrollbar-thin max-h-[420px] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-surface"><tr><Th>Interface</Th><Th>State</Th><Th align="right">Speed</Th><Th align="right">In</Th><Th align="right">Out</Th></tr></thead>
                  <tbody>
                    {interfaces.map((i) => (
                      <tr key={i.index} className="border-t border-hairline">
                        <Td className="num font-medium text-strong">{i.name}</Td>
                        <Td className={i.up ? 'text-up' : 'text-muted'}>{i.up ? 'Up' : 'Down'}</Td>
                        <Td align="right" className="num whitespace-nowrap text-muted-strong">{i.up ? fmtMbps(i.speedMbps) : '—'}</Td>
                        <Td align="right" className="num whitespace-nowrap text-strong">{fmtMbps(i.inMbps)}</Td>
                        <Td align="right" className="num whitespace-nowrap text-strong">{fmtMbps(i.outMbps)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {!!uplinks.length && (
            <Card className="min-w-0">
              <CardHeader title="Uplink modules" subtitle="SFP readings of the uplink ports" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr><Th>Port</Th><Th align="right">RX</Th><Th align="right">TX</Th><Th align="right">Temperature</Th><Th align="right">Voltage</Th><Th align="right">Bias</Th></tr></thead>
                  <tbody>
                    {uplinks.map((x) => (
                      <tr key={x.port} className="border-t border-hairline">
                        <Td className="num font-medium text-strong">{x.port}</Td>
                        <Td align="right" className="num whitespace-nowrap text-strong">{reading(x.rxPower, 'dBm', 2)}</Td>
                        <OpticCells optic={x} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

function OpticCells({ optic: x }: { optic: OltOptic | undefined }) {
  const cell = 'num whitespace-nowrap text-muted-strong';
  return (
    <>
      <Td align="right" className={cell}>{reading(x?.txPower, 'dBm', 2)}</Td>
      <Td align="right" className={cell}>{reading(x?.temperature, '°C')}</Td>
      <Td align="right" className={cell}>{reading(x?.voltage, 'V', 2)}</Td>
      <Td align="right" className={cell}>{reading(x?.bias, 'mA')}</Td>
    </>
  );
}

function SignalQuality({ onus }: { onus: Onu[] }) {
  const count = (key: string) => onus.filter((o) => signalOf(o.rxPower) === key).length;
  const segments = SIGNAL.map((s) => ({ ...s, n: count(s.key) }));
  const worst = onus.reduce<Onu | null>((w, o) => (o.rxPower != null && (w?.rxPower == null || o.rxPower < w.rxPower) ? o : w), null);
  return (
    <Card>
      <CardHeader title="Signal quality" subtitle="Light received by the ONUs" />
      <div className="px-6 pb-6">
        <div className="flex h-3 gap-[2px] overflow-hidden rounded-sm" aria-hidden>
          {segments.map((s) => (s.n ? <div key={s.key} className={s.className} style={{ flexGrow: s.n }} title={`${s.label}: ${s.n}`} /> : null))}
        </div>
        <ul className="mt-4 divide-y divide-hairline">
          {segments.map((s) => (
            <li key={s.key} className="flex items-center justify-between py-2.5 text-sm">
              <span className="flex items-center gap-2.5 text-muted-strong"><span className={clsx('size-2.5 rounded-sm', s.className)} />{s.label}</span>
              <span className="num font-medium text-strong">{s.n}</span>
            </li>
          ))}
        </ul>
        {worst && (
          <p className="mt-2 border-t border-hairline pt-4 text-sm text-muted">
            Weakest: <span className="num text-strong">{worst.position}</span>{worst.customer && <span className="text-muted-strong"> {worst.customer.name}</span>} · <RxPower value={worst.rxPower} />
          </p>
        )}
      </div>
    </Card>
  );
}

const fmtMbps = (n: number | null) => (n == null ? '—' : n >= 1000 ? `${Number((n / 1000).toFixed(2))} Gbps` : `${n >= 10 ? Math.round(n) : n} Mbps`);
