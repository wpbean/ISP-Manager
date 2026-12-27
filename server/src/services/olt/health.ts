import type { OltHealth, OltInterface, OltOptic } from '@isp/shared';
import type { SnmpClient, SnmpValue } from './snmp';
import { num, power, scaled, temperature, text, voltage } from './values';

/**
 * Condition of the OLT itself: CPU, RAM, temperature, optical modules, power, fans, interfaces.
 * OIDs from the vendor MIBs shipped with LibreNMS and checked against its device recordings (V-SOL V1600D, C-Data, BDCOM,
 * FiberHome, Huawei); ZTE from the MIB only. Everything here is optional: what a model does not answer stays empty.
 */

type Parse = (v: SnmpValue) => number | null;
interface Reading { oid: string; parse: Parse }

const E = '1.3.6.1.4.1';
const VS = `${E}.37950.1.1.5.10`;
const CD = `${E}.34592.1.3.100.1.8`;
const NS = `${E}.17409.2.3.1`;
const HW = `${E}.2011.2.6.7.1.1.2.1`;
const HWO = `${E}.2011.6.128.1.1.2.23.1`;
const BD = `${E}.3320.3.6.10.1`;
const FH = `${E}.5875.800.3.9`;

const percent = (divisor = 1): Parse => scaled(divisor, 0, 100);
const milliamps = (divisor = 1): Parse => (v) => {
  const n = num(v);
  return n == null ? null : scaled(typeof v === 'number' ? divisor : 1, 0, 1000)(n);
};

interface OpticTable {
  kind: OltOptic['kind'];
  /** The row index is an ifIndex: ports are named after the interface. */
  byInterface?: boolean;
  columns: Partial<Record<'temperature' | 'voltage' | 'bias' | 'txPower' | 'rxPower', Reading>>;
}
interface HealthProfile {
  /** Columns or parents of scalars (".0" is just another row); several rows = several cards, the highest counts. */
  cpu?: Reading;
  memory?: Reading;
  /** Total and free, when the device has no percentage. */
  memoryFree?: { total: string; free: string };
  temperature?: Reading;
  firmware?: string;
  hardware?: string;
  serialNumber?: string;
  fanMode?: { oid: string; modes: Record<number, string>; from?: string };
  modules?: { kind: 'POWER' | 'FAN'; state: string; name?: string; presence?: string }[];
  optics?: OpticTable[];
}

/** V-SOL reports texts with units: "27.84 .C", "3.22 V", "7.01 mA", "6.56 dbm". */
const vsolOptic = (table: string, rx: boolean): OpticTable['columns'] => ({
  temperature: { oid: `${table}.2`, parse: temperature() },
  voltage: { oid: `${table}.3`, parse: voltage() },
  bias: { oid: `${table}.4`, parse: milliamps() },
  txPower: { oid: `${table}.5`, parse: power(1) },
  ...(rx ? { rxPower: { oid: `${table}.6`, parse: power(1) } } : {}),
});

const CDATA: HealthProfile = {
  cpu: { oid: `${CD}.1`, parse: percent() },
  memoryFree: { total: `${CD}.2`, free: `${CD}.3` },
  temperature: { oid: `${CD}.6`, parse: temperature(10) },
  firmware: `${NS}.3.1.1.9.1.0`,
  hardware: `${NS}.3.1.1.7.1.0`,
  serialNumber: `${NS}.1.13.0`,
  modules: [
    { kind: 'POWER', state: `${NS}.4.1.1.3`, name: `${NS}.4.1.1.6`, presence: `${NS}.4.1.1.7` },
    { kind: 'FAN', state: `${NS}.5.1.1.3`, name: `${NS}.5.1.1.5`, presence: `${NS}.5.1.1.6` },
  ],
};

