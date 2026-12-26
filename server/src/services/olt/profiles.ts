import type { OltVendor, OnuStatus } from '@isp/shared';
import type { SnmpValue } from './snmp';
import {
  codes, mac, meters, power, powerGuess, powerHuaweiOlt, powerZte, serial, serialOrMac, statusFrom, temperature, text, time, voltage,
} from './values';

/**
 * ONU tables of each vendor. Sources: vendor MIB files shipped with LibreNMS (V-SOL EPON, C-Data, Huawei,
 * BDCOM GPON, FiberHome), Observium's MIB browser (BDCOM EPON, ZTE), and the field-tested open source driver
 * Cepat-Kilat-Teknologi/go-snmp-olt-zte-c320 (HSGQ, HiOSO, ZTE status codes).
 * DBC and DM publish no MIB: they are recognised by whichever of these tables they answer.
 */

export interface OnuReading {
  serial?: string | null;
  mac?: string | null;
  name?: string | null;
  vendor?: string | null;
  model?: string | null;
  hwVersion?: string | null;
  swVersion?: string | null;
  status?: OnuStatus;
  downReason?: string | null;
  rxPower?: number | null;
  txPower?: number | null;
  oltRxPower?: number | null;
  temperature?: number | null;
  voltage?: number | null;
  distance?: number | null;
  lastUp?: string | null;
  lastDown?: string | null;
}
export type Field = keyof OnuReading;
export interface Position { pon: number | null; onu: number | null; label: string }

export interface Column {
  /** Several = alternatives: the first one that returns rows is used. */
  oid: string | string[];
  parse: (v: SnmpValue) => unknown;
  /** Row index of this table → row index of the main table, when they differ. */
  mapIndex?: (ix: number[]) => number[];
  /** The table is indexed by PON.ONU although the main table is not. */
  byPosition?: boolean;
}

export interface Profile {
  id: string;
  label: string;
  family: string;
  tech: 'EPON' | 'GPON';
  /** Enterprise number in sysObjectID. */
  enterprise: number;
  /** How many index numbers identify an ONU (longer indexes, e.g. optical ports, are cut). */
  keyLength: number;
  columns: Partial<Record<Field, Column>>;
  /** The table is recognised by this column, and it decides which ONUs exist. */
  main: Field;
  /** Position from the row index… */
  position?: (ix: number[], name: string | null) => Position;
  /** …or from columns of the table… */
  positionColumns?: { slot?: string; pon: string; onu: string };
  /** …or from the interface name (index = ifIndex, or ifIndex.onu). */
  positionFromIfName?: boolean;
}

const E = '1.3.6.1.4.1';
const UP_DOWN: Record<number, OnuStatus> = { 1: 'ONLINE', 2: 'OFFLINE' };
const col = (oid: string | string[], parse: Column['parse'], extra: Partial<Column> = {}): Column => ({ oid, parse, ...extra });

const ponOnu = ([pon, onu]: number[]): Position => ({ pon: pon!, onu: onu!, label: `${pon}:${onu}` });
const slotPonOnu = (slot: number, pon: number, onu: number): Position => ({ pon, onu, label: `${slot}/${pon}:${onu}` });
/** NSCRTV index: device, card, PON, ONU — one byte each. */
const packed = ([i]: number[]): Position => slotPonOnu((i! >>> 16) & 255, (i! >>> 8) & 255, i! & 255);
/** Some C-Data GPON firmware uses a plain counter as index and writes the position in the name. */
const packedOrNamed = (ix: number[], name: string | null): Position => {
  const m = /^gpon\s+(\d+)\/(\d+)\/(\d+)\s+onu\s+(\d+)/i.exec(name ?? '');
  return m ? { pon: Number(m[3]), onu: Number(m[4]), label: `${m[1]}/${m[2]}/${m[3]}:${m[4]}` } : packed(ix);
};

