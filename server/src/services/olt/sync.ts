import { Prisma, type Customer, type Olt as DbOlt, type OltOnu } from '@prisma/client';
import type { CustomerOnu, Olt, OltHealth, OltHistoryPoint, Onu, OnuStatus, OltTestResult, OltVendor, SnmpVersion } from '@isp/shared';
import { OLT_HISTORY_DAYS, RX_WEAK_DBM } from '@isp/shared';
import { prisma } from '../../lib/prisma';
import { HttpError } from '../../lib/http';
import { detectProfiles, readOnus, readSystem, type OnuRow, type SystemInfo } from './read';
import { readHealth, type Counters } from './health';
import type { Field } from './profiles';
import { SnmpClient, type SnmpTarget } from './snmp';
import { canonicalId, text } from './values';

const NO_TABLES =
  'The device answers SNMP, but none of the known ONU tables. Download the SNMP report from the OLT menu so that support for this model can be added.';

/** OLTs being read right now (the API runs as a single process). */
const running = new Set<string>();
export const isSyncing = (id: string) => running.has(id);

// ---- API shapes ---------------------------------------------------------------
const EMPTY_COUNTS = { total: 0, online: 0, offline: 0, weak: 0, unlinked: 0 };

export function serializeOlt(o: DbOlt, counts: Olt['counts'] = EMPTY_COUNTS): Olt {
  const { community: _secret, updatedAt: _u, counters: _c, ...rest } = o;
  return {
    ...rest,
    vendor: o.vendor as OltVendor,
    snmpVersion: o.snmpVersion as SnmpVersion,
    health: o.health as unknown as OltHealth | null,
    syncing: isSyncing(o.id),
    lastAttemptAt: o.lastAttemptAt?.toISOString() ?? null,
    lastSyncAt: o.lastSyncAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
    counts,
  };
}

export const onuInclude = {
  customer: { select: { id: true, customerCode: true, name: true, phone: true, status: true } },
} satisfies Prisma.OltOnuInclude;

export function serializeOnu(o: Prisma.OltOnuGetPayload<{ include: typeof onuInclude }>): Onu {
  const { key: _k, customerId: _c, ...rest } = o;
  return { ...rest, status: o.status as OnuStatus, firstSeenAt: o.firstSeenAt.toISOString(), lastSeenAt: o.lastSeenAt.toISOString() };
}

export async function listOlts(where: Prisma.OltWhereInput = {}): Promise<Olt[]> {
  const olts = await prisma.olt.findMany({
    where,
    orderBy: { name: 'asc' },
    include: { onus: { select: { status: true, rxPower: true, customerId: true, present: true } } },
  });
  return olts.map(({ onus, ...o }) => {
    const present = onus.filter((x) => x.present);
    const online = present.filter((x) => x.status === 'ONLINE').length;
    const unknown = present.filter((x) => x.status === 'UNKNOWN').length;
    return serializeOlt(o, {
      total: present.length,
      online,
      offline: present.length - online - unknown,
      weak: present.filter((x) => x.rxPower != null && x.rxPower < RX_WEAK_DBM).length,
      unlinked: present.filter((x) => !x.customerId).length,
    });
  });
}

// ---- Connection test ------------------------------------------------------------
export async function testOlt(target: SnmpTarget & { vendor: string }): Promise<OltTestResult> {
  const client = new SnmpClient(target, Date.now() + 40_000);
  try {
    const sys = await readSystem(client);
    const profiles = await detectProfiles(client, target.vendor, sys.sysObjectId);
    return { ...sys, detected: profiles.map((p) => p.label) };
  } finally {
    client.close();
  }
}

// ---- SNMP report ------------------------------------------------------------------
/** Subtrees where some vendors publish logins and SNMP communities. */
const SECRET = /^1\.3\.6\.1\.4\.1\.(50224\.3\.1\.(1|5)|17409\.2\.3\.4\.1\.1\.2[34]|37950\.1\.1\.5\.10\.12\.(7|19))(\.|$)/;