/** By family of the ONU tables found on the device (profiles.ts). */
const HEALTH: Record<string, HealthProfile> = {
  vsol: {
    cpu: { oid: `${VS}.12.3`, parse: percent() },
    memory: { oid: `${VS}.12.4`, parse: percent() },
    temperature: { oid: `${VS}.12.5.9`, parse: temperature() },
    firmware: `${VS}.12.5.4.0`,
    hardware: `${VS}.12.5.5.0`,
    serialNumber: `${VS}.12.5.11.0`,
    fanMode: { oid: `${VS}.12.11.1.0`, modes: { 1: 'On', 2: 'Off', 3: 'Automatic' }, from: `${VS}.12.11.2.0` },
    modules: [{ kind: 'POWER', state: `${VS}.12.21.4.1.2` }],
    optics: [
      { kind: 'PON', columns: vsolOptic(`${VS}.13.1.1`, false) },
      { kind: 'UPLINK', columns: vsolOptic(`${VS}.1.1.5.1`, true) },
    ],
  },
  cdata: CDATA,
  'cdata-fd': CDATA,
  huawei: {
    cpu: { oid: `${HW}.5`, parse: percent() },
    memory: { oid: `${HW}.6`, parse: percent() },
    temperature: { oid: `${HW}.10`, parse: temperature() },
    optics: [
      {
        kind: 'PON',
        byInterface: true,
        columns: {
          temperature: { oid: `${HWO}.1`, parse: temperature() },
          voltage: { oid: `${HWO}.2`, parse: voltage(100) },
          bias: { oid: `${HWO}.3`, parse: milliamps(1000) },
          txPower: { oid: `${HWO}.4`, parse: power(100) },
        },
      },
    ],
  },
  bdcom: {
    cpu: { oid: `${BD}.11`, parse: percent() },
    memory: { oid: `${BD}.12`, parse: percent() },
    temperature: { oid: `${BD}.13`, parse: temperature() },
  },
  fiberhome: {
    cpu: { oid: `${FH}.8.1.1.5`, parse: percent(100) },
    memory: { oid: `${FH}.8.1.1.6`, parse: percent(100) },
    temperature: { oid: `${FH}.4.5`, parse: temperature() },
  },
  zte: {
    cpu: { oid: `${E}.3902.1082.10.1.2.4.1.9`, parse: percent() },
    memory: { oid: `${E}.3902.1082.10.1.2.4.1.11`, parse: percent() },
    temperature: { oid: `${E}.3902.1082.10.10.2.1.6.1.2`, parse: temperature() },
  },
};

// Standard objects, for brands without their own (HOST-RESOURCES, UCD-SNMP, ENTITY-SENSOR).
const HR_CPU = '1.3.6.1.2.1.25.3.3.1.2';
const UCD = `${E}.2021`;
const SENSOR = '1.3.6.1.2.1.99.1.1.1';

const round = (n: number) => Math.round(n * 10) / 10;
const byIndex = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** A missing or failing object never stops a sync. */
async function attempt<T>(read: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await read();
  } catch {
    return otherwise;
  }
}

async function highest(client: SnmpClient, r: Reading | undefined): Promise<number | null> {
  if (!r) return null;
  const values = [...(await client.column(r.oid)).values()].map(r.parse).filter((n) => n != null);
  return values.length ? Math.max(...values) : null;
}

const first = async (client: SnmpClient, oid: string) => num([...(await client.column(oid)).values()][0]);
const usedPercent = (total: number | null, free: number | null) =>
  total && free != null && free >= 0 && free <= total ? round(((total - free) / total) * 100) : null;

async function readMemory(client: SnmpClient, p: HealthProfile) {
  const direct = await highest(client, p.memory);
  if (direct != null || !p.memoryFree) return direct;
  return usedPercent(await first(client, p.memoryFree.total), await first(client, p.memoryFree.free));
}

async function standardCpu(client: SnmpClient) {
  const cores = [...(await client.column(HR_CPU)).values()].map(percent()).filter((n) => n != null);
  if (cores.length) return round(cores.reduce((a, b) => a + b, 0) / cores.length);
  const idle = percent()((await client.get([`${UCD}.11.11.0`])).get(`${UCD}.11.11.0`));
  return idle == null ? null : 100 - idle;
}

async function standardMemory(client: SnmpClient) {
  const [total, free, buffers, cached] = ['5', '6', '14', '15'].map((x) => `${UCD}.4.${x}.0`) as [string, string, string, string];
  const v = await client.get([total, free, buffers, cached]);
  const available = num(v.get(free));
  return available == null ? null : usedPercent(num(v.get(total)), available + (num(v.get(buffers)) ?? 0) + (num(v.get(cached)) ?? 0));
}