const VS = `${E}.37950.1.1.5.12`;
const vsolEponDetails: Profile['columns'] = {
  vendor: col(`${VS}.2.1.2.1.3`, text, { byPosition: true }),
  model: col(`${VS}.2.1.2.1.4`, text, { byPosition: true }),
  hwVersion: col(`${VS}.2.1.2.1.6`, text, { byPosition: true }),
  swVersion: col(`${VS}.2.1.2.1.7`, text, { byPosition: true }),
  temperature: col(`${VS}.2.1.8.1.3`, temperature(), { byPosition: true }),
  voltage: col(`${VS}.2.1.8.1.4`, voltage(), { byPosition: true }),
  txPower: col(`${VS}.2.1.8.1.6`, power(100), { byPosition: true }),
  rxPower: col(`${VS}.2.1.8.1.7`, power(100), { byPosition: true }),
};

const HWX = `${E}.2011.6.128.1.1.2`;
const HW_DOWN = codes({
  1: 'LOS', 2: 'LOS', 3: 'Loss of frame', 4: 'Signal fail', 5: 'Loss of acknowledge', 6: 'Loss of PLOAM', 7: 'Deactivated', 8: 'Deactivated',
  9: 'Reset', 10: 'Re-registered', 11: 'Pop-up failed', 13: 'Dying gasp', 15: 'Key sync lost', 18: 'Ring detected', 30: 'Optical module off',
  31: 'Reset by command', 32: 'Reset button', 33: 'Reset by software', 34: 'Broadcast attack',
});

const ZN = `${E}.3902.1082.500`;
const ZO = `${E}.3902.1012.3`;
const ZTE_DOWN = codes({
  2: 'LOS', 3: 'LOS', 4: 'Loss of frame', 5: 'Signal fail', 6: 'Loss of acknowledge', 7: 'Loss of PLOAM', 8: 'Authentication failed',
  9: 'Power off', 10: 'Deactivated', 11: 'Deactivation failed', 12: 'Reboot', 13: 'Shutdown',
});
/** Old ZTE index space (shelf<<24 | slot<<16 | port<<8) → new one (0x1101 | slot<<8 | port). */
const zteOldToNew = ([i, onu]: number[]) => [0x11010000 + (((i! >>> 16) & 255) << 8) + ((i! >>> 8) & 255), onu!];

const BD_STATUS = statusFrom({ 0: 'ONLINE', 1: 'ONLINE', 2: 'OFFLINE', 3: 'ONLINE', 4: 'OFFLINE', 5: 'UNKNOWN' });
const FH = `${E}.5875.800.3`;
const HI = `${E}.25355.3.2.6`;
const CG = `${E}.34592.1.5.1.1.2.18`;
const CF = `${E}.34592.1.3.4.1.1`;
const NE = `${E}.17409.2.3.4`;
const NG = `${E}.17409.2.8.4`;
const HE = `${E}.50224.3.3`;
const HG = `${E}.50224.3.12`;

