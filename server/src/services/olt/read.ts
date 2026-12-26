import { PROFILES, familyOrder, type Column, type Field, type OnuReading, type Position, type Profile } from './profiles';
import type { SnmpClient, SnmpValue } from './snmp';
import { num, text } from './values';

export interface OnuRow extends OnuReading {
  key: string;
  position: Position;
}
export interface SystemInfo { sysName: string | null; sysDescr: string | null; sysObjectId: string | null; uptime: number | null }

const SYS = '1.3.6.1.2.1.1';
const IF_NAME = '1.3.6.1.2.1.31.1.1.1.1';
const IF_DESCR = '1.3.6.1.2.1.2.2.1.2';

export async function readSystem(client: SnmpClient): Promise<SystemInfo> {
  const v = await client.get([`${SYS}.1.0`, `${SYS}.2.0`, `${SYS}.3.0`, `${SYS}.5.0`]);
  const ticks = v.get(`${SYS}.3.0`);
  return {
    sysDescr: text(v.get(`${SYS}.1.0`)),
    sysObjectId: text(v.get(`${SYS}.2.0`)),
    uptime: typeof ticks === 'number' ? Math.floor(ticks / 100) : null,
    sysName: text(v.get(`${SYS}.5.0`)),
  };
}

const first = (c: Column) => (Array.isArray(c.oid) ? c.oid[0]! : c.oid);

/** Which ONU tables the device answers: one layout for EPON and one for GPON, of a single vendor family. */
export async function detectProfiles(client: SnmpClient, vendor: string, sysObjectId: string | null): Promise<Profile[]> {
  for (const family of familyOrder(vendor, sysObjectId)) {
    const found: Profile[] = [];
    for (const p of PROFILES.filter((x) => x.family === family)) {
      if (found.some((f) => f.tech === p.tech)) continue;
      if (await client.hasColumn(first(p.columns[p.main]!))) found.push(p);
    }
    if (found.length) return found;
  }
  return [];
}

async function readColumn(client: SnmpClient, column: Column) {
  for (const oid of [column.oid].flat()) {
    const rows = await client.column(oid);
    if (rows.size) return rows;
  }
  return new Map<string, SnmpValue>();
}

const cut = (index: string, length: number) => index.split('.').slice(0, length).join('.');

/** "GPON 0/1/3", "EPON0/1:12" → position. */
function fromIfName(name: string | null, ix: number[]): Position {
  const m = /(\d+(?:\/\d+)+)(?::(\d+))?/.exec(name ?? '');
  const onu = ix.length > 1 ? ix[1]! : m?.[2] != null ? Number(m[2]) : null;
  if (!m) return { pon: null, onu, label: name ?? `#${ix.join('.')}` };
  return { pon: Number(m[1]!.split('/').pop()), onu, label: onu == null ? m[1]! : `${m[1]}:${onu}` };
}

/** Reads every ONU of one table layout. The main column must succeed; `missing` lists details that failed. */
export async function readOnus(client: SnmpClient, p: Profile): Promise<{ rows: OnuRow[]; missing: Field[] }> {
  const main = await readColumn(client, p.columns[p.main]!);
  const rows = new Map<string, OnuRow>();
  for (const [index, raw] of main) {
    const key = cut(index, p.keyLength);
    if (rows.has(key)) continue;
    const value = p.columns[p.main]!.parse(raw);
    // An empty slot, for tables that are recognised by the ONU's identity.
    if (value == null) continue;
    rows.set(key, { key: `${p.id}:${key}`, position: { pon: null, onu: null, label: key }, [p.main]: value });
  }

  // Position first: some detail tables are looked up by it.
  if (p.columns.name && p.main !== 'name') {
    const names = await readColumn(client, p.columns.name);
    for (const [index, raw] of names) {
      const row = rows.get(cut(index, p.keyLength));
      if (row) row.name = text(raw);
    }
  }
  const indexOf = (key: string) => key.split('.').map(Number);
  if (p.positionColumns) {
    const { slot, pon, onu } = p.positionColumns;
    const slots = slot ? await client.column(slot) : null;
    const pons = await client.column(pon);
    const onus = await client.column(onu);
    for (const [key, row] of rows) {
      const [a, b, c] = [num(slots?.get(key)), num(pons.get(key)), num(onus.get(key))];
      row.position = { pon: b, onu: c, label: b == null || c == null ? `#${key}` : `${a == null ? '' : `${a}/`}${b}:${c}` };
    }
  } else if (p.positionFromIfName) {
    let names = await client.column(IF_NAME);
    if (!names.size) names = await client.column(IF_DESCR);
    for (const [key, row] of rows) row.position = fromIfName(text(names.get(key.split('.')[0]!)), indexOf(key));
  } else {
    for (const [key, row] of rows) row.position = p.position!(indexOf(key), row.name ?? null);
  }

  const byPosition = new Map([...rows.values()].map((r) => [`${r.position.pon}.${r.position.onu}`, r]));
  const missing: Field[] = [];
  for (const [field, column] of Object.entries(p.columns) as [Field, Column][]) {
    if (field === p.main || field === 'name') continue;
    let values: Map<string, SnmpValue>;
    try {
      values = await readColumn(client, column);
    } catch {
      missing.push(field);
      // A device that stopped answering altogether fails here again and ends the sync.
      await readSystem(client);
      continue;
    }
    const seen = new Set<OnuRow>();
    for (const [index, raw] of values) {
      const key = column.mapIndex ? column.mapIndex(indexOf(index)).join('.') : cut(index, column.byPosition ? 2 : p.keyLength);
      const row = column.byPosition ? byPosition.get(key) : rows.get(key);
      if (!row || seen.has(row)) continue;
      seen.add(row);
      Object.assign(row, { [field]: column.parse(raw) });
    }
  }

  for (const row of rows.values()) finish(row, !!p.columns.status);
  return { rows: [...rows.values()], missing };
}

function finish(row: OnuRow, hasStatus: boolean) {
  if (!hasStatus) row.status = row.rxPower != null ? 'ONLINE' : 'UNKNOWN';
  row.status ??= 'UNKNOWN';
  if (row.status === 'ONLINE') row.downReason = null;
  else {
    if (row.status === 'OFFLINE' && row.downReason) {
      if (/dying|power off/i.test(row.downReason)) row.status = 'POWER_OFF';
      else if (/^LOS$|wire down/i.test(row.downReason)) row.status = 'LOS';
    }
    // Some OLTs keep showing the last reading of an ONU that is gone.
    row.rxPower = row.txPower = row.oltRxPower = row.temperature = row.voltage = null;
  }
}
