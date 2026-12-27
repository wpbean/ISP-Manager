import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtDateTime } from '@/lib/format';

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = 86_400_000;

/** Round local times: every few hours for a day, midnights for longer ranges. */
function timeTicks(from: number, to: number) {
  const hours = to - from <= 2 * DAY ? 6 : 24 * Math.ceil((to - from) / DAY / 6);
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  const ticks: number[] = [];
  for (; d.getTime() <= to; d.setHours(d.getHours() + hours)) if (d.getTime() >= from) ticks.push(d.getTime());
  return ticks;
}

/**
 * Single-series line over time (dataviz skill): 2px line, flat tint below it, recessive grid, crosshair + tooltip.
 * Empty values break the line. The card title names the series, so there is no legend.
 */
export function LineTrend({ data, from, to, format, max, height = 150 }: {
  data: { at: number; value: number | null }[];
  from: number;
  to: number;
  format: (n: number) => string;
  /** Top of the axis, which starts at 0. */
  max: number;
  height?: number;
}) {
  const daily = to - from > 2 * DAY;
  const tick = { fill: 'var(--muted)', fontSize: 11, fontFamily: 'IBM Plex Sans' };
  // A lone sample between two gaps has no line to belong to.
  const lone = (i: number) => data[i]?.value != null && data[i - 1]?.value == null && data[i + 1]?.value == null;
  return (
    <div style={{ height }} className="w-full min-w-0">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="at"
            type="number"
            scale="time"
            domain={[from, to]}
            ticks={timeTicks(from, to)}
            tickFormatter={(t: number) => {
              const d = new Date(t);
              return daily ? `${d.getDate()}/${d.getMonth() + 1}` : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
            }}
            tickLine={false}
            axisLine={false}
            tick={tick}
            dy={6}
          />
          <YAxis tickLine={false} axisLine={false} width={36} tick={tick} ticks={max % 2 ? [0, max] : [0, max / 2, max]} domain={[0, max]} />
          <Tooltip
            cursor={{ stroke: 'var(--muted)', strokeWidth: 1 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as { at: number; value: number | null } | undefined;
              return active && p?.value != null ? (
                <div className="rounded-lg border border-hairline bg-surface px-3 py-2">
                  <p className="num text-xs text-muted">{fmtDateTime(new Date(p.at).toISOString())}</p>
                  <p className="num mt-0.5 text-sm font-semibold text-strong">{format(p.value)}</p>
                </div>
              ) : null;
            }}
          />
          <Area
            dataKey="value"
            type="linear"
            stroke="var(--chart-bar)"
            strokeWidth={2}
            fill="var(--chart-bar)"
            fillOpacity={0.12}
            isAnimationActive={false}
            dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
              index != null && lone(index) && cy != null ? <circle key={index} cx={cx} cy={cy} r={3} fill="var(--chart-bar)" /> : <g key={index} />
            }
            activeDot={{ r: 4, fill: '#FCD535', stroke: 'var(--surface)', strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
