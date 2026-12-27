import { memo, useCallback, useEffect, useImperativeHandle, type DragEvent, type Ref } from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { clsx } from 'clsx';
import { Box, ChevronDown, ChevronRight, MapPin, Plus, Server, Split } from 'lucide-react';
import { fiberColorFor, ponLabel, type FiberCustomer, type FiberNetwork, type FiberNode, type FiberNodeType } from '@isp/shared';
import { useTheme } from '@/lib/theme';
import { coreTag, fiberHex, fmtLength, fmtMarks, nodePos, outputPorts, type NetIndex } from '@isp/shared';
import { STATUS_COLORS } from '@/components/MapTiles';
import { TOUCH_QUERY, useMediaQuery } from '@/lib/useMediaQuery';
import type { FeedDraft } from './FeedSplitterModal';
import { DND_TYPE, type Selection } from './types';

// Fixed geometry so customer leaves line up with splitter port rows.
export const NODE_W = 236;
export const HEADER_H = 58;
export const ROW_H = 24;
export const PAD = 6;
const LEAF_GAP = 64;
/** Customer leaf pill width (`w-[176px]`). */
const LEAF_W = 176;
/** Splitters-inside strip at the bottom of a TJ box. */
const BOX_FOOT_H = 34;
/** One-line notes strip under a TJ box header (only when it has notes). */
const BOX_NOTE_H = 26;
/** Expanded TJ box: splitters are drawn nested inside, inset from the box edges. */
const NEST_INSET = 20;
const NEST_GAP = 14;
/** Handle radius (size-2.5 = 10px): React Flow reports edge endpoints at the handle's outer edge. */
const HANDLE_R = 5;
const NEST_ADD_H = 30;
/** TJ boxes are wider: their rows carry a splice tray between the in and out columns. */
export const BOX_W = 284;
/** Width of the splice tray drawn in the middle of a TJ box's rows. */
const TRAY_W = 48;
export const NESTED_W = BOX_W - NEST_INSET * 2;

/** Collapsed height (TJ boxes without their nested splitter area). */
export function nodeHeight(n: FiberNode): number {
  const ports = outputPorts(n);
  if (n.type === 'TJ_BOX') return HEADER_H + (n.notes?.trim() ? BOX_NOTE_H : 0) + PAD * 2 + ports * ROW_H + BOX_FOOT_H + 2;
  return HEADER_H + (ports ? PAD * 2 + ports * ROW_H : 0);
}