async function standardTemperature(client: SnmpClient) {
  const CELSIUS = 8;
  const types = await client.column(`${SENSOR}.1`);
  const rows = [...types].filter(([, t]) => t === CELSIUS).map(([i]) => i);
  if (!rows.length) return null;
  const [scales, digits, values] = [await client.column(`${SENSOR}.2`), await client.column(`${SENSOR}.3`), await client.column(`${SENSOR}.4`)];
  const all = rows.map((i) => {
    const n = num(values.get(i));
    // Scale 9 = units, 8 = milli, 10 = kilo…
    return n == null ? null : temperature()(n * 10 ** (((num(scales.get(i)) ?? 9) - 9) * 3 - (num(digits.get(i)) ?? 0)));
  }).filter((n) => n != null);
  return all.length ? Math.max(...all) : null;
}

async function readModules(client: SnmpClient, p: HealthProfile): Promise<OltHealth['modules']> {
  const out: OltHealth['modules'] = [];
  for (const m of p.modules ?? []) {
    const states = await client.column(m.state);
    if (!states.size) continue;
    const names = m.name ? await client.column(m.name) : null;
    const presence = m.presence ? await client.column(m.presence) : null;
    for (const [i, raw] of states) {
      const NOT_INSTALLED = 2;
      if (presence?.get(i) === NOT_INSTALLED) continue;
      const code: Record<string, string> = { 1: 'Up', 2: 'Down', 3: 'Testing' };
      const state = typeof raw === 'number' ? (code[raw] ?? null) : text(raw);
      if (!state) continue;
      const bad = /down|fail|fault|abnormal|absent|error|alarm|\boff|not |no /i.test(state);
      const good = /^(up|ok|on|online|normal|good|present|working|work)\b/i.test(state);
      out.push({ kind: m.kind, name: text(names?.get(i)) ?? `${m.kind === 'POWER' ? 'Power supply' : 'Fan'} ${i.split('.').pop()}`, state, ok: bad ? false : good ? true : null });
    }
  }
  return out;
}

async function readOptics(client: SnmpClient, p: HealthProfile, names: Map<string, string>): Promise<OltOptic[]> {
  const out: OltOptic[] = [];
  for (const table of p.optics ?? []) {
    const rows = new Map<string, OltOptic>();
    for (const [field, r] of Object.entries(table.columns)) {
      for (const [i, raw] of await client.column(r.oid)) {
        const value = r.parse(raw);
        if (value == null) continue;
        const row = rows.get(i) ?? {
          kind: table.kind, port: (table.byInterface && names.get(i)) || i, temperature: null, voltage: null, bias: null, txPower: null, rxPower: null,
        };
        rows.set(i, Object.assign(row, { [field]: value }));
      }
    }
    out.push(...[...rows].sort(([a], [b]) => byIndex(a, b)).map(([, row]) => row));
  }
  return out;
}

// ---- Interfaces ---------------------------------------------------------------------
const IF = '1.3.6.1.2.1.2.2.1';
const IFX = '1.3.6.1.2.1.31.1.1.1';
/** Loopback, virtual, tunnel, VLANs. */
const VIRTUAL = new Set([24, 53, 131, 135, 136]);
const MAX_INTERFACES = 48;

/** Bytes received / sent per interface at `at` (ms). */
export type Counters = { at: number; ports: Record<string, [number, number]> };

/** Counter64 arrives as a big-endian buffer. */
const counter = (v: SnmpValue) => (Buffer.isBuffer(v) ? (v.length && v.length <= 9 ? Number(BigInt(`0x${v.toString('hex')}`)) : null) : typeof v === 'number' ? v : null);

async function interfaceNames(client: SnmpClient) {
  const out = new Map<string, string>();
  for (const oid of [`${IF}.2`, `${IFX}.1`]) for (const [i, v] of await client.column(oid)) if (text(v)) out.set(i, text(v)!);
  return out;
}