/** Sample of everything the vendor tree contains (first rows of each column), to add support for unknown models. */
export async function snmpReport(olt: DbOlt): Promise<string> {
  const stopAt = Date.now() + 40_000;
  const client = new SnmpClient(olt, stopAt + 10_000);
  const lines: string[] = [];
  try {
    const sys = await readSystem(client);
    lines.push(`# OLT SNMP report ${new Date().toISOString()}`, `# brand: ${olt.vendor}`, `# sysDescr: ${sys.sysDescr}`, `# sysObjectID: ${sys.sysObjectId}`, '');
    const root = '1.3.6.1.4.1';
    let oid = root;
    let column = '';
    let inColumn = 0;
    while (Date.now() < stopAt && lines.length < 15_000) {
      const rows = await client.next(oid, 6);
      if (!rows.length) break;
      let jumped = false;
      for (const r of rows) {
        if (!r.oid.startsWith(`${root}.`)) return lines.join('\n');
        const parent = r.oid.slice(0, r.oid.lastIndexOf('.'));
        inColumn = parent === column ? inColumn + 1 : 1;
        column = parent;
        oid = r.oid;
        if (!SECRET.test(r.oid)) {
          const hex = Buffer.isBuffer(r.value) ? ` [${r.value.subarray(0, 32).toString('hex')}]` : '';
          lines.push(`${r.oid} = ${text(r.value) ?? ''}${hex}`);
        }
        if (inColumn >= 6) {
          // Enough of this column: continue behind its last possible row.
          oid = `${parent}.4294967295`;
          jumped = true;
          break;
        }
      }
      if (jumped) inColumn = 0;
    }
    lines.push('', '# stopped at the time / size limit');
    return lines.join('\n');
  } catch (e) {
    if (!lines.length) throw e;
    return [...lines, '', `# stopped: ${e instanceof Error ? e.message : e}`].join('\n');
  } finally {
    client.close();
  }
}

// ---- Sync -------------------------------------------------------------------------
/** Starts a sync in the background; false when one is already running. */
export function startSync(id: string): boolean {
  if (running.has(id)) return false;
  running.add(id);
  void runSync(id)
    .catch((e) => console.error(`OLT sync ${id} failed`, e))
    .finally(() => running.delete(id));
  return true;
}

async function runSync(id: string) {
  const olt = await prisma.olt.findUnique({ where: { id } });
  if (!olt) return;
  const client = new SnmpClient(olt);
  let sys: SystemInfo | null = null;
  try {
    sys = await readSystem(client);
    const profiles = await detectProfiles(client, olt.vendor, sys.sysObjectId);
    if (!profiles.length) throw new HttpError(502, NO_TABLES, 'OLT_UNSUPPORTED');
    const rows: OnuRow[] = [];
    const missing = new Set<Field>();
    for (const p of profiles) {
      const r = await readOnus(client, p);
      rows.push(...r.rows);
      r.missing.forEach((f) => missing.add(f));
    }
    const { health, counters } = await readHealth(client, profiles[0]!.family, sys.uptime, olt.counters as Counters | null);
    await saveOnus(olt, rows, missing);
    const now = new Date();
    // updateMany: the OLT may have been deleted meanwhile.
    const { count } = await prisma.olt.updateMany({
      where: { id },
      data: {
        ...sys,
        health: health as unknown as Prisma.InputJsonValue,
        counters: counters ?? Prisma.DbNull,
        detected: profiles.map((p) => p.label).join(' + '),
        lastAttemptAt: now,
        lastSyncAt: now,
        lastError: null,
        lastWarning: missing.size ? `The OLT did not return: ${[...missing].join(', ')}. The previous values are shown.` : null,
      },
    });
    if (count) await saveSample(id, now, health, rows.filter((r) => r.status === 'ONLINE').length);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(`OLT sync ${olt.name}`, e);
    await prisma.olt.updateMany({
      where: { id },
      data: { ...(sys ?? {}), lastAttemptAt: new Date(), lastError: e instanceof HttpError ? e.message : 'Unexpected error while saving the ONU list' },
    });
  } finally {
    client.close();
  }
}