/** Splitters installed in a TJ box, in a stable order. */
export function boxSplitters(ix: NetIndex, boxId: string): FiberNode[] {
  return [...(ix.splittersInBox.get(boxId) ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Height of the nested-splitter area of an expanded TJ box. */
function nestedAreaH(splitters: FiberNode[], canManage: boolean): number {
  if (!splitters.length && !canManage) return 0;
  return NEST_GAP + splitters.reduce((h, s) => h + nodeHeight(s) + NEST_GAP, 0) + (canManage ? NEST_ADD_H + NEST_GAP : 0);
}

/** On-canvas height of any node, honouring the expanded state of TJ boxes. */
export function displayHeight(n: FiberNode, ix: NetIndex, expanded: ReadonlySet<string>, canManage: boolean): number {
  const base = nodeHeight(n);
  return n.type === 'TJ_BOX' && expanded.has(n.id) ? base + nestedAreaH(boxSplitters(ix, n.id), canManage) : base;
}

/** The TJ box a splitter is drawn inside (null for free-standing splitters and other nodes). */
export function nestBox(ix: NetIndex, n: FiberNode | undefined): FiberNode | null {
  if (n?.type !== 'SPLITTER' || !n.boxId) return null;
  const box = ix.nodes.get(n.boxId);
  return box?.type === 'TJ_BOX' ? box : null;
}

// ---- Node components -------------------------------------------------------
type NodeData = {
  node: FiberNode;
  ix: NetIndex;
  /** Splitter drawn inside its TJ box. */
  nested?: boolean;
  /** TJ box: nested splitters shown. */
  expanded?: boolean;
  canManage?: boolean;
  onToggle?: (boxId: string) => void;
  onAddSplitter?: (boxId: string) => void;
  onSelectNode?: (id: string) => void;
};
type FiberFlowNode = Node<NodeData, 'olt' | 'box' | 'splitter'>;
type LeafNode = Node<{ customer: FiberCustomer }, 'customer'>;

const TYPE_ICON: Record<FiberNodeType, typeof Server> = { OLT: Server, TJ_BOX: Box, SPLITTER: Split };

function Shell({
  node,
  ix,
  selected,
  children,
  sub,
  width = NODE_W,
  nested,
  action,
}: {
  node: FiberNode;
  ix: NetIndex;
  selected: boolean;
  children?: React.ReactNode;
  sub: React.ReactNode;
  width?: number;
  nested?: boolean;
  action?: React.ReactNode;
}) {
  const Icon = TYPE_ICON[node.type];
  const hasGps = nodePos(ix, node) != null;
  return (
    <div
      style={{ width }}
      className={clsx(
        'rounded-lg border text-left transition-colors',
        nested ? 'bg-surface-2' : 'bg-surface shadow-sm',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-hairline hover:border-surface-3',
      )}
    >
      <div className="flex items-center gap-2.5 px-3" style={{ height: HEADER_H }}>
        <span
          className={clsx(
            'flex size-8 shrink-0 items-center justify-center rounded-md',
            node.type === 'OLT' ? 'bg-primary text-on-primary' : nested ? 'bg-surface text-accent' : 'bg-surface-2 text-accent',
          )}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="num truncate text-[13px] font-semibold text-strong">{node.name}</p>
          <p className="truncate text-[11px] text-muted">{sub}</p>
        </div>
        {action}
        {!nested && (
          <MapPin
            className={clsx('size-3.5 shrink-0', hasGps ? 'text-up' : 'text-surface-3')}
            aria-label={hasGps ? 'Has GPS location' : 'No GPS location'}
          />
        )}
      </div>
      {children}
    </div>
  );
}

const handleCls = '!size-2.5 !border-2 !border-surface';
const handleBg = { background: 'var(--muted-strong)' };

function PortRows({ node, ix }: NodeData) {
  const count = outputPorts(node);
  if (!count) return null;
  return (
    <div className="border-t border-hairline" style={{ paddingTop: PAD, paddingBottom: PAD }}>
      {Array.from({ length: count }, (_, i) => {
        const port = i + 1;
        const link = ix.outByPort.get(`${node.id}:${port}`);
        const cust = ix.custByPort.get(`${node.id}:${port}`);
        const target = link ? ix.nodes.get(link.toNodeId) : undefined;
        const color = node.type === 'SPLITTER' ? fiberHex(fiberColorFor(port)) : null;
        const used = !!(link || cust);
        return (
          <div key={port} className="relative flex items-center gap-2 px-3 text-[11px]" style={{ height: ROW_H }}>
            {color ? (
              <span className="size-2.5 shrink-0 rounded-full ring-1 ring-hairline" style={{ background: color }} />
            ) : (
              <span className={clsx('size-1.5 shrink-0 rounded-full', used ? 'bg-up' : 'bg-surface-3')} />
            )}
            <span className="num w-12 shrink-0 text-muted-strong">{node.type === 'OLT' ? ponLabel(node.ponPrefix, port) : `P${port}`}</span>
            <span className={clsx('num min-w-0 flex-1 truncate text-right', used ? 'text-strong' : 'text-muted')}>
              {target ? <>→ {target.name}</> : cust ? '' : 'free'}
            </span>
            <Handle
              type="source"
              id={`p${port}`}
              position={Position.Right}
              className={handleCls}
              style={{ background: color ?? (used ? '#0ecb81' : 'var(--muted-strong)') }}
            />
          </div>
        );
      })}
    </div>
  );
}

const STUB = 9;
const coreStroke = (color: string | null | undefined) => fiberHex(color) ?? 'var(--muted-strong)';

/** Cubic bezier from (x0,y0) to (x1,y1) with horizontal tangents, split at t = 0.5 into two halves. */
function spliceHalves(x0: number, y0: number, x1: number, y1: number): [string, string, { x: number; y: number }] {
  const xm = (x0 + x1) / 2;
  const ym = (y0 + y1) / 2;
  const q = (x1 - x0) / 4;
  // Control points of each half (de Casteljau on P0=(x0,y0) P1=(xm,y0) P2=(xm,y1) P3=(x1,y1)).
  const a = `M${x0},${y0} C${x0 + q},${y0} ${xm - q / 2},${(y0 + ym) / 2} ${xm},${ym}`;
  const b = `M${xm},${ym} C${xm + q / 2},${(ym + y1) / 2} ${x1 - q},${y1} ${x1},${y1}`;
  return [a, b, { x: xm, y: ym }];
}

/**
 * Splice tray of a TJ box: each incoming core (left, its own color) is drawn joined to the outgoing
 * core it is spliced to (right, that core's color), with a dot at the fusion point.
 */
function SpliceTray({ node, ix, count }: { node: FiberNode; ix: NetIndex; count: number }) {
  const y = (p: number) => (p - 0.5) * ROW_H;
  const joins: { inPos: number; out: number; inColor: string; outColor: string; title: string }[] = [];
  const looseIn: { pos: number; color: string }[] = [];
  const looseOut: { pos: number; color: string }[] = [];
  for (let p = 1; p <= count; p++) {
    const inL = ix.inBySlot.get(`${node.id}:${p}`);
    const joined = ix.spliceOf.get(`${node.id}:${p}`);
    const outL = ix.outByPort.get(`${node.id}:${p}`);
    if (joined?.fromPort != null) {
      joins.push({
        inPos: p,
        out: joined.fromPort,
        inColor: inL ? coreStroke(inL.coreColor) : 'var(--surface-3)',
        outColor: coreStroke(joined.coreColor),
        title: `In ${p}${inL ? ` (${[coreTag(inL), inL.coreColor].filter(Boolean).join(' ')})` : ''} spliced to Out ${joined.fromPort} (${[coreTag(joined), joined.coreColor].filter(Boolean).join(' ')})`,
      });
    } else if (inL) looseIn.push({ pos: p, color: coreStroke(inL.coreColor) });
    if (outL && outL.spliceIn == null) looseOut.push({ pos: p, color: coreStroke(outL.coreColor) });
  }
  const h = count * ROW_H;
  return (
    <svg
      width={TRAY_W}
      height={h}
      viewBox={`0 0 ${TRAY_W} ${h}`}
      className="pointer-events-none absolute left-1/2 -translate-x-1/2 overflow-visible"
      style={{ top: PAD }}
      aria-hidden
    >
      {/* Tray outline */}
      <rect x={4} y={1} width={TRAY_W - 8} height={h - 2} rx={4} fill="var(--canvas)" fillOpacity={0.5} stroke="var(--hairline)" />
      {joins.map((j) => {
        const [a, b, m] = spliceHalves(0, y(j.inPos), TRAY_W, y(j.out));
        return (
          <g key={j.inPos}>
            <title>{j.title}</title>
            <path d={a} fill="none" stroke="var(--surface)" strokeWidth={4.5} strokeLinecap="round" />
            <path d={b} fill="none" stroke="var(--surface)" strokeWidth={4.5} strokeLinecap="round" />
            <path d={a} fill="none" stroke={j.inColor} strokeWidth={2.5} strokeLinecap="round" />
            <path d={b} fill="none" stroke={j.outColor} strokeWidth={2.5} strokeLinecap="round" />
            <circle cx={m.x} cy={m.y} r={2.75} fill="var(--text-strong)" stroke="var(--surface)" strokeWidth={1.25} />
          </g>
        );
      })}
      {/* Cores not spliced: a short stub with an open end. */}
      {looseIn.map((c) => (
        <g key={`i${c.pos}`}>
          <path d={`M0,${y(c.pos)} H${STUB}`} stroke={c.color} strokeWidth={2.5} strokeLinecap="round" />
          <circle cx={STUB + 2} cy={y(c.pos)} r={2} fill="none" stroke={c.color} strokeWidth={1.25} />
        </g>
      ))}
      {looseOut.map((c) => (
        <g key={`o${c.pos}`}>
          <path d={`M${TRAY_W - STUB},${y(c.pos)} H${TRAY_W}`} stroke={c.color} strokeWidth={2.5} strokeLinecap="round" />
          <circle cx={TRAY_W - STUB - 2} cy={y(c.pos)} r={2} fill="none" stroke={c.color} strokeWidth={1.25} />
        </g>
      ))}
    </svg>
  );
}

/** TJ box rows: core in on the left (splice position), splice tray in the middle, core out on the right. */
function BoxRows({ node, ix }: NodeData) {
  const count = outputPorts(node);
  if (!count) return null;
  const side = `calc(50% - ${TRAY_W / 2 + 4}px)`;
  return (
    <div className="relative border-t border-hairline" style={{ paddingTop: PAD, paddingBottom: PAD }}>
      <SpliceTray node={node} ix={ix} count={count} />
      {Array.from({ length: count }, (_, i) => {
        const port = i + 1;
        const inLink = ix.inBySlot.get(`${node.id}:${port}`);
        const inFrom = inLink ? ix.nodes.get(inLink.fromNodeId) : undefined;
        const link = ix.outByPort.get(`${node.id}:${port}`);
        const target = link ? ix.nodes.get(link.toNodeId) : undefined;
        return (
          <div key={port} className="relative text-[11px]" style={{ height: ROW_H }}>
            <Handle
              type="target"
              id={`i${port}`}
              position={Position.Left}
              className={handleCls}
              style={{ background: inLink ? (fiberHex(inLink.coreColor) ?? '#0ecb81') : 'var(--muted-strong)' }}
            />
            <div className="absolute inset-y-0 left-3 flex items-center gap-1.5" style={{ width: `calc(${side} - 12px)` }}>
              <span className="num w-3.5 shrink-0 text-muted-strong">{port}</span>
              <span
                className={clsx('num min-w-0 flex-1 truncate', inFrom ? 'text-strong' : 'text-muted')}
                title={inFrom ? `In ${port} ← ${inFrom.name} ${[coreTag(inLink!), inLink!.coreColor].filter(Boolean).join(' ')}` : undefined}
              >
                {inFrom ? <>← {inFrom.name}{inLink?.coreNumber != null && <span className="text-muted"> #{inLink.coreNumber}</span>}</> : '—'}
              </span>
            </div>
            <div className="absolute inset-y-0 right-3 flex items-center justify-end gap-1.5" style={{ width: `calc(${side} - 12px)` }}>
              <span
                className={clsx('num min-w-0 truncate text-right', target ? 'text-strong' : 'text-muted')}
                title={target && link ? `Out ${port} → ${target.name} ${[coreTag(link), link.coreColor].filter(Boolean).join(' ')}` : undefined}
              >
                {target ? <>→ {target.name}{link?.coreNumber != null && <span className="text-muted"> #{link.coreNumber}</span>}</> : 'free'}
              </span>
            </div>
            <Handle
              type="source"
              id={`p${port}`}
              position={Position.Right}
              className={handleCls}
              style={{ background: link ? (fiberHex(link.coreColor) ?? '#0ecb81') : 'var(--muted-strong)' }}
            />
          </div>
        );
      })}
    </div>
  );
}

const OltNode = memo(function OltNode({ data, selected }: NodeProps<FiberFlowNode>) {
  const n = data.node;
  const uplink = data.ix.into.get(n.id)?.[0];
  const upFrom = uplink ? data.ix.nodes.get(uplink.fromNodeId) : undefined;
  const info = [n.ipAddress, n.model].filter(Boolean).join(' · ') || `${n.ponPorts ?? 0} PON ports`;
  return (
    <Shell
      node={n}
      ix={data.ix}
      selected={selected}
      sub={upFrom ? <>uplink ← {upFrom.name} Out {uplink!.fromPort ?? ''} · {info}</> : info}
    >
      {/* Uplink input: one core from a TJ box out port (backbone side). */}
      <Handle
        type="target"
        id="in"
        position={Position.Left}
        className={handleCls}
        title={upFrom ? `Uplink from ${upFrom.name}` : 'Uplink — drag a TJ box out port here'}
        style={{ ...handleBg, ...(uplink ? { background: fiberHex(uplink.coreColor) ?? '#0ecb81' } : {}), top: HEADER_H / 2 }}
      />
      <PortRows {...data} />
    </Shell>
  );
});

const BoxNode = memo(function BoxNode({ data, selected }: NodeProps<FiberFlowNode>) {
  const n = data.node;
  const note = n.notes?.trim();
  const splitters = boxSplitters(data.ix, n.id);
  const expanded = !!data.expanded;
  const sources = [...new Set((data.ix.into.get(n.id) ?? []).map((l) => data.ix.nodes.get(l.fromNodeId)?.name).filter(Boolean))];
  const sub = sources.length ? `in ← ${sources.join(', ')}` : n.address || 'Joint / distribution box';
  const area = expanded ? nestedAreaH(splitters, !!data.canManage) : 0;
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <Shell node={n} ix={data.ix} selected={selected} sub={sub} width={BOX_W}>
      {note && (
        <div
          style={{ height: BOX_NOTE_H }}
          className="flex items-center border-t border-hairline px-3 text-[11px] text-muted-strong"
          title={note}
        >
          <span className="truncate">{note}</span>
        </div>
      )}
      <BoxRows {...data} />
      <div style={{ height: BOX_FOOT_H }} className="relative flex items-center gap-1.5 border-t border-hairline pr-3 pl-1.5 text-[11px] text-muted">
        {/* Collapsed: cables to/from hidden splitters attach here. */}
        <Handle type="target" id="spl-in" position={Position.Left} isConnectable={false} className={handleCls} style={{ ...handleBg, opacity: expanded ? 0 : 1 }} />
        <button
          type="button"
          onClick={stop(() => data.onToggle?.(n.id))}
          className="nodrag flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-medium text-muted-strong hover:bg-surface-2 hover:text-strong"
          aria-expanded={expanded}
          title={expanded ? 'Collapse splitters' : 'Expand to see and manage splitters'}
        >
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          <Split className="size-3.5 text-accent" />
          <span className="num">{splitters.length}</span>
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {expanded ? (
            <span className="truncate">{splitters.length ? 'Splitters inside' : 'No splitters inside'}</span>
          ) : splitters.length ? (
            splitters.map((s) => {
              const total = outputPorts(s);
              const used = Array.from({ length: total }, (_, i) => i + 1).filter(
                (p) => data.ix.custByPort.has(`${s.id}:${p}`) || data.ix.outByPort.has(`${s.id}:${p}`),
              ).length;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={stop(() => data.onSelectNode?.(s.id))}
                  title={`${s.name} · ${s.splitterRatio ?? '—'} · ${used}/${total} ports used`}
                  className="nodrag num shrink-0 rounded-sm bg-surface-2 px-1.5 py-0.5 text-muted-strong hover:text-strong"
                >
                  {s.name} <span className="text-muted">{used}/{total}</span>
                </button>
              );
            })
          ) : (
            <span className="truncate">No splitters inside</span>
          )}
        </div>
        <Handle type="source" id="spl-out" position={Position.Right} isConnectable={false} className={handleCls} style={{ ...handleBg, opacity: expanded ? 0 : 1 }} />
      </div>
      {area > 0 && (
        <div style={{ height: area }} className="relative border-t border-hairline bg-canvas/40">
          {data.canManage && (
            <button
              type="button"
              onClick={stop(() => data.onAddSplitter?.(n.id))}
              style={{ left: NEST_INSET, right: NEST_INSET, bottom: NEST_GAP, height: NEST_ADD_H }}
              className="nodrag absolute flex items-center justify-center gap-1.5 rounded-md border border-dashed border-hairline text-[12px] font-medium text-muted-strong hover:border-primary hover:text-strong"
            >
              <Plus className="size-3.5" /> Add splitter
            </button>
          )}
        </div>
      )}
    </Shell>
  );
});

const SplitterNode = memo(function SplitterNode({ data, selected }: NodeProps<FiberFlowNode>) {
  const n = data.node;
  const box = n.boxId ? data.ix.nodes.get(n.boxId) : undefined;
  const feed = data.ix.into.get(n.id)?.[0];
  const feedFrom = feed ? data.ix.nodes.get(feed.fromNodeId) : undefined;
  // Nested: the box is obvious, so say what feeds it instead.
  const where = data.nested
    ? feed && feedFrom
      ? ` · ← ${feedFrom.id === n.boxId ? '' : `${feedFrom.name} `}${feedFrom.type === 'TJ_BOX' ? 'Out' : feedFrom.type === 'OLT' ? 'PON' : 'P'} ${feed.fromPort ?? ''}`
      : ' · not fed'
    : box
      ? ` · in ${box.name}`
      : '';
  return (
    <Shell node={n} ix={data.ix} selected={selected} nested={data.nested} width={data.nested ? NESTED_W : NODE_W} sub={<>{n.splitterRatio ?? '—'}{where}</>}>
      <Handle
        type="target"
        id="in"
        position={Position.Left}
        className={handleCls}
        style={{ ...handleBg, ...(feed ? { background: fiberHex(feed.coreColor) ?? '#0ecb81' } : {}), top: HEADER_H / 2 }}
      />
      <PortRows {...data} />
    </Shell>
  );
});

const CustomerLeaf = memo(function CustomerLeaf({ data, selected }: NodeProps<LeafNode>) {
  const c = data.customer;
  return (
    <div
      className={clsx(
        'flex w-[176px] items-center gap-2 rounded-full border bg-surface-2 px-2.5 text-[11px]',
        selected ? 'border-primary' : 'border-hairline',
      )}
      style={{ height: ROW_H - 4, marginTop: 2 }}
      title={`${c.name} · ${c.customerCode}`}
    >
      <Handle type="target" id="in" position={Position.Left} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-transparent" isConnectable={false} />
      <span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLORS[c.status] }} />
      <span className="min-w-0 flex-1 truncate text-strong">{c.name}</span>
      {c.rxPower != null && <span className={clsx('num shrink-0', c.rxPower < -27 ? 'text-down' : 'text-muted')}>{c.rxPower.toFixed(1)}</span>}
    </div>
  );
});

const nodeTypes = { olt: OltNode, box: BoxNode, splitter: SplitterNode, customer: CustomerLeaf };

// ---- Edge ------------------------------------------------------------------
/** Very dark / very light cores (Black, White) vanish on one theme: give them a visible sheath. */
function casingFor(color: string | null): string {
  if (!color || !color.startsWith('#') || color.length !== 7) return 'var(--surface-3)';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum < 0.12 || lum > 0.9 ? 'var(--muted)' : 'var(--surface-3)';
}

/** Orthogonal polyline with rounded corners. */
function roundedPath(pts: [number, number][], r = 6): string {
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    const rin = Math.min(r, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const ux = Math.sign(x - px), uy = Math.sign(y - py);
    const vx = Math.sign(nx - x), vy = Math.sign(ny - y);
    d += ` L ${x - ux * rin} ${y - uy * rin} Q ${x} ${y} ${x + vx * rin} ${y + vy * rin}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L ${last[0]} ${last[1]}`;
}

/**
 * Cable inside an expanded TJ box (box Out N → nested splitter, nested splitter → nested splitter or → box In N).
 * Routed like a cable tray: right gutter → gap above the target splitter → left gutter → splitter input,
 * so it never crosses a splitter.
 */
type InternalEdgeT = Edge<
  {
    color: string | null;
    fromBox: boolean;
    lane: number;
    title: string;
    /** Nested splitter output back into its own box (In N): how far the port sits below the splitter's top. */
    rise?: number;
  },
  'internal'
>;

const LANES = [0, -3, 3];

function InternalEdge({ id, sourceX, sourceY, targetX, targetY, data, selected }: EdgeProps<InternalEdgeT>) {
  const lane = LANES[(data?.lane ?? 0) % LANES.length];
  // Box edges, recovered from the handle positions.
  const boxRight = data?.fromBox ? sourceX - HANDLE_R : sourceX - HANDLE_R + NEST_INSET;
  const toBox = data?.rise != null;
  const boxLeft = targetX + HANDLE_R - (toBox ? 0 : NEST_INSET);
  const rx = boxRight - NEST_INSET / 2 + lane;
  // Into the box's own In N: pass outside the left edge, clear of the port numbers.
  const lx = toBox ? boxLeft - 14 + lane : boxLeft + NEST_INSET / 2 - lane;
  const gapY = (toBox ? sourceY - data!.rise! : targetY - HEADER_H / 2) - NEST_GAP / 2;
  const path = roundedPath([
    [sourceX, sourceY],
    [rx, sourceY],
    [rx, gapY],
    [lx, gapY],
    [lx, targetY],
    [targetX, targetY],
  ]);
  const color = selected ? '#FCD535' : (data?.color ?? 'var(--muted-strong)');
  return (
    <>
      <path d={path} fill="none" stroke={selected ? 'var(--surface-3)' : casingFor(data?.color ?? null)} strokeWidth={4.5} strokeLinejoin="round" />
      <BaseEdge id={id} path={path} style={{ stroke: color, strokeWidth: selected ? 2.5 : 2 }} interactionWidth={10} />
      <title>{data?.title}</title>
    </>
  );
}

type FiberEdgeT = Edge<{ linkId: string; label: string | null; color: string | null; onSelect: (id: string) => void }, 'fiber'>;

function FiberEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected }: EdgeProps<FiberEdgeT>) {
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const color = selected ? '#FCD535' : (data?.color ?? 'var(--muted-strong)');
  return (
    <>
      <path d={path} fill="none" stroke={selected ? 'var(--surface-3)' : casingFor(data?.color ?? null)} strokeWidth={6} strokeLinecap="round" />
      <BaseEdge id={id} path={path} style={{ stroke: color, strokeWidth: selected ? 3 : 2.5 }} interactionWidth={18} />
      {data?.label && (
        <EdgeLabelRenderer>
          <button
            type="button"
            onClick={() => data.onSelect(data.linkId)}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            className={clsx(
              'nodrag nopan num pointer-events-auto absolute rounded-md border px-1.5 py-0.5 text-[10px] whitespace-nowrap',
              selected ? 'border-primary bg-surface text-strong' : 'border-hairline bg-surface text-muted-strong hover:text-strong',
            )}
          >
            {data.label}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
const edgeTypes = { fiber: FiberEdge, internal: InternalEdge };

// ---- Graph building --------------------------------------------------------
const FLOW_TYPE: Record<FiberNodeType, FiberFlowNode['type']> = { OLT: 'olt', TJ_BOX: 'box', SPLITTER: 'splitter' };

interface BuildOpts {
  ix: NetIndex;
  sel: Selection | null;
  canManage: boolean;
  expanded: ReadonlySet<string>;
  onToggle: (boxId: string) => void;
  onAddSplitter: (boxId: string) => void;
  onSelectNode: (id: string) => void;
  /** Auto layout: computed positions override the saved ones. */
  layout?: ReadonlyMap<string, { x: number; y: number }>;
  /** Nothing can be dragged (auto layout). */
  locked?: boolean;
}

/** Collapsed TJ box a node is hidden in (nested splitter of a collapsed box). */
function hiddenIn(ix: NetIndex, expanded: ReadonlySet<string>, id: string): string | null {
  const box = nestBox(ix, ix.nodes.get(id));
  return box && !expanded.has(box.id) ? box.id : null;
}

function buildNodes(net: FiberNetwork, o: BuildOpts): Node[] {
  const { ix, sel, canManage, expanded } = o;
  const top: Node[] = [];
  const children: Node[] = [];
  const shared = { ix, canManage, onToggle: o.onToggle, onAddSplitter: o.onAddSplitter, onSelectNode: o.onSelectNode };
  for (const n of net.nodes) {
    const box = nestBox(ix, n);
    if (box) continue; // placed below with its box
    top.push({
      id: n.id,
      type: FLOW_TYPE[n.type],
      position: o.layout?.get(n.id) ?? { x: n.posX, y: n.posY },
      data: { node: n, ...shared, expanded: expanded.has(n.id) } satisfies NodeData,
      draggable: canManage && !o.locked,
      selected: sel?.kind === 'node' && sel.id === n.id,
    });
    // Splitters inside an expanded box: stacked under the box's splice rows, moving with the box.
    if (n.type !== 'TJ_BOX' || !expanded.has(n.id)) continue;
    let y = nodeHeight(n) + NEST_GAP;
    for (const s of boxSplitters(ix, n.id)) {
      children.push({
        id: s.id,
        type: 'splitter',
        parentId: n.id,
        position: { x: NEST_INSET, y },
        data: { node: s, ...shared, nested: true } satisfies NodeData,
        draggable: false,
        // Its box is draggable: a finger starting a drag here must not pan the whole canvas instead.
        ...(canManage && !o.locked ? { className: 'nopan' } : {}),
        selected: sel?.kind === 'node' && sel.id === s.id,
      });
      y += nodeHeight(s) + NEST_GAP;
    }
  }
  // Customers hang off their splitter port as child nodes (move with the splitter).
  const leaves: Node[] = [];
  for (const c of net.customers) {
    const sp = ix.nodes.get(c.fiberNodeId);
    if (!sp || c.splitterPort == null || hiddenIn(ix, expanded, sp.id)) continue;
    leaves.push({
      id: `cust:${c.id}`,
      type: 'customer',
      parentId: c.fiberNodeId,
      position: { x: (nestBox(ix, sp) ? NESTED_W : NODE_W) + LEAF_GAP, y: HEADER_H + PAD + (c.splitterPort - 1) * ROW_H },
      data: { customer: c },
      draggable: false,
      connectable: false,
      selected: sel?.kind === 'customer' && sel.id === c.id,
    });
  }
  // Parents must come before their children.
  return [...top, ...children, ...leaves];
}

function buildEdges(net: FiberNetwork, ix: NetIndex, sel: Selection | null, expanded: ReadonlySet<string>, onSelect: (id: string) => void): Edge[] {
  const edges: Edge[] = [];
  const lanes = new Map<string, number>();
  for (const l of net.links) {
    const from = ix.nodes.get(l.fromNodeId);
    const to = ix.nodes.get(l.toNodeId);
    const parts = [l.cableCode, l.coreNumber != null ? `#${l.coreNumber}` : null, fmtMarks(l), l.length != null ? fmtLength(l.length) : null].filter(Boolean);
    // Cable that stays inside one TJ box (box Out → own splitter, splitter → splitter in the same box).
    const intoOwnBox = to?.type === 'TJ_BOX' && nestBox(ix, from)?.id === to.id;
    const toBox = intoOwnBox ? to.id : nestBox(ix, to)?.id;
    const fromBox = from?.type === 'TJ_BOX' ? from.id : nestBox(ix, from)?.id;
    if (toBox && toBox === fromBox) {
      if (!expanded.has(toBox)) continue; // folded away; shown as "← Out N" / port labels
      const lane = lanes.get(toBox) ?? 0;
      lanes.set(toBox, lane + 1);
      const fromLabel = from?.type === 'TJ_BOX' ? `Out ${l.fromPort ?? 1}` : `${from?.name} P${l.fromPort ?? 1}`;
      edges.push({
        id: l.id,
        type: 'internal',
        source: l.fromNodeId,
        sourceHandle: `p${l.fromPort ?? 1}`,
        target: l.toNodeId,
        targetHandle: intoOwnBox ? `i${l.toPort ?? 1}` : 'in',
        zIndex: 1,
        selected: sel?.kind === 'link' && sel.id === l.id,
        data: {
          color: fiberHex(l.coreColor),
          fromBox: from?.type === 'TJ_BOX',
          lane,
          ...(intoOwnBox ? { rise: HEADER_H + PAD + ((l.fromPort ?? 1) - 0.5) * ROW_H } : {}),
          title: [`${fromLabel} → ${to?.name}${intoOwnBox ? ` In ${l.toPort ?? 1}` : ''}`, ...parts].join(' · '),
        },
      } satisfies InternalEdgeT);
      continue;
    }
    const srcBox = hiddenIn(ix, expanded, l.fromNodeId);
    const dstBox = hiddenIn(ix, expanded, l.toNodeId);
    // Both ends folded into the same collapsed box.
    if ((srcBox ?? l.fromNodeId) === (dstBox ?? l.toNodeId)) continue;
    edges.push({
      id: l.id,
      type: 'fiber',
      source: srcBox ?? l.fromNodeId,
      sourceHandle: srcBox ? 'spl-out' : `p${l.fromPort ?? 1}`,
      target: dstBox ?? l.toNodeId,
      targetHandle: dstBox ? 'spl-in' : to?.type === 'TJ_BOX' ? `i${l.toPort ?? 1}` : 'in',
      selected: sel?.kind === 'link' && sel.id === l.id,
      data: {
        linkId: l.id,
        label: parts.length ? parts.join(' · ') : null,
        color: fiberHex(l.coreColor),
        onSelect,
        ...(srcBox && from ? { label: [from.name, ...parts].join(' · ') } : {}),
      },
    } satisfies FiberEdgeT);
  }
  for (const c of net.customers) {
    if (c.splitterPort == null || !ix.nodes.has(c.fiberNodeId) || hiddenIn(ix, expanded, c.fiberNodeId)) continue;
    edges.push({
      id: `drop:${c.id}`,
      source: c.fiberNodeId,
      sourceHandle: `p${c.splitterPort}`,
      target: `cust:${c.id}`,
      targetHandle: 'in',
      type: 'straight',
      selectable: false,
      focusable: false,
      style: { stroke: fiberHex(fiberColorFor(c.splitterPort)) ?? undefined, strokeWidth: 2, strokeDasharray: '4 3' },
    });
  }
  return edges;
}

/** The core already on out port `port` of TJ box `from`, when `to` is an unfed splitter inside that box. */
function usedCoreFor(ix: NetIndex, from: FiberNode | undefined, port: number | null, to: FiberNode | undefined) {
  if (from?.type !== 'TJ_BOX' || port == null || nestBox(ix, to)?.id !== from.id || ix.into.get(to!.id)?.length) return undefined;
  return ix.outByPort.get(`${from.id}:${port}`);
}

// ---- Canvas ----------------------------------------------------------------
export interface SchematicApi {
  center: () => { x: number; y: number };
  fitView: () => void;
  focus: (nodeId: string) => void;
}

export interface LinkDraft {
  fromNodeId: string;
  fromPort: number | null;
  toNodeId: string;
  /** TJ box target: splice position. */
  toPort?: number | null;
  /** TJ box source: In position to splice to (default: `defaultSplice`). */
  spliceIn?: number | null;
  /** Pre-select an existing cable (add another core to it). */
  cableCode?: string | null;
}

interface Props {
  net: FiberNetwork;
  ix: NetIndex;
  selection: Selection | null;
  onSelect: (s: Selection | null) => void;
  canManage: boolean;
  onConnect: (draft: LinkDraft) => void;
  /** A used core leaving a TJ box was dropped on an unfed splitter inside that box. */
  onFeedSplitter: (draft: FeedDraft) => void;
  /** `boxId` when a splitter is dropped onto a TJ box. */
  onCreateAt: (type: FiberNodeType, pos: { x: number; y: number }, boxId?: string) => void;
  onMoved: (positions: { id: string; x: number; y: number }[]) => void;
  /** TJ boxes whose splitters are shown. */
  expanded: ReadonlySet<string>;
  onToggleBox: (boxId: string) => void;
  onAddSplitter: (boxId: string) => void;
  apiRef: Ref<SchematicApi>;
  /** Phone / portrait tablet: drop the minimap to free up the canvas. */
  compact?: boolean;
  /** Auto layout positions (see `autoLayout`); nodes are not draggable while set. */
  layout?: ReadonlyMap<string, { x: number; y: number }>;
}

function Canvas({ net, ix, selection, onSelect, canManage, onConnect, onFeedSplitter, onCreateAt, onMoved, expanded, onToggleBox, onAddSplitter, apiRef, compact, layout }: Props) {
  const touch = useMediaQuery(TOUCH_QUERY);
  const { theme } = useTheme();
  const rf = useReactFlow();
  const selectLink = useCallback((id: string) => onSelect({ kind: 'link', id }), [onSelect]);
  const selectNode = useCallback((id: string) => onSelect({ kind: 'node', id }), [onSelect]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  useEffect(
    () =>
      setNodes((prev) => {
        // Keep measured sizes so rebuilt nodes don't flash while React Flow re-measures them.
        const measured = new Map(prev.map((n) => [n.id, n.measured]));
        const built = buildNodes(net, { ix, sel: selection, canManage, expanded, onToggle: onToggleBox, onAddSplitter, onSelectNode: selectNode, layout, locked: !!layout });
        // Boxes change height when expanded/collapsed: let React Flow re-measure those.
        return built.map((n) => (n.type === 'box' ? n : { ...n, measured: measured.get(n.id) }));
      }),
    [net, ix, selection, canManage, expanded, onToggleBox, onAddSplitter, selectNode, setNodes, layout],
  );
  useEffect(() => setEdges(buildEdges(net, ix, selection, expanded, selectLink)), [net, ix, selection, expanded, selectLink, setEdges]);

  useImperativeHandle(apiRef, () => ({
    center: () => {
      const el = document.querySelector('.fiber-flow') as HTMLElement | null;
      const r = el?.getBoundingClientRect();
      const p = rf.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 0) / 2, y: (r?.top ?? 0) + (r?.height ?? 0) / 2 });
      return { x: p.x - NODE_W / 2, y: p.y - 60 };
    },
    fitView: () => void rf.fitView({ padding: 0.15, duration: 400 }),
    focus: (id) => {
      // Nested splitters are positioned relative to their box.
      const p = rf.getInternalNode(id)?.internals.positionAbsolute;
      if (p) void rf.setCenter(p.x + NODE_W / 2, p.y + 80, { zoom: Math.max(rf.getZoom(), 1), duration: 400 });
    },
  }));

  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      const from = ix.nodes.get(c.source);
      const to = ix.nodes.get(c.target);
      if (!from || !to || from.id === to.id) return false;
      // OLT uplink: a single core, from a TJ box.
      if (to.type === 'OLT' && (from.type !== 'TJ_BOX' || ix.into.get(to.id)?.length)) return false;
      const port = c.sourceHandle?.startsWith('p') ? Number(c.sourceHandle.slice(1)) : null;
      // A core drawn going out can be turned around to feed a splitter in the same box (the dialog explains).
      if (port != null && usedCoreFor(ix, from, port, to)) return true;
      if (port != null && (ix.outByPort.has(`${from.id}:${port}`) || ix.custByPort.has(`${from.id}:${port}`))) return false;
      if (port == null) return false;
      // TJ boxes take one core per splice position; splitters a single input.
      if (to.type === 'TJ_BOX') {
        const slot = c.targetHandle?.startsWith('i') ? Number(c.targetHandle.slice(1)) : null;
        return slot != null && !ix.inBySlot.has(`${to.id}:${slot}`);
      }
      if (to.type === 'SPLITTER' && ix.into.get(to.id)?.length) return false;
      return true;
    },
    [ix],
  );

  const handleConnect = useCallback(
    (c: Connection) => {
      const port = c.sourceHandle?.startsWith('p') ? Number(c.sourceHandle.slice(1)) : null;
      const slot = c.targetHandle?.startsWith('i') ? Number(c.targetHandle.slice(1)) : null;
      const used = usedCoreFor(ix, ix.nodes.get(c.source), port, ix.nodes.get(c.target));
      if (used) return onFeedSplitter({ linkId: used.id, splitterId: c.target });
      onConnect({ fromNodeId: c.source, fromPort: port, toNodeId: c.target, toPort: slot });
    },
    [ix, onConnect, onFeedSplitter],
  );

  const onDrop = (e: DragEvent) => {
    const type = e.dataTransfer.getData(DND_TYPE) as FiberNodeType;
    if (!type) return;
    e.preventDefault();
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    // A splitter dropped onto a TJ box is installed in that box.
    const box =
      type === 'SPLITTER'
        ? rf.getIntersectingNodes({ x: p.x, y: p.y, width: 1, height: 1 }).find((n) => n.type === 'box')
        : undefined;
    onCreateAt(type, { x: p.x - NODE_W / 2, y: p.y - HEADER_H / 2 }, box?.id);
  };

  return (
    <ReactFlow
      className="fiber-flow"
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      colorMode={theme}
      fitView
      fitViewOptions={{ padding: 0.15, maxZoom: 1.1 }}
      minZoom={0.15}
      maxZoom={2}
      deleteKeyCode={null}
      nodesConnectable={canManage}
      nodesDraggable={canManage && !layout}
      isValidConnection={isValidConnection}
      onConnect={handleConnect}
      connectionLineStyle={{ stroke: '#FCD535', strokeWidth: 2.5 }}
      // Fingers are imprecise: snap a dragged cable to a port from further away.
      connectionRadius={touch ? 36 : 20}
      onNodeClick={(_, n) =>
        n.type === 'customer' ? onSelect({ kind: 'customer', id: n.id.slice(5) }) : onSelect({ kind: 'node', id: n.id })
      }
      onEdgeClick={(_, e) => !e.id.startsWith('drop:') && onSelect({ kind: 'link', id: e.id })}
      onPaneClick={() => onSelect(null)}
      onNodeDragStop={(_, __, dragged) =>
        onMoved(dragged.filter((n) => n.type !== 'customer' && !n.parentId).map((n) => ({ id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) })))
      }
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DND_TYPE)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={onDrop}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="var(--surface-3)" />
      <Controls showInteractive={false} position="bottom-left" />
{!compact && (
              <MiniMap
        position="bottom-right"
        pannable
        zoomable
        nodeColor={(n) => (n.type === 'olt' ? '#FCD535' : n.type === 'customer' || n.parentId ? 'var(--muted)' : 'var(--surface-3)')}
        nodeStrokeWidth={0}
        maskColor="rgb(11 14 17 / 0.55)"
      />
      )}
    </ReactFlow>
  );
}

