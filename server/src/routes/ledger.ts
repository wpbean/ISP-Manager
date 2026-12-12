import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { stringify } from 'csv-stringify/sync';
import {
  LEDGER_DIRECTION_LABELS,
  PAYMENT_METHOD_LABELS,
  ledgerCategoryCreateSchema,
  ledgerCategoryUpdateSchema,
  ledgerEntryCreateSchema,
  ledgerEntryListQuerySchema,
  ledgerEntryUpdateSchema,
  ledgerReportQuerySchema,
  partnerCreateSchema,
  partnerUpdateSchema,
  settlementCreateSchema,
  type DuesSummary,
  type LedgerReport,
} from '@isp/shared';
import { prisma } from '../lib/prisma';
import { env } from '../lib/env';
import { badRequest, notFound } from '../lib/http';
import { addDays, todayStr, zonedDayStart } from '../lib/dates';
import {
  ledgerEntryInclude,
  paginate,
  partnerInclude,
  serializeLedgerCategory,
  serializeLedgerEntry,
  serializePartner,
  serializeSettlement,
  settlementInclude,
} from '../lib/serialize';
import { requirePermission } from '../middleware/auth';
import { computeDues } from '../services/ledger';

export const ledgerRouter = Router();

const id = (v: unknown) => String(v);

/** "YYYY-MM-DD" range (business timezone) → occurredAt filter. */
function rangeWhere(from?: string | null, to?: string | null): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: zonedDayStart(from) } : {}),
    ...(to ? { lt: addDays(zonedDayStart(to), 1) } : {}),
  };
}

const settledError = (seq: number) =>
  badRequest(`This entry was cleared in settlement #${seq}. Undo that settlement first to change it.`);