export const PROFILES: Profile[] = [
  {
    id: 'vsol-epon', label: 'V-SOL EPON', family: 'vsol', tech: 'EPON', enterprise: 37950, keyLength: 2, main: 'status', position: ponOnu,
    columns: {
      ...vsolEponDetails,
      status: col(`${VS}.1.25.1.4`, statusFrom({ 0: 'OFFLINE', 1: 'ONLINE' })),
      mac: col(`${VS}.1.25.1.5`, mac),
      name: col(`${VS}.1.25.1.9`, text),
      downReason: col(`${VS}.1.25.1.15`, codes({ 0: 'Wire down', 1: 'Power off' })),
      distance: col(`${VS}.1.25.1.17`, meters),
      lastUp: col(`${VS}.1.25.1.18`, time),
      lastDown: col(`${VS}.1.25.1.19`, time),
    },
  },
  {
    // Older firmware: one running index, PON and ONU number are columns.
    id: 'vsol-epon-old', label: 'V-SOL EPON', family: 'vsol', tech: 'EPON', enterprise: 37950, keyLength: 1, main: 'status',
    positionColumns: { pon: `${VS}.1.12.1.2`, onu: `${VS}.1.12.1.3` },
    columns: {
      ...vsolEponDetails,
      status: col(`${VS}.1.12.1.5`, statusFrom({ 0: 'OFFLINE', 1: 'ONLINE' })),
      mac: col(`${VS}.1.12.1.6`, mac),
      name: col(`${VS}.1.12.1.10`, text),
    },
  },
  {
    // Only these two columns are documented; an ONU with a reading is online, otherwise its state is unknown.
    id: 'vsol-gpon', label: 'V-SOL GPON', family: 'vsol', tech: 'GPON', enterprise: 37950, keyLength: 2, main: 'serial', position: ponOnu,
    columns: {
      serial: col(`${E}.37950.1.1.6.1.1.2.1.5`, serial),
      rxPower: col(`${E}.37950.1.1.6.1.1.3.1.7`, power(100)),
    },
  },
  {
    id: 'nscrtv-epon', label: 'C-Data EPON', family: 'cdata', tech: 'EPON', enterprise: 17409, keyLength: 1, main: 'status', position: packed,
    columns: {
      status: col(`${NE}.1.1.8`, statusFrom(UP_DOWN)),
      name: col(`${NE}.1.1.2`, text),
      mac: col(`${NE}.1.1.7`, mac),
      swVersion: col(`${NE}.1.1.13`, text),
      distance: col(`${NE}.1.1.15`, meters),
      vendor: col(`${NE}.1.1.25`, text),
      model: col(`${NE}.1.1.26`, text),
      hwVersion: col(`${NE}.1.1.27`, text),
      rxPower: col(`${NE}.2.1.4`, power(100)),
      txPower: col(`${NE}.2.1.5`, power(100)),
      voltage: col(`${NE}.2.1.7`, voltage(100_000)),
      temperature: col(`${NE}.2.1.8`, temperature(100)),
    },
  },
  {
    id: 'nscrtv-gpon', label: 'C-Data GPON', family: 'cdata', tech: 'GPON', enterprise: 17409, keyLength: 1, main: 'status', position: packedOrNamed,
    columns: {
      status: col(`${NG}.1.1.7`, statusFrom(UP_DOWN)),
      name: col(`${NG}.1.1.2`, text),
      serial: col(`${NG}.1.1.3`, serial),
      vendor: col(`${NG}.1.1.5`, text),
      model: col(`${NG}.1.1.6`, text),
      distance: col(`${NG}.1.1.9`, meters),
      hwVersion: col(`${NG}.1.1.14`, text),
      swVersion: col(`${NG}.2.1.2`, text),
      rxPower: col(`${NG}.4.1.4`, power(100)),
      txPower: col(`${NG}.4.1.5`, power(100)),
      voltage: col(`${NG}.4.1.7`, voltage(100_000)),
      temperature: col(`${NG}.4.1.8`, temperature(100)),
    },
  },
  {
    id: 'cdata-fd-epon', label: 'C-Data FD EPON', family: 'cdata-fd', tech: 'EPON', enterprise: 34592, keyLength: 3, main: 'status',
    position: ([slot, pon, onu]) => slotPonOnu(slot!, pon!, onu!),
    columns: {
      status: col(`${CF}.11`, statusFrom({ 1: 'OFFLINE', 2: 'OFFLINE', 3: 'ONLINE', 4: 'ONLINE', 5: 'ONLINE' })),
      name: col(`${CF}.4`, text),
      hwVersion: col(`${CF}.5`, text),
      swVersion: col(`${CF}.6`, text),
      mac: col(`${CF}.7`, mac),
      rxPower: col(`${CF}.36`, powerGuess),
    },
  },
  {
    id: 'cdata-fd-gpon', label: 'C-Data FD GPON', family: 'cdata-fd', tech: 'GPON', enterprise: 34592, keyLength: 4, main: 'status',
    position: ([, card, pon, onu]) => slotPonOnu(card!, pon!, onu!),
    columns: {
      status: col(`${CG}.2.1.1`, statusFrom(UP_DOWN)),
      serial: col(`${CG}.1.1.4`, serial),
      distance: col(`${CG}.2.1.4`, meters),
      name: col(`${CG}.2.1.5`, text),
      lastUp: col(`${CG}.2.1.6`, time),
      lastDown: col(`${CG}.2.1.7`, time),
      voltage: col(`${CG}.6.1.1`, voltage()),
      txPower: col(`${CG}.6.1.2`, power(100)),
      rxPower: col(`${CG}.6.1.4`, power(100)),
      temperature: col(`${CG}.6.1.6`, temperature()),
      swVersion: col(`${CG}.7.1.1`, text),
    },
  },
  {
    id: 'hsgq-epon', label: 'HSGQ EPON', family: 'hsgq', tech: 'EPON', enterprise: 50224, keyLength: 1, main: 'status', position: packed,
    columns: {
      status: col(`${HE}.2.1.9`, statusFrom(UP_DOWN)),
      name: col(`${HE}.2.1.2`, text),
      mac: col(`${HE}.2.1.7`, mac),
      distance: col(`${HE}.2.1.15`, meters),
      vendor: col(`${HE}.2.1.25`, text),
      model: col(`${HE}.2.1.26`, text),
      rxPower: col(`${HE}.3.1.4`, power(100)),
      txPower: col(`${HE}.3.1.5`, power(100)),
    },
  },
  {
    id: 'hsgq-gpon', label: 'HSGQ GPON', family: 'hsgq', tech: 'GPON', enterprise: 50224, keyLength: 1, main: 'status', position: packed,
    columns: {
      status: col(`${HG}.2.1.3`, statusFrom(UP_DOWN)),
      name: col(`${HG}.2.1.2`, text),
      vendor: col(`${HG}.2.1.8`, text),
      model: col(`${HG}.2.1.9`, text),
      serial: col(`${HG}.2.1.15`, serial),
      distance: col(`${HG}.2.1.19`, meters),
      lastUp: col(`${HG}.2.1.20`, time),
      rxPower: col(`${HG}.3.1.4`, power(100)),
      txPower: col(`${HG}.3.1.5`, power(100)),
    },
  },
  {
    id: 'bdcom-epon', label: 'BDCOM EPON', family: 'bdcom', tech: 'EPON', enterprise: 3320, keyLength: 1, main: 'status', positionFromIfName: true,
    columns: {
      status: col(`${E}.3320.101.10.1.1.26`, BD_STATUS),
      vendor: col(`${E}.3320.101.10.1.1.1`, text),
      model: col(`${E}.3320.101.10.1.1.2`, text),
      mac: col(`${E}.3320.101.10.1.1.3`, mac),
      hwVersion: col(`${E}.3320.101.10.1.1.4`, text),
      swVersion: col(`${E}.3320.101.10.1.1.5`, text),
      distance: col(`${E}.3320.101.10.1.1.27`, meters),
      temperature: col(`${E}.3320.101.10.5.1.2`, temperature(256)),
      voltage: col(`${E}.3320.101.10.5.1.3`, voltage(10_000)),
      rxPower: col(`${E}.3320.101.10.5.1.5`, power(10)),
      txPower: col(`${E}.3320.101.10.5.1.6`, power(10)),
    },
  },
  {
    id: 'bdcom-gpon', label: 'BDCOM GPON', family: 'bdcom', tech: 'GPON', enterprise: 3320, keyLength: 1, main: 'status', positionFromIfName: true,
    columns: {
      status: col(`${E}.3320.10.3.3.1.4`, BD_STATUS),
      serial: col([`${E}.3320.10.3.3.1.2`, `${E}.3320.10.3.1.1.4`], serial),
      vendor: col(`${E}.3320.10.3.1.1.2`, text),
      model: col(`${E}.3320.10.3.1.1.9`, text),
      hwVersion: col(`${E}.3320.10.3.1.1.3`, text),
      swVersion: col(`${E}.3320.10.3.1.1.20`, text),
      distance: col(`${E}.3320.10.3.1.1.33`, meters),
      rxPower: col(`${E}.3320.10.3.4.1.2`, power(10)),
      txPower: col(`${E}.3320.10.3.4.1.3`, power(10)),
    },
  },
  {
    id: 'huawei-gpon', label: 'Huawei GPON', family: 'huawei', tech: 'GPON', enterprise: 2011, keyLength: 2, main: 'status', positionFromIfName: true,
    columns: {
      status: col(`${HWX}.46.1.15`, statusFrom(UP_DOWN)),
      serial: col(`${HWX}.43.1.3`, serial),
      name: col(`${HWX}.43.1.9`, text),
      vendor: col(`${HWX}.45.1.2`, text),
      model: col(`${HWX}.45.1.4`, text),
      hwVersion: col(`${HWX}.45.1.1`, text),
      swVersion: col(`${HWX}.45.1.5`, text),
      distance: col(`${HWX}.46.1.20`, meters),
      lastUp: col(`${HWX}.46.1.22`, time),
      lastDown: col(`${HWX}.46.1.23`, time),
      downReason: col(`${HWX}.46.1.24`, HW_DOWN),
      temperature: col(`${HWX}.51.1.1`, temperature()),
      txPower: col(`${HWX}.51.1.3`, power(100)),
      rxPower: col(`${HWX}.51.1.4`, power(100)),
      voltage: col(`${HWX}.51.1.5`, voltage(1000)),
      oltRxPower: col(`${HWX}.51.1.6`, powerHuaweiOlt),
    },
  },
  {
    id: 'huawei-epon', label: 'Huawei EPON', family: 'huawei', tech: 'EPON', enterprise: 2011, keyLength: 2, main: 'status', positionFromIfName: true,
    columns: {
      status: col(`${HWX}.57.1.15`, statusFrom(UP_DOWN)),
      mac: col(`${HWX}.53.1.3`, mac),
      name: col(`${HWX}.53.1.9`, text),
      vendor: col(`${HWX}.55.1.1`, text),
      model: col(`${HWX}.55.1.2`, text),
      hwVersion: col(`${HWX}.55.1.4`, text),
      swVersion: col(`${HWX}.55.1.5`, text),
      distance: col(`${HWX}.57.1.19`, meters),
      lastUp: col(`${HWX}.57.1.23`, time),
      lastDown: col(`${HWX}.57.1.24`, time),
      oltRxPower: col(`${HWX}.104.1.1`, powerHuaweiOlt),
      temperature: col(`${HWX}.104.1.2`, temperature()),
      txPower: col(`${HWX}.104.1.4`, power(100)),
      rxPower: col(`${HWX}.104.1.5`, power(100)),
      voltage: col(`${HWX}.104.1.6`, voltage(1000)),
    },
  },
  {
    // C300 / C320 firmware 2.1 and C6xx.
    id: 'zte-gpon', label: 'ZTE GPON', family: 'zte', tech: 'GPON', enterprise: 3902, keyLength: 2, main: 'status',
    position: ([i, onu]) => ({ pon: i! & 255, onu: onu!, label: `1/${(i! >>> 8) & 255}/${i! & 255}:${onu}` }),
    columns: {
      status: col(`${ZN}.10.2.3.8.1.4`, statusFrom({ 1: 'OFFLINE', 2: 'LOS', 3: 'OFFLINE', 4: 'ONLINE', 5: 'POWER_OFF', 6: 'OFFLINE', 7: 'OFFLINE' })),
      name: col(`${ZN}.10.2.3.3.1.2`, text),
      serial: col([`${ZN}.10.2.3.3.1.18`, `${ZN}.20.2.1.2.1.3`], serial),
      model: col([`${ZN}.20.2.1.2.1.8`], text),
      distance: col(`${ZN}.10.2.3.10.1.2`, meters),
      lastUp: col(`${ZN}.10.2.3.8.1.5`, time),
      lastDown: col(`${ZN}.10.2.3.8.1.6`, time),
      downReason: col(`${ZN}.10.2.3.8.1.7`, ZTE_DOWN),
      rxPower: col(`${ZN}.20.2.2.2.1.10`, powerZte),
      txPower: col(`${ZO}.50.12.1.1.14`, powerZte, { mapIndex: zteOldToNew }),
    },
  },
  {
    // Older C300 / C320 firmware: status codes start at 0 here.
    id: 'zte-gpon-old', label: 'ZTE GPON', family: 'zte', tech: 'GPON', enterprise: 3902, keyLength: 2, main: 'status',
    position: ([i, onu]) => ({ pon: (i! >>> 8) & 255, onu: onu!, label: `1/${(i! >>> 16) & 255}/${(i! >>> 8) & 255}:${onu}` }),
    columns: {
      status: col(`${ZO}.28.2.1.4`, statusFrom({ 0: 'OFFLINE', 1: 'LOS', 2: 'OFFLINE', 3: 'ONLINE', 4: 'POWER_OFF', 5: 'OFFLINE', 6: 'OFFLINE' })),
      model: col(`${ZO}.28.1.1.1`, text),
      name: col(`${ZO}.28.1.1.2`, text),
      serial: col(`${ZO}.28.1.1.5`, serial),
      distance: col(`${ZO}.11.4.1.2`, meters),
      lastUp: col(`${ZO}.28.2.1.5`, time),
      lastDown: col(`${ZO}.28.2.1.6`, time),
      rxPower: col(`${ZO}.50.12.1.1.10`, powerZte),
      txPower: col(`${ZO}.50.12.1.1.14`, powerZte),
    },
  },
  {
    // One table for EPON and GPON cards.
    id: 'fiberhome', label: 'FiberHome', family: 'fiberhome', tech: 'GPON', enterprise: 5875, keyLength: 1, main: 'status',
    positionColumns: { slot: `${FH}.10.1.1.2`, pon: `${FH}.10.1.1.3`, onu: `${FH}.10.1.1.4` },
    columns: {
      status: col(`${FH}.10.1.1.11`, statusFrom({ 0: 'OFFLINE', 1: 'ONLINE' })),
      name: col(`${FH}.10.1.1.7`, text),
      // Holds the physical address: a GPON serial or an EPON MAC.
      serial: col(`${FH}.10.1.1.10`, serialOrMac),
      swVersion: col(`${FH}.10.1.1.12`, text),
      hwVersion: col(`${FH}.10.1.1.13`, text),
      distance: col(`${FH}.9.6.1.1.1`, meters),
      rxPower: col(`${FH}.9.3.3.1.6`, power(100)),
      txPower: col(`${FH}.9.3.3.1.7`, power(100)),
      voltage: col(`${FH}.9.3.3.1.8`, voltage(100)),
      temperature: col(`${FH}.9.3.3.1.10`, temperature(100)),
    },
  },
  {
    id: 'hioso-epon', label: 'HiOSO EPON', family: 'hioso', tech: 'EPON', enterprise: 25355, keyLength: 2, main: 'mac', position: ponOnu,
    columns: {
      mac: col(`${HI}.3.2.1.11.1`, mac),
      status: col(`${HI}.3.2.1.39.1`, statusFrom({ 0: 'OFFLINE', 1: 'ONLINE', 2: 'OFFLINE' })),
      name: col(`${HI}.3.2.1.37.1`, text),
      distance: col(`${HI}.3.2.1.25.1`, meters),
      txPower: col(`${HI}.14.2.1.4.1`, power(100)),
      rxPower: col(`${HI}.14.2.1.8.1`, power(100)),
    },
  },
];

const VENDOR_FAMILIES: Partial<Record<OltVendor, string[]>> = {
  VSOL: ['vsol'],
  CDATA: ['cdata', 'cdata-fd'],
  HSGQ: ['hsgq', 'cdata'],
  BDCOM: ['bdcom'],
  HUAWEI: ['huawei'],
  ZTE: ['zte'],
  FIBERHOME: ['fiberhome'],
  HIOSO: ['hioso'],
};

/** Families to probe, most likely first: what the device says it is, the chosen brand, then everything else. */
export function familyOrder(vendor: string, sysObjectId: string | null): string[] {
  const enterprise = Number(/^1\.3\.6\.1\.4\.1\.(\d+)/.exec(sysObjectId ?? '')?.[1]);
  return [
    ...new Set([
      ...PROFILES.filter((p) => p.enterprise === enterprise).map((p) => p.family),
      ...(VENDOR_FAMILIES[vendor as OltVendor] ?? []),
      ...PROFILES.map((p) => p.family),
    ]),
  ];
}