async function readInterfaces(client: SnmpClient, names: Map<string, string>, uptime: number | null, before: Counters | null) {
  const types = await client.column(`${IF}.3`);
  // Many OLTs list every ONU ("EPON0/1:12") as an interface too.
  const ports = [...types]
    .filter(([i, t]) => !VIRTUAL.has(Number(t)) && !/:\d+$|onu|vlan|^lo\d*$|^null/i.test(names.get(i) ?? ''))
    .map(([i]) => i)
    .sort(byIndex)
    .slice(0, MAX_INTERFACES);
  // Only the ports are read, the rest of these tables can be thousands of rows.
  const values = new Map<string, SnmpValue>();
  for (let n = 0; n < ports.length; n += 4) {
    const oids = ports.slice(n, n + 4).flatMap((i) => [`${IF}.8.${i}`, `${IF}.5.${i}`, `${IFX}.15.${i}`, `${IFX}.6.${i}`, `${IFX}.10.${i}`]);
    for (const [k, v] of await client.get(oids)) values.set(k, v);
  }
  const at = Date.now();
  const seconds = before ? (at - before.at) / 1000 : 0;
  // Counters restart with the device.
  const comparable = seconds >= 10 && (uptime == null || uptime > seconds);
  const counters: Counters = { at, ports: {} };
  const interfaces = ports.map((i): OltInterface => {
    // 64 bit counters only: 32 bit ones wrap many times between two syncs.
    const now = [counter(values.get(`${IFX}.6.${i}`)), counter(values.get(`${IFX}.10.${i}`))] as const;
    if (now[0] != null && now[1] != null) counters.ports[i] = [now[0], now[1]];
    const rate = (k: 0 | 1) => {
      const old = before?.ports[i]?.[k];
      return comparable && old != null && now[k] != null && now[k] >= old ? Math.round((((now[k] - old) * 8) / seconds / 1e6) * 100) / 100 : null;
    };
    const speed = num(values.get(`${IFX}.15.${i}`)) || (num(values.get(`${IF}.5.${i}`)) ?? 0) / 1e6;
    return { index: Number(i), name: names.get(i) ?? `Interface ${i}`, up: values.get(`${IF}.8.${i}`) === 1, speedMbps: speed > 0 ? Math.round(speed) : null, inMbps: rate(0), outMbps: rate(1) };
  });
  return { interfaces, counters };
}

export async function readHealth(client: SnmpClient, family: string, uptime: number | null, before: Counters | null): Promise<{ health: OltHealth; counters: Counters | null }> {
  const p = HEALTH[family] ?? {};
  const fields = await attempt(() => {
    const oids = [p.firmware, p.hardware, p.serialNumber, p.fanMode?.oid, p.fanMode?.from].filter((o) => o != null);
    return oids.length ? client.get(oids) : Promise.resolve(new Map<string, SnmpValue>());
  }, new Map<string, SnmpValue>());
  const field = (oid: string | undefined) => (oid ? fields.get(oid) : null);
  const mode = p.fanMode?.modes[Number(field(p.fanMode.oid))];
  const from = temperature()(field(p.fanMode?.from));

  const cpu = await attempt(async () => (await highest(client, p.cpu)) ?? (await standardCpu(client)), null);
  const memory = await attempt(async () => (await readMemory(client, p)) ?? (await standardMemory(client)), null);
  const temp = await attempt(async () => (await highest(client, p.temperature)) ?? (await standardTemperature(client)), null);
  const modules = await attempt(() => readModules(client, p), []);
  const names = await attempt(() => interfaceNames(client), new Map<string, string>());
  const optics = await attempt(() => readOptics(client, p, names), []);
  const net = await attempt<{ interfaces: OltInterface[]; counters: Counters | null }>(() => readInterfaces(client, names, uptime, before), { interfaces: [], counters: null });
  return {
    health: {
      cpu, memory, temperature: temp,
      firmware: text(field(p.firmware)),
      hardware: text(field(p.hardware)),
      serialNumber: text(field(p.serialNumber)),
      fanMode: mode ? (mode === 'Automatic' && from != null ? `${mode}, from ${from} °C` : mode) : null,
      modules, optics,
      interfaces: net.interfaces,
    },
    counters: net.counters,
  };
}