// ---- Partners ------------------------------------------------------------------
ledgerRouter.get('/partners', requirePermission('ledger:read', 'ledger:write'), async (_req, res) => {
  const rows = await prisma.partner.findMany({ include: partnerInclude, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  res.json({ data: rows.map(serializePartner) });
});

async function assertUserFree(userId: string | null | undefined, partnerId?: string) {
  if (!userId) return;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw badRequest('Linked staff account not found');
  const other = await prisma.partner.findUnique({ where: { userId }, select: { id: true, name: true } });
  if (other && other.id !== partnerId) throw badRequest(`That staff account is already linked to partner ${other.name}`);
}

ledgerRouter.post('/partners', requirePermission('ledger:settle'), async (req, res) => {
  const input = partnerCreateSchema.parse(req.body);
  await assertUserFree(input.userId);
  const p = await prisma.partner.create({
    data: {
      name: input.name,
      phone: input.phone ?? null,
      sharePercent: input.sharePercent,
      isActive: input.isActive,
      userId: input.userId ?? null,
      notes: input.notes ?? null,
    },
    include: partnerInclude,
  });
  res.status(201).json({ data: serializePartner(p) });
});

ledgerRouter.patch('/partners/:id', requirePermission('ledger:settle'), async (req, res) => {
  const input = partnerUpdateSchema.parse(req.body);
  const pid = id(req.params.id);
  if (input.userId !== undefined) await assertUserFree(input.userId, pid);
  const p = await prisma.partner.update({ where: { id: pid }, data: input, include: partnerInclude });
  res.json({ data: serializePartner(p) });
});

ledgerRouter.delete('/partners/:id', requirePermission('ledger:settle'), async (req, res) => {
  const pid = id(req.params.id);
  const count = await prisma.ledgerEntry.count({ where: { partnerId: pid } });
  if (count) throw badRequest(`This partner has ${count} ledger entries. Deactivate them instead of deleting.`);
  await prisma.partner.delete({ where: { id: pid } });
  res.status(204).end();
});

// ---- Categories ------------------------------------------------------------------
ledgerRouter.get('/categories', requirePermission('ledger:read', 'ledger:write'), async (_req, res) => {
  const rows = await prisma.ledgerCategory.findMany({
    include: { _count: { select: { entries: true } } },
    orderBy: [{ direction: 'asc' }, { name: 'asc' }],
  });
  res.json({ data: rows.map(serializeLedgerCategory) });
});

ledgerRouter.post('/categories', requirePermission('ledger:settle'), async (req, res) => {
  const input = ledgerCategoryCreateSchema.parse(req.body);
  if (input.isCustomerBill && input.direction !== 'IN') throw badRequest('Only income categories can be customer bills');
  const c = await prisma.ledgerCategory.create({ data: input });
  res.status(201).json({ data: serializeLedgerCategory(c) });
});

ledgerRouter.patch('/categories/:id', requirePermission('ledger:settle'), async (req, res) => {
  const input = ledgerCategoryUpdateSchema.parse(req.body);
  const cat = await prisma.ledgerCategory.findUnique({ where: { id: id(req.params.id) } });
  if (!cat) throw notFound('Category');
  if (input.isCustomerBill && cat.direction !== 'IN') throw badRequest('Only income categories can be customer bills');
  const c = await prisma.ledgerCategory.update({
    where: { id: cat.id },
    data: input,
    include: { _count: { select: { entries: true } } },
  });
  res.json({ data: serializeLedgerCategory(c) });
});

ledgerRouter.delete('/categories/:id', requirePermission('ledger:settle'), async (req, res) => {
  const cid = id(req.params.id);
  const count = await prisma.ledgerEntry.count({ where: { categoryId: cid } });
  if (count) throw badRequest(`This category is used by ${count} entries. Deactivate it instead of deleting.`);
  await prisma.ledgerCategory.delete({ where: { id: cid } });
  res.status(204).end();
});

// ---- Entries -----------------------------------------------------------------------
function buildEntryWhere(q: Partial<ReturnType<typeof ledgerEntryListQuerySchema.parse>>): Prisma.LedgerEntryWhereInput {
  const where: Prisma.LedgerEntryWhereInput = {};
  if (q.direction) where.direction = q.direction;
  if (q.categoryId) where.categoryId = q.categoryId;
  if (q.partnerId) where.partnerId = q.partnerId;
  if (q.customerId) where.customerId = q.customerId;
  if (q.settlementId) where.settlementId = q.settlementId;
  else if (q.settled === 'settled') where.settlementId = { not: null };
  else if (q.settled === 'unsettled') where.settlementId = null;
  const range = rangeWhere(q.from, q.to);
  if (range) where.occurredAt = range;
  if (q.q) {
    where.OR = [
      { note: { contains: q.q, mode: 'insensitive' } },
      { category: { name: { contains: q.q, mode: 'insensitive' } } },
      { partner: { name: { contains: q.q, mode: 'insensitive' } } },
      { customer: { name: { contains: q.q, mode: 'insensitive' } } },
      { customer: { phone: { contains: q.q } } },
      { customer: { customerCode: { contains: q.q, mode: 'insensitive' } } },
      { payment: { receiptNo: { contains: q.q, mode: 'insensitive' } } },
    ];
  }
  return where;
}

ledgerRouter.get('/entries', requirePermission('ledger:read'), async (req, res) => {
  const q = ledgerEntryListQuerySchema.parse(req.query);
  const where = buildEntryWhere(q);
  const [total, sums, rows] = await Promise.all([
    prisma.ledgerEntry.count({ where }),
    prisma.ledgerEntry.groupBy({ by: ['direction'], where, _sum: { amount: true } }),
    prisma.ledgerEntry.findMany({
      where,
      include: ledgerEntryInclude,
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  const sum = (d: 'IN' | 'OUT') => Number(sums.find((s) => s.direction === d)?._sum.amount ?? 0);
  res.json({
    data: rows.map(serializeLedgerEntry),
    meta: { ...paginate(q.page, q.pageSize, total), totalIn: sum('IN'), totalOut: sum('OUT') },
  });
});

const fmtLocal = (d: Date) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: env.timezone, dateStyle: 'short', timeStyle: 'short' }).format(d);

ledgerRouter.get('/entries/export', requirePermission('ledger:read'), async (req, res) => {
  const q = ledgerEntryListQuerySchema.partial().parse(req.query);
  const rows = await prisma.ledgerEntry.findMany({
    where: buildEntryWhere(q),
    include: ledgerEntryInclude,
    orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
  });
  const header = ['Date & time', 'Type', 'Category', 'Amount', 'Partner', 'Method', 'Customer code', 'Customer', 'Receipt', 'Note', 'Settlement', 'Entered by'];
  const records = rows.map((e) => [
    fmtLocal(e.occurredAt),
    LEDGER_DIRECTION_LABELS[e.direction],
    e.category.name,
    (e.direction === 'OUT' ? -1 : 1) * Number(e.amount),
    e.partner.name,
    PAYMENT_METHOD_LABELS[e.method],
    e.customer?.customerCode ?? '',
    e.customer?.name ?? '',
    e.payment?.receiptNo ?? '',
    e.note ?? '',
    e.settlement ? `#${e.settlement.seq}` : '',
    e.createdBy?.name ?? '',
  ]);
  const csv = stringify([header, ...records]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ledger-${todayStr()}.csv"`);
  res.send('﻿' + csv);
});

ledgerRouter.get('/entries/:id', requirePermission('ledger:read'), async (req, res) => {
  const e = await prisma.ledgerEntry.findUnique({ where: { id: id(req.params.id) }, include: ledgerEntryInclude });
  if (!e) throw notFound('Entry');
  res.json({ data: serializeLedgerEntry(e) });
});

/** Validates category / partner / customer for an entry and returns the direction implied by the category. */
async function checkRefs(
  v: { categoryId: string; partnerId: string; customerId: string | null; direction?: 'IN' | 'OUT' },
  changed: { category: boolean; partner: boolean },
) {
  const [cat, partner, customer] = await Promise.all([
    prisma.ledgerCategory.findUnique({ where: { id: v.categoryId } }),
    prisma.partner.findUnique({ where: { id: v.partnerId }, select: { isActive: true } }),
    v.customerId ? prisma.customer.findUnique({ where: { id: v.customerId }, select: { id: true } }) : null,
  ]);
  if (!cat) throw badRequest('Category not found');
  if (changed.category && !cat.isActive) throw badRequest('That category is inactive');
  if (v.direction && v.direction !== cat.direction) {
    throw badRequest(`"${cat.name}" is an ${cat.direction === 'IN' ? 'income' : 'expense'} category`);
  }
  if (!partner) throw badRequest('Partner not found');
  if (changed.partner && !partner.isActive) throw badRequest('That partner is inactive');
  if (v.customerId && !customer) throw badRequest('Customer not found');
  if (cat.isCustomerBill && !v.customerId) throw badRequest('Choose the customer who paid this bill');
  return cat.direction;
}

ledgerRouter.post('/entries', requirePermission('ledger:write'), async (req, res) => {
  const input = ledgerEntryCreateSchema.parse(req.body);
  const direction = await checkRefs(
    { categoryId: input.categoryId, partnerId: input.partnerId, customerId: input.customerId ?? null, direction: input.direction },
    { category: true, partner: true },
  );
  const e = await prisma.ledgerEntry.create({
    data: {
      direction,
      amount: input.amount,
      occurredAt: input.occurredAt ?? new Date(),
      method: input.method,
      note: input.note ?? null,
      categoryId: input.categoryId,
      partnerId: input.partnerId,
      customerId: input.customerId ?? null,
      createdById: req.user!.id,
    },
    include: ledgerEntryInclude,
  });
  res.status(201).json({ data: serializeLedgerEntry(e) });
});

ledgerRouter.patch('/entries/:id', requirePermission('ledger:write'), async (req, res) => {
  const input = ledgerEntryUpdateSchema.parse(req.body);
  const cur = await prisma.ledgerEntry.findUnique({ where: { id: id(req.params.id) }, include: { settlement: true } });
  if (!cur) throw notFound('Entry');
  if (cur.settlement) throw settledError(cur.settlement.seq);
  if (cur.paymentId) {
    if (input.amount !== undefined && input.amount !== Number(cur.amount)) {
      throw badRequest('This entry belongs to a customer payment receipt — its amount cannot be changed here');
    }
    if (input.customerId !== undefined && input.customerId !== cur.customerId) {
      throw badRequest('This entry belongs to a customer payment receipt — its customer cannot be changed');
    }
  }
  const next = {
    categoryId: input.categoryId ?? cur.categoryId,
    partnerId: input.partnerId ?? cur.partnerId,
    customerId: input.customerId !== undefined ? input.customerId : cur.customerId,
  };
  const direction = await checkRefs(
    { ...next, direction: input.direction },
    { category: next.categoryId !== cur.categoryId, partner: next.partnerId !== cur.partnerId },
  );
  const e = await prisma.ledgerEntry.update({
    where: { id: cur.id },
    data: {
      direction,
      ...next,
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
      ...(input.method ? { method: input.method } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
    },
    include: ledgerEntryInclude,
  });
  res.json({ data: serializeLedgerEntry(e) });
});

ledgerRouter.delete('/entries/:id', requirePermission('ledger:write'), async (req, res) => {
  const cur = await prisma.ledgerEntry.findUnique({ where: { id: id(req.params.id) }, include: { settlement: true } });
  if (!cur) throw notFound('Entry');
  if (cur.settlement) throw settledError(cur.settlement.seq);
  await prisma.ledgerEntry.delete({ where: { id: cur.id } });
  res.status(204).end();
});

// ---- Report ----------------------------------------------------------------------------
/** Months "YYYY-MM" from a to b inclusive (capped at 120). */
function monthsBetween(a: string, b: string) {
  const out: string[] = [];
  let y = Number(a.slice(0, 4));
  let m = Number(a.slice(5, 7));
  const end = b.slice(0, 7);
  while (out.length < 120) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(key);
    if (key >= end) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

ledgerRouter.get('/report', requirePermission('ledger:read'), async (req, res) => {
  const q = ledgerReportQuerySchema.parse(req.query);
  const to = q.to ?? todayStr();
  let from = q.from ?? null;
  if (!from) {
    const d = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 11);
    from = d.toISOString().slice(0, 10);
  }
  if (from > to) throw badRequest('"From" must be before "to"');

  const where: Prisma.LedgerEntryWhereInput = { occurredAt: rangeWhere(from, to) };
  if (q.partnerId) where.partnerId = q.partnerId;
  const start = zonedDayStart(from);
  const end = addDays(zonedDayStart(to), 1);
  const tz = env.timezone;

  const [byDir, byCat, byPartner, byMethod, cats, partners, monthlyRows] = await Promise.all([
    prisma.ledgerEntry.groupBy({ by: ['direction'], where, _sum: { amount: true }, _count: { _all: true } }),
    prisma.ledgerEntry.groupBy({ by: ['categoryId', 'direction'], where, _sum: { amount: true }, _count: { _all: true } }),
    prisma.ledgerEntry.groupBy({ by: ['partnerId', 'direction'], where, _sum: { amount: true } }),
    prisma.ledgerEntry.groupBy({ by: ['method', 'direction'], where, _sum: { amount: true } }),
    prisma.ledgerCategory.findMany({ select: { id: true, name: true } }),
    prisma.partner.findMany({ select: { id: true, name: true } }),
    // occurredAt is stored as UTC (timestamp without zone): shift to the business timezone before bucketing.
    prisma.$queryRaw<{ month: string; direction: 'IN' | 'OUT'; total: number }[]>`
      SELECT to_char(("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM') AS month,
             direction::text AS direction,
             SUM(amount)::float AS total
      FROM "LedgerEntry"
      WHERE "occurredAt" >= ${start} AND "occurredAt" < ${end}
        ${q.partnerId ? Prisma.sql`AND "partnerId" = ${q.partnerId}` : Prisma.empty}
      GROUP BY 1, 2
    `,
  ]);

  const amt = (d: Prisma.Decimal | null) => Number(d ?? 0);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const partnerName = new Map(partners.map((p) => [p.id, p.name]));
  const tIn = amt(byDir.find((r) => r.direction === 'IN')?._sum.amount ?? null);
  const tOut = amt(byDir.find((r) => r.direction === 'OUT')?._sum.amount ?? null);

  const partnerMap = new Map<string, { partnerId: string; name: string; in: number; out: number }>();
  for (const r of byPartner) {
    const row = partnerMap.get(r.partnerId) ?? { partnerId: r.partnerId, name: partnerName.get(r.partnerId) ?? '—', in: 0, out: 0 };
    row[r.direction === 'IN' ? 'in' : 'out'] += amt(r._sum.amount);
    partnerMap.set(r.partnerId, row);
  }
  const methodMap = new Map<string, LedgerReport['byMethod'][number]>();
  for (const r of byMethod) {
    const row = methodMap.get(r.method) ?? { method: r.method, in: 0, out: 0 };
    row[r.direction === 'IN' ? 'in' : 'out'] += amt(r._sum.amount);
    methodMap.set(r.method, row);
  }
  const monthMap = new Map<string, { in: number; out: number }>();
  for (const r of monthlyRows) {
    const row = monthMap.get(r.month) ?? { in: 0, out: 0 };
    row[r.direction === 'IN' ? 'in' : 'out'] += r.total;
    monthMap.set(r.month, row);
  }
  const round = (n: number) => Math.round(n * 100) / 100;

  const report: LedgerReport = {
    from,
    to,
    totals: { in: tIn, out: tOut, net: round(tIn - tOut), entries: byDir.reduce((a, r) => a + r._count._all, 0) },
    byCategory: byCat
      .map((r) => ({
        categoryId: r.categoryId,
        name: catName.get(r.categoryId) ?? '—',
        direction: r.direction,
        total: amt(r._sum.amount),
        count: r._count._all,
      }))
      .sort((a, b) => b.total - a.total),
    byPartner: [...partnerMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    byMethod: [...methodMap.values()].sort((a, b) => b.in + b.out - (a.in + a.out)),
    monthly: monthsBetween(from, to).map((month) => {
      const r = monthMap.get(month) ?? { in: 0, out: 0 };
      return { month, in: round(r.in), out: round(r.out), net: round(r.in - r.out) };
    }),
  };
  res.json({ data: report });
});

// ---- Partner dues & settlements ------------------------------------------------------------
/** Settlement cut-off: now by default; never in the future. */
function cutoff(asOf: Date | null | undefined) {
  const now = new Date();
  if (!asOf) return now;
  if (asOf.getTime() > now.getTime() + 60_000) throw badRequest('Settlement date cannot be in the future');
  return asOf;
}

ledgerRouter.get('/dues', requirePermission('ledger:read'), async (req, res) => {
  const { asOf: asOfIn } = settlementCreateSchema.pick({ asOf: true }).parse(req.query);
  const asOf = cutoff(asOfIn);
  const [dues, last, laterEntries] = await Promise.all([
    computeDues(prisma, asOf),
    prisma.settlement.findFirst({ orderBy: { seq: 'desc' }, select: { id: true, seq: true, asOf: true, createdAt: true } }),
    prisma.ledgerEntry.count({ where: { settlementId: null, occurredAt: { gt: asOf } } }),
  ]);
  const summary: DuesSummary = {
    ...dues,
    asOf: asOf.toISOString(),
    periodFrom: dues.periodFrom?.toISOString() ?? null,
    periodTo: dues.periodTo?.toISOString() ?? null,
    lastSettlement: last ? { ...last, asOf: last.asOf.toISOString(), createdAt: last.createdAt.toISOString() } : null,
    laterEntries,
  };
  res.json({ data: summary });
});

ledgerRouter.get('/settlements', requirePermission('ledger:read'), async (_req, res) => {
  const rows = await prisma.settlement.findMany({ include: settlementInclude, orderBy: { seq: 'desc' } });
  res.json({ data: rows.map(serializeSettlement) });
});

ledgerRouter.get('/settlements/:id', requirePermission('ledger:read'), async (req, res) => {
  const s = await prisma.settlement.findUnique({ where: { id: id(req.params.id) }, include: settlementInclude });
  if (!s) throw notFound('Settlement');
  res.json({ data: serializeSettlement(s) });
});

/**
 * Clear partner dues: snapshot the current balances + transfers and lock every unsettled entry
 * dated up to `asOf` into this settlement. The next calculation starts from zero.
 */
ledgerRouter.post('/settlements', requirePermission('ledger:settle'), async (req, res) => {
  const input = settlementCreateSchema.parse(req.body);
  const asOf = cutoff(input.asOf);
  const created = await prisma.$transaction(
    async (tx) => {
      const dues = await computeDues(tx, asOf);
      if (!dues.entryCount) throw badRequest('There are no unsettled entries to settle');
      const s = await tx.settlement.create({
        data: {
          asOf,
          periodFrom: dues.periodFrom,
          periodTo: dues.periodTo,
          entryCount: dues.entryCount,
          totalIn: dues.totalIn,
          totalOut: dues.totalOut,
          lines: dues.lines as unknown as Prisma.InputJsonValue,
          transfers: dues.transfers as unknown as Prisma.InputJsonValue,
          note: input.note ?? null,
          createdById: req.user!.id,
        },
        include: settlementInclude,
      });
      const { count } = await tx.ledgerEntry.updateMany({
        where: { settlementId: null, occurredAt: { lte: asOf } },
        data: { settlementId: s.id },
      });
      if (count !== dues.entryCount) throw badRequest('Entries changed while settling — please try again');
      return s;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  res.status(201).json({ data: serializeSettlement(created) });
});

/** Undo the latest settlement: its entries become unsettled (editable) again. */
ledgerRouter.delete('/settlements/:id', requirePermission('ledger:settle'), async (req, res) => {
  const s = await prisma.settlement.findUnique({ where: { id: id(req.params.id) } });
  if (!s) throw notFound('Settlement');
  const latest = await prisma.settlement.findFirst({ orderBy: { seq: 'desc' }, select: { id: true } });
  if (latest?.id !== s.id) throw badRequest('Only the latest settlement can be undone. Undo newer settlements first.');
  await prisma.$transaction([
    prisma.ledgerEntry.updateMany({ where: { settlementId: s.id }, data: { settlementId: null } }),
    prisma.settlement.delete({ where: { id: s.id } }),
  ]);
  res.status(204).end();
});
