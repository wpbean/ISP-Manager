import type {
  Customer as DbCustomer,
  LedgerCategory as DbLedgerCategory,
  Payment as DbPayment,
  Prisma,
  User as DbUser,
} from '@prisma/client';
import type { Customer, DuesLine, DuesTransfer, LedgerCategory, LedgerEntry, Partner, Payment, Settlement, User } from '@isp/shared';
import { fromDateOnly } from './dates';

export function serializeUser(u: DbUser): User {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

export function serializeCustomer(c: DbCustomer): Customer {
  const { seq: _seq, createdById: _cb, ...rest } = c;
  return {
    ...rest,
    monthlyFee: Number(c.monthlyFee),
    connectionDate: fromDateOnly(c.connectionDate),
    billingDate: fromDateOnly(c.billingDate),
    expireDate: fromDateOnly(c.expireDate),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

type DbPaymentWithRels = DbPayment & {
  customer?: Pick<DbCustomer, 'id' | 'customerCode' | 'name' | 'phone' | 'address' | 'packageSpeed'> | null;
  collectedBy?: Pick<DbUser, 'id' | 'name'> | null;
};

export function serializePayment(p: DbPaymentWithRels): Payment {
  return {
    id: p.id,
    receiptNo: p.receiptNo,
    customerId: p.customerId,
    customer: p.customer ?? undefined,
    amount: Number(p.amount),
    method: p.method,
    transactionId: p.transactionId,
    months: p.months,
    periodFrom: fromDateOnly(p.periodFrom),
    periodTo: fromDateOnly(p.periodTo),
    paidAt: p.paidAt.toISOString(),
    note: p.note,
    collectedBy: p.collectedBy ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}

export const paymentInclude = {
  customer: { select: { id: true, customerCode: true, name: true, phone: true, address: true, packageSpeed: true } },
  collectedBy: { select: { id: true, name: true } },
} as const;

export function paginate(page: number, pageSize: number, total: number) {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

// ---- Business ledger -------------------------------------------------------------
export const ledgerEntryInclude = {
  category: { select: { id: true, name: true, isCustomerBill: true } },
  partner: { select: { id: true, name: true } },
  customer: { select: { id: true, customerCode: true, name: true, phone: true } },
  payment: { select: { id: true, receiptNo: true } },
  settlement: { select: { id: true, seq: true, createdAt: true } },
  createdBy: { select: { id: true, name: true } },
} as const;

type DbLedgerEntry = Prisma.LedgerEntryGetPayload<{ include: typeof ledgerEntryInclude }>;

export function serializeLedgerEntry(e: DbLedgerEntry): LedgerEntry {
  return {
    id: e.id,
    direction: e.direction,
    amount: Number(e.amount),
    occurredAt: e.occurredAt.toISOString(),
    method: e.method,
    note: e.note,
    category: e.category,
    partner: e.partner,
    customer: e.customer,
    payment: e.payment,
    settlement: e.settlement ? { ...e.settlement, createdAt: e.settlement.createdAt.toISOString() } : null,
    createdBy: e.createdBy,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export const partnerInclude = {
  user: { select: { id: true, name: true } },
  _count: { select: { entries: true } },
} as const;

export function serializePartner(p: Prisma.PartnerGetPayload<{ include: typeof partnerInclude }>): Partner {
  return {
    id: p.id,
    name: p.name,
    phone: p.phone,
    sharePercent: Number(p.sharePercent),
    isActive: p.isActive,
    userId: p.userId,
    user: p.user,
    notes: p.notes,
    entryCount: p._count.entries,
    createdAt: p.createdAt.toISOString(),
  };
}

export function serializeLedgerCategory(
  c: DbLedgerCategory & { _count?: { entries: number } },
): LedgerCategory {
  return {
    id: c.id,
    name: c.name,
    direction: c.direction,
    isCustomerBill: c.isCustomerBill,
    isActive: c.isActive,
    entryCount: c._count?.entries ?? 0,
  };
}

export const settlementInclude = { createdBy: { select: { id: true, name: true } } } as const;

export function serializeSettlement(s: Prisma.SettlementGetPayload<{ include: typeof settlementInclude }>): Settlement {
  return {
    id: s.id,
    seq: s.seq,
    asOf: s.asOf.toISOString(),
    periodFrom: s.periodFrom?.toISOString() ?? null,
    periodTo: s.periodTo?.toISOString() ?? null,
    entryCount: s.entryCount,
    totalIn: Number(s.totalIn),
    totalOut: Number(s.totalOut),
    net: Math.round((Number(s.totalIn) - Number(s.totalOut)) * 100) / 100,
    lines: s.lines as unknown as DuesLine[],
    transfers: s.transfers as unknown as DuesTransfer[],
    note: s.note,
    createdBy: s.createdBy,
    createdAt: s.createdAt.toISOString(),
  };
}