export function Schematic(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

/** Width a node takes on the canvas, including the customer leaves hanging off its ports. */
function displayWidth(n: FiberNode, ix: NetIndex, expanded: ReadonlySet<string>, withCustomers: ReadonlySet<string>): number {
  const hasLeaves = (id: string) => withCustomers.has(id);
  if (n.type === 'TJ_BOX') {
    const leaves = expanded.has(n.id) && boxSplitters(ix, n.id).some((s) => hasLeaves(s.id));
    return leaves ? NEST_INSET + NESTED_W + LEAF_GAP + LEAF_W : BOX_W;
  }
  return NODE_W + (hasLeaves(n.id) ? LEAF_GAP + LEAF_W : 0);
}

/**
 * Tidy left-to-right tree: OLTs are roots, each hop is one column to the right, a device sits level with
 * its first branch and branches stack under each other in port order, so they never overlap.
 * Nested splitters ride inside their box; a TJ box that only feeds an OLT (uplink) sits just left of it.
 */
export function autoLayout(net: FiberNetwork, ix: NetIndex, expanded: ReadonlySet<string>, canManage: boolean): { id: string; x: number; y: number }[] {
  const GAP_X = 96;
  const GAP_Y = 32;
  const TREE_GAP = 72;
  const anchor = (id: string) => nestBox(ix, ix.nodes.get(id))?.id ?? id;
  const isOlt = (id: string) => ix.nodes.get(id)?.type === 'OLT';
  const byName = (a: FiberNode, b: FiberNode) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const top = net.nodes.filter((n) => !nestBox(ix, n));

  // Cables leaving a placed device (its own ports, then the splitters inside it), in port order.
  const outsOf = (id: string) => {
    const n = ix.nodes.get(id);
    const srcs = [id, ...(n?.type === 'TJ_BOX' ? boxSplitters(ix, id).map((s) => s.id) : [])];
    return srcs.flatMap((s) => [...(ix.out.get(s) ?? [])].sort((a, b) => (a.fromPort ?? 0) - (b.fromPort ?? 0)));
  };
  const fedFrom = (n: FiberNode) => (ix.into.get(n.id) ?? []).some((l) => anchor(l.fromNodeId) !== n.id);

  // Spanning tree, breadth first so every device hangs off its shallowest feed.
  const kids = new Map<string, string[]>();
  const depth = new Map<string, number>();
  const grow = (root: string) => {
    if (depth.has(root)) return;
    depth.set(root, 0);
    const queue = [root];
    while (queue.length) {
      const id = queue.shift()!;
      for (const l of outsOf(id)) {
        const t = anchor(l.toNodeId);
        if (t === id || isOlt(t) || depth.has(t)) continue;
        depth.set(t, depth.get(id)! + 1);
        (kids.get(id) ?? kids.set(id, []).get(id)!).push(t);
        queue.push(t);
      }
    }
  };
  const olts = top.filter((n) => n.type === 'OLT').sort(byName);
  olts.forEach((n) => grow(n.id));
  // Boxes whose only job is the uplink into an OLT.
  const feeder = new Map<string, string>();
  for (const n of top.filter((n) => n.type !== 'OLT' && !depth.has(n.id) && !fedFrom(n)).sort(byName)) {
    const outs = outsOf(n.id);
    const olt = outs.length && outs.every((l) => isOlt(anchor(l.toNodeId))) ? anchor(outs[0]!.toNodeId) : null;
    if (olt && !feeder.has(olt)) {
      feeder.set(olt, n.id);
      depth.set(n.id, -1);
    } else grow(n.id);
  }
  // Anything left is part of a loop or fed only by itself.
  const rest = top.filter((n) => !depth.has(n.id)).sort(byName);
  rest.forEach((n) => grow(n.id));
  const roots = [...olts, ...top.filter((n) => n.type !== 'OLT' && depth.get(n.id) === 0 && !olts.includes(n)).sort(byName)];

  // Columns as wide as their widest device.
  const withCustomers = new Set(net.customers.filter((c) => c.splitterPort != null).map((c) => c.fiberNodeId));
  const colW = new Map<number, number>();
  for (const n of top) {
    const d = depth.get(n.id)!;
    colW.set(d, Math.max(colW.get(d) ?? 0, displayWidth(n, ix, expanded, withCustomers)));
  }
  const cols = [...colW.keys()].sort((a, b) => a - b);
  const colX = new Map<number, number>();
  cols.reduce((x, d) => (colX.set(d, x), x + colW.get(d)! + GAP_X), 0);

  const height = (id: string) => displayHeight(ix.nodes.get(id)!, ix, expanded, canManage);
  const y = new Map<string, number>();
  const place = (id: string, at: number): number => {
    y.set(id, at);
    let bottom = at + height(id);
    let next = at;
    for (const k of kids.get(id) ?? []) {
      const b = place(k, next);
      bottom = Math.max(bottom, b);
      next = b + GAP_Y;
    }
    return bottom;
  };
  let cursor = 0;
  for (const r of roots) {
    let bottom = place(r.id, cursor);
    const f = feeder.get(r.id);
    if (f) {
      y.set(f, cursor);
      bottom = Math.max(bottom, cursor + height(f));
    }
    cursor = bottom + TREE_GAP;
  }
  // A feeder whose OLT is missing still needs a spot.
  for (const n of top) if (!y.has(n.id)) (y.set(n.id, cursor), (cursor += height(n.id) + TREE_GAP));

  return top.map((n) => ({ id: n.id, x: colX.get(depth.get(n.id)!)!, y: y.get(n.id)! }));
}
