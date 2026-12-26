import type { OnuStatus } from '@isp/shared';
import type { SnmpValue } from './snmp';

/** Raw SNMP values → clean ones. Everything a device reports as "no value" becomes null. */

const printable = (b: Buffer) => b.every((c) => (c >= 32 && c !== 127) || c === 9 || c === 10 || c === 13);
const p2 = (n: number) => String(n).padStart(2, '0');
const stripNul = (b: Buffer) => {
  let end = b.length;
  while (end > 0 && b[end - 1] === 0) end--;
  return b.subarray(0, end);
};

/** RFC 2579 DateAndTime (8 or 11 bytes) in the device's own clock. */
function dateAndTime(b: Buffer): string | null {
  if (b.length !== 8 && b.length !== 11) return null;
  const y = b.readUInt16BE(0);
  const [mo, d, h, mi, s] = [b[2]!, b[3]!, b[4]!, b[5]!, b[6]!];
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  return `${y}-${p2(mo)}-${p2(d)} ${p2(h)}:${p2(mi)}:${p2(s)}`;
}

export function text(v: SnmpValue): string | null {
  if (v == null) return null;
  let s: string;
  if (Buffer.isBuffer(v)) {
    const b = stripNul(v);
    if (!printable(b)) return dateAndTime(v);
    s = b.toString('utf8');
  } else s = String(v);
  s = s.replace(/[\u0000-\u001f\ufffd]+/g, ' ').trim();
  return s === '' || /^(n\/?a|-+|null|unknown|ont_no_description)$/i.test(s) ? null : s.slice(0, 190);
}

export const time = (v: SnmpValue): string | null => {
  const s = Buffer.isBuffer(v) ? (dateAndTime(v) ?? text(v)) : typeof v === 'string' ? text(v) : null;
  return s && /[1-9]/.test(s) && !/^(0000|1970)/.test(s) ? s : null;
};

export function mac(v: SnmpValue): string | null {
  let hex: string;
  if (Buffer.isBuffer(v) && v.length === 6) hex = v.toString('hex');
  else hex = (text(v) ?? '').replace(/^0x/i, '').replace(/[\s:.-]/g, '');
  if (!/^[0-9a-f]{12}$/i.test(hex) || /^(0{12}|f{12})$/i.test(hex)) return null;
  return hex.toUpperCase().match(/../g)!.join(':');
}

/** GPON serial as printed on the ONU: 4 letters + 8 hex digits, e.g. HWTC1A2B3C4D. */
export function serial(v: SnmpValue): string | null {
  if (Buffer.isBuffer(v) && v.length === 8 && !/^[\x20-\x7e]{8}$/.test(v.toString('latin1'))) {
    const vendor = v.subarray(0, 4);
    return printable(vendor) ? vendor.toString('latin1').toUpperCase() + v.subarray(4).toString('hex').toUpperCase() : v.every((c) => c === 0) ? null : v.toString('hex').toUpperCase();
  }
  // ZTE prefixes the authentication mode: "1,ZTEGC1234567".
  const s = text(v)?.replace(/^\d,/, '');
  return s ? canonicalId(s) : null;
}

/** Columns that hold a GPON serial or an EPON MAC. */
export const serialOrMac = (v: SnmpValue) => (Buffer.isBuffer(v) && v.length === 6 ? (mac(v)?.replaceAll(':', '') ?? null) : serial(v));

/** Same form for every way an ONU serial / MAC is written, so that they can be compared. */
export function canonicalId(raw: string): string {
  const s = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (/^[0-9A-F]{16}$/.test(s)) {
    const vendor = Buffer.from(s.slice(0, 8), 'hex').toString('latin1');
    if (/^[A-Z]{4}$/.test(vendor)) return vendor + s.slice(8);
  }
  return s;
}

/** First number of a reading; prefers the dBm part of texts like "0.01 mW (-20.97 dBm)". */
export function num(v: SnmpValue): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = text(v);
  if (!s) return null;
  const m = /(-?\d+(?:\.\d+)?)\s*dBm/i.exec(s) ?? /-?\d+(?:\.\d+)?/.exec(s);
  return m ? Number(m[1] ?? m[0]) : null;
}

const within = (n: number | null, min: number, max: number, digits = 2) =>
  n == null || !Number.isFinite(n) || n < min || n > max ? null : Number(n.toFixed(digits));

/** Optical power. Readings outside what a PON can have are the vendors' "no reading" markers (0, −1, −40, 65535…). */
const dbm = (n: number | null) => (n === 0 ? null : within(n, -39.9, 15));
export const power = (divisor: number) => (v: SnmpValue) => {
  const n = num(v);
  if (n == null || n === -1) return null;
  // Text readings are already in dBm; the divisor is for integer columns.
  return dbm(typeof v === 'number' ? n / divisor : n);
};
/** For columns whose unit the vendor does not document (receive power only). */
export const powerGuess = (v: SnmpValue) => {
  const n = num(v);
  if (n == null || n >= 0) return null;
  return dbm(n <= -400 ? n / 100 : n < -40 ? n / 10 : n);
};
/** ZTE: 0.002 dBm steps from −30, 16 bit signed. */
export const powerZte = (v: SnmpValue) => {
  const n = num(v);
  if (n == null || n <= 0 || n >= 65535) return null;
  return dbm((n > 32767 ? n - 65536 : n) * 0.002 - 30);
};
/** Huawei: OLT side receive power is (value − 10000) / 100. */
export const powerHuaweiOlt = (v: SnmpValue) => {
  const n = num(v);
  return n == null || n <= 0 ? null : dbm((n - 10000) / 100);
};
export const scaled = (divisor: number, min: number, max: number) => (v: SnmpValue) => {
  const n = num(v);
  return n == null ? null : within(n / divisor, min, max);
};
export const temperature = (divisor = 1) => (v: SnmpValue) => {
  const t = scaled(divisor, -40, 125)(v);
  return t === 0 ? null : t;
};
export const voltage = (divisor = 1) => scaled(divisor, 1, 15);
export const meters = (v: SnmpValue) => {
  const n = num(v);
  return n == null || n <= 0 || n > 100_000 ? null : Math.round(n);
};

export const statusFrom = (map: Record<number, OnuStatus>) => (v: SnmpValue): OnuStatus => {
  const s = Buffer.isBuffer(v) || typeof v === 'string' ? (text(v) ?? '').toLowerCase() : null;
  if (s != null && !/^\d+$/.test(s)) {
    if (/online|^up$|working|^registered/.test(s)) return 'ONLINE';
    if (/dying|power/.test(s)) return 'POWER_OFF';
    if (/\blos\b/.test(s)) return 'LOS';
    return /offline|down|deregister|lost/.test(s) ? 'OFFLINE' : 'UNKNOWN';
  }
  return map[Number(s ?? v)] ?? 'UNKNOWN';
};
export const codes = (map: Record<number, string>) => (v: SnmpValue) => {
  const n = typeof v === 'number' ? v : /^\d+$/.test(text(v) ?? '') ? Number(text(v)) : null;
  return n == null ? text(v) : (map[n] ?? null);
};
