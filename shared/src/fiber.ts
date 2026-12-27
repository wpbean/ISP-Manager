import { DEFAULT_BOX_PORTS, cableKey, FIBER_HEX, ponLabel, splitterOutputs } from './constants';
import type { FiberCustomer, FiberLink, FiberNetwork, FiberNode } from './types';

/** Pure helpers over the fiber network graph, used by the web app and the Android app. */

export type LatLng = [number, number];

export const fiberHex = (color: string | null | undefined) =>
  color ? (FIBER_HEX as Record<string, string>)[color] ?? null : null;

/** Great-circle distance in meters. */
export function distanceM(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const polylineM = (pts: LatLng[]) => pts.slice(1).reduce((sum, p, i) => sum + distanceM(pts[i]!, p), 0);

export const fmtLength = (m: number | null | undefined) =>
  m == null ? '—' : m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;

/** Number of output ports a node exposes on the schematic. */
export function outputPorts(n: FiberNode): number {
  if (n.type === 'OLT') return n.ponPorts ?? 0;
  if (n.type === 'SPLITTER') return splitterOutputs(n.splitterRatio) ?? 0;
  return n.cablePorts ?? DEFAULT_BOX_PORTS;
}

export function portName(n: FiberNode, port: number | null): string {
  if (port == null) return '';
  if (n.type === 'OLT') return `PON ${ponLabel(n.ponPrefix, port)}`;
  return n.type === 'TJ_BOX' ? `Out ${port}` : `P${port}`;
}

/** Cable sheath meter marks, e.g. "1200→1400 m" (null when neither is set). */
export function fmtMarks(l: Pick<FiberLink, 'startMark' | 'endMark'>): string | null {
  if (l.startMark == null && l.endMark == null) return null;
  return `${l.startMark ?? '?'}→${l.endMark ?? '?'} m`;
}

/** Indexed view of the network used by every builder view. */
export interface NetIndex {
  nodes: Map<string, FiberNode>;
  links: Map<string, FiberLink>;
  /** Cable leaving node `id` from port `p`: key `${id}:${p ?? ''}`. */
  outByPort: Map<string, FiberLink>;
  out: Map<string, FiberLink[]>;
  into: Map<string, FiberLink[]>;
  /** Core spliced into TJ box position `p`: key `${id}:${p}`. */
  inBySlot: Map<string, FiberLink>;
  /** Outgoing core joined to TJ box position `p` (its `spliceIn`): key `${id}:${p}`. */
  spliceOf: Map<string, FiberLink>;
  /** Cores of each physical cable (see `cableKey`), sorted by core number. */
  cables: Map<string, FiberLink[]>;
  /** Customer on splitter port: key `${id}:${p}`. */
  custByPort: Map<string, FiberCustomer>;
  customers: Map<string, FiberCustomer>;
  splittersInBox: Map<string, FiberNode[]>;
}

export function indexNetwork(net: FiberNetwork): NetIndex {
  const ix: NetIndex = {
    nodes: new Map(net.nodes.map((n) => [n.id, n])),
    links: new Map(net.links.map((l) => [l.id, l])),
    outByPort: new Map(),
    out: new Map(),
    into: new Map(),
    inBySlot: new Map(),
    spliceOf: new Map(),
    cables: new Map(),
    custByPort: new Map(),
    customers: new Map(net.customers.map((c) => [c.id, c])),
    splittersInBox: new Map(),
  };
  for (const l of net.links) {
    ix.outByPort.set(`${l.fromNodeId}:${l.fromPort ?? ''}`, l);
    ix.out.set(l.fromNodeId, [...(ix.out.get(l.fromNodeId) ?? []), l]);
    ix.into.set(l.toNodeId, [...(ix.into.get(l.toNodeId) ?? []), l]);
    if (l.toPort != null) ix.inBySlot.set(`${l.toNodeId}:${l.toPort}`, l);
    if (l.spliceIn != null) ix.spliceOf.set(`${l.fromNodeId}:${l.spliceIn}`, l);
    const k = cableKey(l);
    if (k) ix.cables.set(k, [...(ix.cables.get(k) ?? []), l]);
  }
  for (const cores of ix.cables.values()) cores.sort((a, b) => (a.coreNumber ?? 999) - (b.coreNumber ?? 999));
  for (const c of net.customers) if (c.splitterPort != null) ix.custByPort.set(`${c.fiberNodeId}:${c.splitterPort}`, c);
  for (const n of net.nodes)
    if (n.boxId) ix.splittersInBox.set(n.boxId, [...(ix.splittersInBox.get(n.boxId) ?? []), n]);
  return ix;
}

/** Where a node sits on the map: its own GPS, or for a splitter (which has no GPS of its own) its TJ box's GPS. */
export function nodePos(ix: NetIndex, n: FiberNode | undefined): LatLng | null {
  if (!n) return null;
  if (n.type === 'SPLITTER') {
    const box = n.boxId ? ix.nodes.get(n.boxId) : undefined;
    return box?.latitude != null && box.longitude != null ? [box.latitude, box.longitude] : null;
  }
  if (n.latitude != null && n.longitude != null) return [n.latitude, n.longitude];
  return null;
}

/** Next free default name like "OLT-01", "TJ-03", "SPL-12". */
export function nextName(nodes: FiberNode[], type: FiberNode['type']): string {
  const prefix = type === 'OLT' ? 'OLT' : type === 'TJ_BOX' ? 'TJ' : 'SPL';
  const taken = new Set(nodes.filter((n) => n.type === type).map((n) => n.name));
  for (let i = 1; ; i++) {
    const name = `${prefix}-${String(i).padStart(2, '0')}`;
    if (!taken.has(name)) return name;
  }
}

/** Every core of the physical cable `l` belongs to (just `[l]` when it has no cable ID). */
export function cableCores(ix: NetIndex, l: FiberLink): FiberLink[] {
  const k = cableKey(l);
  return (k && ix.cables.get(k)) || [l];
}

/** Lowest core number not yet used on a cable (null when the cable is full). */
export function nextFreeCore(cores: FiberLink[], coreCount: number | null | undefined): number | null {
  const used = new Set(cores.map((c) => c.coreNumber));
  for (let i = 1; i <= (coreCount ?? 1000); i++) if (!used.has(i)) return i;
  return null;
}

/** Free output ports of a node (no cable, no customer). */
export function freeOutPorts(ix: NetIndex, n: FiberNode): number[] {
  return Array.from({ length: outputPorts(n) }, (_, i) => i + 1).filter(
    (p) => !ix.outByPort.has(`${n.id}:${p}`) && !ix.custByPort.has(`${n.id}:${p}`),
  );
}

/** Free splice positions on a TJ box. */
export function freeInSlots(ix: NetIndex, n: FiberNode): number[] {
  if (n.type !== 'TJ_BOX') return [];
  return Array.from({ length: outputPorts(n) }, (_, i) => i + 1).filter((p) => !ix.inBySlot.has(`${n.id}:${p}`));
}

/** Short "where does this core come from" label, e.g. "OLT-01 · PON 0/1/2". */
export function sourceLabel(ix: NetIndex, l: FiberLink): string {
  const from = ix.nodes.get(l.fromNodeId);
  return from ? `${from.name}${l.fromPort != null ? ` · ${portName(from, l.fromPort)}` : ''}` : '—';
}

/** Short core tag, e.g. "9145 #2" (cable ID + core number). */
export const coreTag = (l: Pick<FiberLink, 'cableCode' | 'coreNumber'>) =>
  [l.cableCode, l.coreNumber != null ? `#${l.coreNumber}` : null].filter(Boolean).join(' ');

/** TJ box positions no outgoing core is spliced to yet (plus `keep`, the current choice). */
export function freeSpliceIns(ix: NetIndex, box: FiberNode, keep?: number | null): number[] {
  if (box.type !== 'TJ_BOX') return [];
  return Array.from({ length: outputPorts(box) }, (_, i) => i + 1).filter((p) => p === keep || !ix.spliceOf.has(`${box.id}:${p}`));
}

/**
 * Default splice for a new core leaving TJ box `box` on out port `port`: the same-numbered
 * position if nothing is joined to it, else the first incoming core still unspliced, else none.
 */
export function defaultSplice(ix: NetIndex, box: FiberNode, port: number | null): number | null {
  if (box.type !== 'TJ_BOX') return null;
  const free = freeSpliceIns(ix, box);
  if (port != null && free.includes(port)) return port;
  return free.find((p) => ix.inBySlot.has(`${box.id}:${p}`)) ?? null;
}

/** "In 2 · OLT-01 9145 #2 Orange" — option label for a splice position. */
export function spliceInLabel(ix: NetIndex, box: FiberNode, pos: number): string {
  const l = ix.inBySlot.get(`${box.id}:${pos}`);
  const src = l ? ix.nodes.get(l.fromNodeId) : undefined;
  return l ? `In ${pos} · ← ${src?.name ?? '?'} ${coreTag(l)}${l.coreColor ? ` ${l.coreColor}` : ''}` : `In ${pos} · no core yet`;
}

/** Insert `p` into the bend list where it lengthens the route least (A → bends → B). */
export function insertBend(a: LatLng, b: LatLng, points: LatLng[], p: LatLng): LatLng[] {
  const full = [a, ...points, b];
  let best = 0;
  let bestCost = Infinity;
  for (let i = 0; i < full.length - 1; i++) {
    const cost = distanceM(full[i]!, p) + distanceM(p, full[i + 1]!) - distanceM(full[i]!, full[i + 1]!);
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  }
  return [...points.slice(0, best), p, ...points.slice(best)];
}

/**
 * Cores from `nodeId` (a splitter or OLT) up to the OLT, nearest first. Inside a TJ box it follows the
 * splice (out core ← In `spliceIn`), like the server's resyncCustomers(). `olt` is null when the path is
 * broken — a missing cable or an unspliced core; the last step's `from` is then where it stops.
 */
export function traceUpstream(ix: NetIndex, nodeId: string): { steps: { link: FiberLink; from: FiberNode }[]; olt: FiberNode | null } {
  const steps: { link: FiberLink; from: FiberNode }[] = [];
  const start = ix.nodes.get(nodeId);
  if (start?.type === 'OLT') return { steps, olt: start };
  const seen = new Set<string>();
  let link = ix.into.get(nodeId)?.[0];
  while (link && !seen.has(link.id)) {
    seen.add(link.id);
    const from = ix.nodes.get(link.fromNodeId);
    if (!from) break;
    steps.push({ link, from });
    if (from.type === 'OLT') return { steps, olt: from };
    if (from.type === 'TJ_BOX') link = link.spliceIn != null ? ix.inBySlot.get(`${from.id}:${link.spliceIn}`) : undefined;
    else link = ix.into.get(from.id)?.[0];
  }
  return { steps, olt: null };
}

/** Direction-dependent cable fields (meter marks, map bends) of a core, seen from the other end. */
export function flipRun<T extends { startMark?: number | null; endMark?: number | null; path?: unknown }>(l: T): T {
  const out = { ...l };
  delete out.startMark;
  delete out.endMark;
  if (l.endMark !== undefined) out.startMark = l.endMark;
  if (l.startMark !== undefined) out.endMark = l.startMark;
  if (Array.isArray(l.path)) out.path = [...l.path].reverse();
  return out;
}

export interface TurnCorePlan {
  /** Cores that change direction, from the box outwards. */
  run: FiberLink[];
  /** TJ box at the far end, where light has to enter the core after the turn. */
  end: FiberNode;
  /** In position of `end` the turned core is spliced to. */
  endPos: number;
  /** In position of the starting box the turned core lands on. */
  slot: number;
  /** Out port of the starting box that becomes free (and then feeds the splitter). */
  outPort: number;
  /** New ends of every core in `run`, in the same order. */
  moves: Pick<FiberLink, 'id' | 'fromNodeId' | 'fromPort' | 'toNodeId' | 'toPort' | 'spliceIn' | 'startMark' | 'endMark' | 'path'>[];
}

/**
 * Turn around a core that is drawn leaving a TJ box but really brings light back to it: follows the core
 * through the splices of the next boxes to its loose end and reverses the whole run, reusing the positions
 * the run frees. Refused when the core is already fed from this side, or already feeds a splitter / OLT.
 */
export function planTurnCore(ix: NetIndex, link: FiberLink): TurnCorePlan | { error: string } {
  const box = ix.nodes.get(link.fromNodeId);
  if (box?.type !== 'TJ_BOX' || link.fromPort == null) return { error: 'Only a core leaving a TJ box can be turned around' };
  const fed = link.spliceIn != null ? ix.inBySlot.get(`${box.id}:${link.spliceIn}`) : undefined;
  if (fed)
    return {
      error: `Out ${link.fromPort} of ${box.name} is already fed from ${ix.nodes.get(fed.fromNodeId)?.name ?? '?'} through In ${link.spliceIn}. One core can feed only one thing — remove that splice first.`,
    };

  const run: FiberLink[] = [];
  let end = box;
  for (let cur: FiberLink | undefined = link; cur && !run.includes(cur); ) {
    const to = ix.nodes.get(cur.toNodeId);
    if (!to || to.type !== 'TJ_BOX' || cur.toPort == null)
      return { error: `This core already carries light to ${to?.name ?? 'another device'}, so it cannot also bring light back to ${box.name}.` };
    run.push(cur);
    end = to;
    cur = ix.spliceOf.get(`${to.id}:${cur.toPort}`);
  }
  const endPos = run[run.length - 1]!.toPort!;

  const positions = (n: FiberNode) => Array.from({ length: outputPorts(n) }, (_, i) => i + 1);
  const freeOut = positions(end).filter((p) => !ix.outByPort.has(`${end.id}:${p}`));
  const endOut = freeOut.includes(endPos) ? endPos : freeOut[0];
  if (endOut == null) return { error: `${end.name} has no free Out port for this core — give the box more ports first.` };
  const freeIn = positions(box).filter((p) => !ix.inBySlot.has(`${box.id}:${p}`) && !ix.spliceOf.has(`${box.id}:${p}`));
  const slot = link.spliceIn ?? (freeIn.includes(link.fromPort) ? link.fromPort : freeIn[0]);
  if (slot == null) return { error: `${box.name} has no free In position for this core — give the box more ports first.` };

  const moves = run.map((l, i) => {
    const { startMark, endMark, path } = flipRun(l);
    return {
      id: l.id,
      fromNodeId: l.toNodeId,
      fromPort: run[i + 1]?.fromPort ?? endOut,
      spliceIn: l.toPort,
      toNodeId: l.fromNodeId,
      toPort: i === 0 ? slot : run[i - 1]!.toPort,
      startMark,
      endMark,
      path,
    };
  });
  return { run, end, endPos, slot, outPort: link.fromPort, moves };
}
