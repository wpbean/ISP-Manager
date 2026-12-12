import type { Prisma, PrismaClient } from '@prisma/client';
import type { DuesLine, DuesTransfer } from '@isp/shared';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Partner dues — how partners even out what they paid and received for the business.
 *
 * For the unsettled entries (dated ≤ asOf):
 *   received_p = income partner p took in, paid_p = expenses partner p paid out of pocket,
 *   held_p     = received_p − paid_p (business money sitting with p; negative = p is out of pocket),
 *   net        = total in − total out (profit, or loss when negative),
 *   fairShare_p = share_p × net  (what p should end up with),
 *   balance_p  = held_p − fairShare_p  (> 0: p pays the others; < 0: p gets paid back).
 * Balances sum to zero; `transfers` is the smallest set of payments that brings every balance to 0.
 *
 * Example (equal shares, expenses only): P1 paid ৳3000 → net −3000, fair share −1000 each,
 * P1 balance −2000, P2/P3 +1000 → P2 and P3 each give P1 ৳1000.
 *
 * Shares are weights: each active partner's `sharePercent` / sum of them; all zero → equal split.
 * All maths is done in paisa (integers) so the lines add up exactly.
 */
export interface DuesResult {
  entryCount: number;
  periodFrom: Date | null;
  periodTo: Date | null;
  totalIn: number;
  totalOut: number;
  net: number;
  lines: DuesLine[];
  transfers: DuesTransfer[];
}

const toPaisa = (d: Prisma.Decimal | number | null | undefined) => Math.round(Number(d ?? 0) * 100);
const fromPaisa = (n: number) => n / 100;

export function unsettledWhere(asOf: Date): Prisma.LedgerEntryWhereInput {
  return { settlementId: null, occurredAt: { lte: asOf } };
}

export async function computeDues(db: Db, asOf: Date): Promise<DuesResult> {
  const where = unsettledWhere(asOf);
  const [groups, range, partners] = await Promise.all([
    db.ledgerEntry.groupBy({ by: ['partnerId', 'direction'], where, _sum: { amount: true }, _count: { _all: true } }),
    db.ledgerEntry.aggregate({ where, _min: { occurredAt: true }, _max: { occurredAt: true }, _count: { _all: true } }),
    db.partner.findMany({ orderBy: { name: 'asc' } }),
  ]);

  const received = new Map<string, number>();
  const paid = new Map<string, number>();
  for (const g of groups) {
    const m = g.direction === 'IN' ? received : paid;
    m.set(g.partnerId, (m.get(g.partnerId) ?? 0) + toPaisa(g._sum.amount));
  }

  // Active partners share the result; an inactive partner only appears if they still have open entries.
  const participants = partners.filter((p) => p.isActive || received.has(p.id) || paid.has(p.id));
  const sharers = participants.filter((p) => p.isActive);
  const pool = sharers.length ? sharers : participants;
  const weights = new Map(pool.map((p) => [p.id, Number(p.sharePercent)]));
  let weightSum = [...weights.values()].reduce((a, b) => a + b, 0);
  if (weightSum <= 0) {
    for (const id of weights.keys()) weights.set(id, 1);
    weightSum = weights.size;
  }

  const totalIn = [...received.values()].reduce((a, b) => a + b, 0);
  const totalOut = [...paid.values()].reduce((a, b) => a + b, 0);
  const net = totalIn - totalOut;

  // Split `net` by weight with the largest-remainder method so the shares add up to the paisa.
  const fair = new Map<string, number>();
  if (pool.length) {
    const raw = pool.map((p) => ({ id: p.id, exact: (net * weights.get(p.id)!) / weightSum }));
    const floored = raw.map((r) => ({ ...r, v: Math.floor(r.exact), rem: r.exact - Math.floor(r.exact) }));
    let left = net - floored.reduce((a, r) => a + r.v, 0);
    for (const r of [...floored].sort((a, b) => b.rem - a.rem)) {
      if (left <= 0) break;
      r.v += 1;
      left -= 1;
    }
    for (const r of floored) fair.set(r.id, r.v);
  }

  const lines: DuesLine[] = participants.map((p) => {
    const rec = received.get(p.id) ?? 0;
    const pd = paid.get(p.id) ?? 0;
    const held = rec - pd;
    const fs = fair.get(p.id) ?? 0;
    return {
      partnerId: p.id,
      name: p.name,
      sharePercent: weights.has(p.id) ? Math.round((weights.get(p.id)! / weightSum) * 10000) / 100 : 0,
      received: rec,
      paid: pd,
      held,
      fairShare: fs,
      balance: held - fs,
    };
  });

  // Greedy matching: biggest payer → biggest receiver until everyone is at zero.
  const debtors = lines.filter((l) => l.balance > 0).map((l) => ({ l, left: l.balance })).sort((a, b) => b.left - a.left);
  const creditors = lines.filter((l) => l.balance < 0).map((l) => ({ l, left: -l.balance })).sort((a, b) => b.left - a.left);
  const transfers: DuesTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i]!;
    const c = creditors[j]!;
    const amt = Math.min(d.left, c.left);
    if (amt > 0) {
      transfers.push({ fromPartnerId: d.l.partnerId, fromName: d.l.name, toPartnerId: c.l.partnerId, toName: c.l.name, amount: fromPaisa(amt) });
    }
    d.left -= amt;
    c.left -= amt;
    if (d.left === 0) i++;
    if (c.left === 0) j++;
  }

  return {
    entryCount: range._count._all,
    periodFrom: range._min.occurredAt,
    periodTo: range._max.occurredAt,
    totalIn: fromPaisa(totalIn),
    totalOut: fromPaisa(totalOut),
    net: fromPaisa(net),
    lines: lines.map((l) => ({
      ...l,
      received: fromPaisa(l.received),
      paid: fromPaisa(l.paid),
      held: fromPaisa(l.held),
      fairShare: fromPaisa(l.fairShare),
      balance: fromPaisa(l.balance),
    })),
    transfers,
  };
}
