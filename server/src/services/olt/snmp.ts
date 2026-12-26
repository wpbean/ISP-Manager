import snmp from 'net-snmp';
import { HttpError } from '../../lib/http';

export type SnmpValue = number | string | boolean | Buffer | null | undefined;
interface Varbind { oid: string; type?: number; value?: unknown }
export interface SnmpTarget { host: string; snmpPort: number; snmpVersion: string; community: string }

const TIMEOUT_MS = 3000;
const RETRIES = 2;
/** Safety net against agents that never end a table. */
const MAX_ROWS = 20_000;

const compareOid = (a: string, b: string) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
};

const isTimeout = (e: unknown) => e instanceof Error && e.name === 'RequestTimedOutError';
/** SNMPv1 has no "end of table" value: the agent answers NoSuchName instead. */
const isEndV1 = (e: unknown) => e instanceof Error && (e as { status?: number }).status === 2;

/** Read-only SNMP client: this app never sends a SET to an OLT. */
export class SnmpClient {
  private session: snmp.Session;
  private v1: boolean;
  private answered = false;
  private repetitions = 20;
  private closed: Error | null = null;

  constructor(private target: SnmpTarget, private deadline = Date.now() + 4 * 60_000) {
    this.v1 = target.snmpVersion === '1';
    this.session = snmp.createSession(target.host, target.community, {
      port: target.snmpPort,
      version: this.v1 ? 0 : 1,
      timeout: TIMEOUT_MS,
      retries: RETRIES,
      transport: target.host.includes(':') ? 'udp6' : 'udp4',
    });
    // Socket errors (unknown host, unreachable network) arrive here, not in the request callback.
    this.session.on('error', (e: Error) => {
      this.closed = e;
      this.session.cancelRequests(e);
    });
  }

  close() {
    try {
      this.session.close();
    } catch {
      /* already closed */
    }
  }

  private async request<T>(send: (cb: (err: Error | null, res?: T) => void) => void): Promise<T> {
    if (this.closed) throw this.explain(this.closed);
    if (Date.now() > this.deadline) throw new HttpError(504, 'The OLT is answering too slowly, the sync was stopped', 'OLT_TIMEOUT');
    const res = await new Promise<T>((resolve, reject) => send((err, r) => (err ? reject(err) : resolve(r as T))));
    this.answered = true;
    return res;
  }

  private explain(e: unknown): Error {
    if (e instanceof HttpError) return e;
    const at = `${this.target.host}:${this.target.snmpPort}`;
    if (isTimeout(e)) {
      return new HttpError(
        502,
        this.answered
          ? `${at} stopped answering during the sync`
          : `No SNMP answer from ${at}. Check that SNMP is enabled on the OLT, the community is right, and UDP port ${this.target.snmpPort} is forwarded and allowed for this server.`,
        'OLT_UNREACHABLE',
      );
    }
    return new HttpError(502, `SNMP error from ${at}: ${e instanceof Error ? e.message : String(e)}`, 'OLT_ERROR');
  }

  /** Scalars; objects the device does not have are left out. */
  async get(oids: string[]): Promise<Map<string, SnmpValue>> {
    const out = new Map<string, SnmpValue>();
    try {
      const vbs = await this.request<Varbind[]>((cb) => this.session.get(oids, cb as never));
      for (const vb of vbs) if (!snmp.isVarbindError(vb as never)) out.set(vb.oid, vb.value as SnmpValue);
    } catch (e) {
      if (!isEndV1(e)) throw this.explain(e);
      // v1 fails the whole request when one object is missing: ask one by one.
      if (oids.length > 1) for (const oid of oids) for (const [k, v] of await this.get([oid])) out.set(k, v);
    }
    return out;
  }

  /** The objects following `oid`, in order; empty at the end of the device's tree. */
  async next(oid: string, count = this.repetitions): Promise<{ oid: string; value: SnmpValue }[]> {
    try {
      let vbs: Varbind[];
      if (this.v1) {
        vbs = await this.request<Varbind[]>((cb) => this.session.getNext([oid], cb as never));
      } else {
        const res = await this.request<(Varbind | Varbind[])[]>((cb) => this.session.getBulk([oid], 0, count, cb as never));
        vbs = res.flat();
      }
      const out: { oid: string; value: SnmpValue }[] = [];
      let prev = oid;
      for (const vb of vbs) {
        // Also stops on agents that loop back to an earlier object.
        if (snmp.isVarbindError(vb as never) || compareOid(vb.oid, prev) <= 0) break;
        out.push({ oid: vb.oid, value: vb.value as SnmpValue });
        prev = vb.oid;
      }
      return out;
    } catch (e) {
      if (isEndV1(e)) return [];
      // Large answers get lost on some paths (fragmented UDP): ask for fewer rows.
      if (isTimeout(e) && this.answered && count > 4 && !this.v1) {
        this.repetitions = 4;
        return this.next(oid, 4);
      }
      throw this.explain(e);
    }
  }

  /** One table column: row index → value. */
  async column(base: string): Promise<Map<string, SnmpValue>> {
    const out = new Map<string, SnmpValue>();
    let oid = base;
    while (out.size < MAX_ROWS) {
      const rows = await this.next(oid);
      for (const r of rows) {
        if (!r.oid.startsWith(`${base}.`)) return out;
        out.set(r.oid.slice(base.length + 1), r.value);
        oid = r.oid;
      }
      if (!rows.length) return out;
    }
    return out;
  }

  async hasColumn(base: string) {
    const [first] = await this.next(base, 1);
    return !!first && first.oid.startsWith(`${base}.`);
  }
}