async function saveSample(oltId: string, at: Date, { cpu, memory, temperature }: OltHealth, online: number) {
  await prisma.oltSample.create({ data: { oltId, at, cpu, memory, temperature, online } });
  await prisma.oltSample.deleteMany({ where: { oltId, at: { lt: new Date(at.getTime() - OLT_HISTORY_DAYS * 86_400_000) } } });
}

const MAX_POINTS = 200;

/** Samples of the last `hours`, averaged to at most ~200 points, with an empty point where syncs are missing. */
export async function oltHistory(oltId: string, syncIntervalMin: number, hours: number): Promise<OltHistoryPoint[]> {
  const range = hours * 3_600_000;
  const samples = await prisma.oltSample.findMany({
    where: { oltId, at: { gte: new Date(Date.now() - range) } },
    orderBy: { at: 'asc' },
    select: { at: true, cpu: true, memory: true, temperature: true, online: true },
  });
  const width = samples.length > MAX_POINTS ? range / MAX_POINTS : 0;
  const groups: (typeof samples)[] = [];
  let slot = NaN;
  for (const s of samples) {
    const n = width ? Math.floor(s.at.getTime() / width) : NaN;
    if (n === slot) groups.at(-1)!.push(s);
    else groups.push([s]);
    slot = n;
  }
  const avg = (g: typeof samples, k: 'cpu' | 'memory' | 'temperature') => {
    const v = g.map((s) => s[k]).filter((x) => x != null);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
  };
  const gap = syncIntervalMin ? Math.max(width, syncIntervalMin * 60_000) * 2.5 : Infinity;
  const out: OltHistoryPoint[] = [];
  let prev: number | null = null;
  for (const g of groups) {
    const at = g.at(-1)!.at.getTime();
    if (prev != null && g[0]!.at.getTime() - prev > gap) {
      out.push({ at: new Date((prev + at) / 2).toISOString(), cpu: null, memory: null, temperature: null, online: null });
    }
    out.push({
      at: new Date(at).toISOString(),
      cpu: avg(g, 'cpu'),
      memory: avg(g, 'memory'),
      temperature: avg(g, 'temperature'),
      online: Math.min(...g.map((s) => s.online)),
    });
    prev = at;
  }
  return out;
}

const identity = (o: { serial?: string | null; mac?: string | null }) => {
  const raw = o.serial ?? o.mac;
  return raw ? canonicalId(raw) : null;
};

const DETAILS = [
  'serial', 'mac', 'name', 'vendor', 'model', 'hwVersion', 'swVersion', 'status', 'downReason', 'rxPower', 'txPower', 'oltRxPower',
  'temperature', 'voltage', 'distance', 'lastUp', 'lastDown',
] as const satisfies readonly Field[];

async function saveOnus(olt: DbOlt, rows: OnuRow[], missing: Set<Field>) {
  const now = new Date();
  await prisma.$transaction(
    async (tx) => {
      const before = await tx.oltOnu.findMany({ where: { oltId: olt.id } });
      const byKey = new Map(before.map((o) => [o.key, o]));
      // A manual link belongs to the ONU, not to its port: it follows the serial / MAC.
      const manual = new Map(before.filter((o) => o.linkLocked && identity(o)).map((o) => [identity(o)!, o]));
      const seen = new Set(rows.map((r) => r.key));

      const fields = (r: OnuRow) => ({
        ponNo: r.position.pon,
        onuNo: r.position.onu,
        position: r.position.label,
        present: true,
        lastSeenAt: now,
        ...Object.fromEntries(DETAILS.filter((f) => !missing.has(f)).map((f) => [f, r[f] ?? null])),
      }) as Omit<Prisma.OltOnuUncheckedCreateInput, 'oltId' | 'key'>;

      const moved: { key: string; from: OltOnu }[] = [];
      const fresh: Prisma.OltOnuCreateManyInput[] = [];
      for (const r of rows) {
        const old = byKey.get(r.key);
        const id = identity(r);
        const link = id ? manual.get(id) : undefined;
        if (!old) fresh.push({ oltId: olt.id, key: r.key, ...fields(r) });
        else {
          const replaced = !missing.has('serial') && !missing.has('mac') && !!id && !!identity(old) && identity(old) !== id;
          await tx.oltOnu.update({
            where: { id: old.id },
            data: { ...fields(r), ...(replaced ? { customerId: null, linkLocked: false, firstSeenAt: now } : {}) },
          });
        }
        if (link && link.key !== r.key) moved.push({ key: r.key, from: link });
      }
      if (fresh.length) await tx.oltOnu.createMany({ data: fresh });
      // Free all old slots before filling new ones: two ONUs may have swapped ports.
      await tx.oltOnu.updateMany({ where: { id: { in: moved.map((m) => m.from.id) } }, data: { customerId: null, linkLocked: false } });
      for (const m of moved) {
        await tx.oltOnu.update({
          where: { oltId_key: { oltId: olt.id, key: m.key } },
          data: { customerId: m.from.customerId, linkLocked: true },
        });
      }

      const gone = before.filter((o) => !seen.has(o.key)).map((o) => o.id);
      await tx.oltOnu.deleteMany({ where: { id: { in: gone }, customerId: null } });
      await tx.oltOnu.updateMany({
        where: { id: { in: gone } },
        data: { present: false, status: 'UNKNOWN', rxPower: null, txPower: null, oltRxPower: null, temperature: null, voltage: null },
      });

      await autoLink(tx, olt);
      if (olt.updateCustomers) await updateCustomers(tx, { oltId: olt.id });
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
}

type Tx = Prisma.TransactionClient;
type CustomerIds = Pick<Customer, 'id' | 'onuSerial' | 'ponId' | 'onuId' | 'oltName'>;

/** Values that occur once; duplicates are ambiguous and never matched. */
function uniqueBy<T>(items: T[], key: (t: T) => string | null): Map<string, T> {
  const out = new Map<string, T | null>();
  for (const it of items) {
    const k = key(it);
    if (k) out.set(k, out.has(k) ? null : it);
  }
  return new Map([...out].filter((e): e is [string, T] => e[1] !== null));
}

/**
 * Matches ONUs to customers: by ONU serial / MAC first, then by PON + ONU ID for customers of this OLT
 * that have no serial saved. Links made by hand are left alone.
 */
async function autoLink(tx: Tx, olt: DbOlt) {
  const [onus, customers, oltCount, elsewhere] = await Promise.all([
    tx.oltOnu.findMany({ where: { oltId: olt.id } }),
    tx.customer.findMany({ select: { id: true, onuSerial: true, ponId: true, onuId: true, oltName: true } }),
    tx.olt.count(),
    tx.oltOnu.findMany({ where: { oltId: { not: olt.id }, customerId: { not: null } }, select: { id: true, customerId: true, present: true, linkLocked: true } }),
  ]);
  const taken = new Set([
    ...onus.filter((o) => o.linkLocked && o.customerId).map((o) => o.customerId!),
    ...elsewhere.filter((o) => o.linkLocked || o.present).map((o) => o.customerId!),
  ]);
  const free = customers.filter((c) => !taken.has(c.id));
  const bySerial = uniqueBy(free, (c) => (c.onuSerial ? canonicalId(c.onuSerial) : null));

  const name = olt.name.trim().toLowerCase();
  const here = (c: CustomerIds) => (c.oltName?.trim() ? c.oltName.trim().toLowerCase() === name : oltCount === 1);
  const slot = (pon: number | null, onu: number | null) => (pon == null || onu == null ? null : `${pon}:${onu}`);
  const byPosition = uniqueBy(free.filter((c) => !c.onuSerial && here(c)), (c) => slot(c.ponId, c.onuId));
  const open = onus.filter((o) => !o.linkLocked);
  // Several cards can have the same PON number: only unambiguous positions count.
  const uniqueSlots = uniqueBy(onus.filter((o) => o.present), (o) => slot(o.ponNo, o.onuNo));

  const next = new Map<string, string | null>();
  const used = new Set<string>();
  const assign = (o: OltOnu, c: CustomerIds | undefined) => {
    if (!c || used.has(c.id) || next.has(o.id)) return;
    used.add(c.id);
    next.set(o.id, c.id);
  };
  // ONUs that are on the OLT now win over old slots of the same ONU.
  for (const o of [...open].sort((a, b) => Number(b.present) - Number(a.present))) {
    for (const id of [o.serial, o.mac]) if (id) assign(o, bySerial.get(canonicalId(id)));
  }
  for (const [k, o] of uniqueSlots) if (!o.linkLocked) assign(o, byPosition.get(k));

  const changes = open.filter((o) => o.customerId !== (next.get(o.id) ?? null));
  // Free every changed link first: a customer can have only one ONU.
  await tx.oltOnu.updateMany({ where: { id: { in: changes.map((o) => o.id) } }, data: { customerId: null } });
  const stale = elsewhere.filter((o) => used.has(o.customerId!)).map((o) => o.id);
  if (stale.length) await tx.oltOnu.updateMany({ where: { id: { in: stale } }, data: { customerId: null } });
  for (const o of changes) {
    const customerId = next.get(o.id);
    if (customerId) await tx.oltOnu.update({ where: { id: o.id }, data: { customerId } });
  }
}

/** PON port as the OLT names it: "0/1/4:12" → "0/1/4". */
const ponPortOf = (o: Pick<OltOnu, 'position'>) => (o.position.includes(':') ? o.position.slice(0, o.position.lastIndexOf(':')) : null);

/**
 * Copies signal levels, PON / ONU ID and (unless the network map decides them) OLT + PON port to linked customers.
 * The serial is only filled when empty, except for links made by hand: there the ONU decides.
 */
async function updateCustomers(tx: Tx, where: Prisma.OltOnuWhereInput) {
  const onus = await tx.oltOnu.findMany({ where: { ...where, present: true, customerId: { not: null } }, include: { customer: true, olt: { select: { name: true } } } });
  const newSerial = (o: (typeof onus)[number]) => {
    const id = identity(o);
    const own = o.customer!.onuSerial ? canonicalId(o.customer!.onuSerial) : null;
    return id && id !== own && (!own || o.linkLocked) ? id : null;
  };
  const serials = new Set(
    onus.some(newSerial) ? (await tx.customer.findMany({ where: { onuSerial: { not: null } }, select: { onuSerial: true } })).map((c) => canonicalId(c.onuSerial!)) : [],
  );
  for (const o of onus) {
    const c = o.customer!;
    const data: Prisma.CustomerUpdateInput = {};
    // Ignore flicker: every customer change makes the phones download their snapshot again.
    const differs = (a: number | null, b: number | null) => b != null && (a == null || Math.abs(a - b) >= 0.1);
    if (differs(c.rxPower, o.rxPower)) data.rxPower = o.rxPower;
    if (differs(c.txPower, o.txPower)) data.txPower = o.txPower;
    if (o.ponNo != null && o.onuNo != null && (c.ponId !== o.ponNo || c.onuId !== o.onuNo)) Object.assign(data, { ponId: o.ponNo, onuId: o.onuNo });
    if (!c.fiberNodeId) {
      const ponPort = ponPortOf(o);
      if (c.oltName !== o.olt.name) data.oltName = o.olt.name;
      if (ponPort && c.ponPort !== ponPort) data.ponPort = ponPort;
    }
    const id = newSerial(o);
    if (id && !serials.has(id)) {
      data.onuSerial = o.serial ?? o.mac;
      serials.add(id);
      // The saved model belonged to another ONU.
      if (c.onuSerial) data.onuModel = o.model;
    }
    if (!c.onuModel && o.model) data.onuModel = o.model;
    if (Object.keys(data).length) await tx.customer.update({ where: { id: c.id }, data });
  }
}

/** Removes the details of `onu` from customers that no longer have it; details of another ONU are kept. */
async function clearOnuDetails(tx: Tx, onu: OltOnu & { olt: DbOlt }, customers: Customer[]) {
  const id = identity(onu);
  for (const c of customers) {
    const serial = c.onuSerial ? canonicalId(c.onuSerial) : null;
    if (serial && serial !== id) continue;
    await tx.customer.update({
      where: { id: c.id },
      data: {
        onuSerial: null, onuModel: null, ponId: null, onuId: null, rxPower: null, txPower: null,
        ...(!c.fiberNodeId && c.oltName === onu.olt.name ? { oltName: null, ponPort: null } : {}),
      },
    });
  }
}

/** Link by hand (or null = unlink and keep it unlinked). The ONU's details move with the link. */
export async function linkOnu(oltId: string, onuId: string, customerId: string | null) {
  return prisma.$transaction(async (tx) => {
    const onu = await tx.oltOnu.findFirst({ where: { id: onuId, oltId }, include: { olt: true, customer: true } });
    if (!onu) throw new HttpError(404, 'ONU not found', 'NOT_FOUND');
    if (customerId) {
      if (!(await tx.customer.findUnique({ where: { id: customerId }, select: { id: true } }))) throw new HttpError(404, 'Customer not found', 'NOT_FOUND');
      await tx.oltOnu.updateMany({ where: { customerId, id: { not: onuId } }, data: { customerId: null, linkLocked: false } });
    }
    const former = onu.customer && onu.customer.id !== customerId ? [onu.customer] : [];
    const id = identity(onu);
    if (customerId && id) {
      // Serials are unique: another customer may still have this one saved without being linked.
      const others = await tx.customer.findMany({ where: { onuSerial: { not: null }, id: { notIn: [customerId, ...former.map((c) => c.id)] } } });
      former.push(...others.filter((c) => canonicalId(c.onuSerial!) === id));
    }
    await clearOnuDetails(tx, onu, former);
    await tx.oltOnu.update({ where: { id: onuId }, data: { customerId, linkLocked: true } });
    if (customerId) await updateCustomers(tx, { id: onuId });
    return tx.oltOnu.findUniqueOrThrow({ where: { id: onuId }, include: onuInclude });
  });
}

/** The ONU linked to a customer, with its OLT. */
export async function onuOfCustomer(customerId: string): Promise<CustomerOnu | null> {
  const row = await prisma.oltOnu.findUnique({ where: { customerId }, include: { ...onuInclude, olt: { select: { id: true, name: true } } } });
  if (!row) return null;
  const { olt, ...onu } = row;
  return { ...serializeOnu(onu), olt };
}

// ---- Schedule -----------------------------------------------------------------------
const MAX_PARALLEL = 3;

/** Called every minute: starts the syncs that are due. */
export async function syncDueOlts() {
  const olts = await prisma.olt.findMany({
    where: { syncIntervalMin: { gt: 0 } },
    orderBy: { lastAttemptAt: { sort: 'asc', nulls: 'first' } },
    select: { id: true, syncIntervalMin: true, lastAttemptAt: true },
  });
  for (const o of olts) {
    if (running.size >= MAX_PARALLEL) return;
    if (!o.lastAttemptAt || Date.now() - o.lastAttemptAt.getTime() >= o.syncIntervalMin * 60_000) startSync(o.id);
  }
}
