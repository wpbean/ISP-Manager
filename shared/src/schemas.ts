import { z } from 'zod';
import {
  BULK_EDIT_FIELDS,
  CUSTOMER_STATUSES,
  FIBER_NODE_TYPES,
  LEDGER_DIRECTIONS,
  OLT_HISTORY_DAYS,
  OLT_VENDORS,
  PAYMENT_METHODS,
  ROLES,
  SNMP_VERSIONS,
} from './constants';

// Helpers: forms send "" for empty inputs — normalise to null.
const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

const optStr = (max = 191) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).nullable()).optional();

const optNum = (min?: number, max?: number) => {
  let n = z.coerce.number({ error: 'Must be a number' });
  if (min !== undefined) n = n.min(min);
  if (max !== undefined) n = n.max(max);
  return z.preprocess(emptyToNull, n.nullable()).optional();
};

const optInt = (min = 0, max?: number) => {
  let n = z.coerce.number({ error: 'Must be a number' }).int('Must be a whole number').min(min);
  if (max !== undefined) n = n.max(max);
  return z.preprocess(emptyToNull, n.nullable()).optional();
};

/** Accepts "YYYY-MM-DD" or full ISO string; output is "YYYY-MM-DD". */
const dateStr = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}/, 'Invalid date')
  .transform((s) => s.slice(0, 10));

const optDate = z.preprocess(emptyToNull, dateStr.nullable()).optional();

/**
 * Strip everything except digits (and one leading "+") from a phone number —
 * spaces, dashes, brackets and invisible characters that come along when a number
 * is copied from contacts / WhatsApp (e.g. U+202A/U+202C direction marks).
 */
export const cleanPhone = (v: string) => {
  const t = v.trim();
  const digits = t.replace(/\D/g, '');
  return /^[^\d]*\+/.test(t) ? `+${digits}` : digits;
};
const phoneClean = (v: unknown) => (typeof v === 'string' ? cleanPhone(v) : v);
const optPhone = z.preprocess(
  (v) => emptyToNull(phoneClean(v)),
  z.string().min(6, 'Invalid phone number').max(20).nullable(),
).optional();

// ---- Auth ---------------------------------------------------------------
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1, 'Password is required'),
  /** Sent by the mobile app only: creates a device session (long-lived token that can be revoked). */
  device: z
    .object({
      name: z.string().trim().min(1).max(100),
      platform: optStr(30),
      appVersion: optStr(30),
    })
    .optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'At least 8 characters'),
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

// ---- Users (staff) ------------------------------------------------------
const userBase = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email(),
  phone: optStr(30),
  role: z.enum(ROLES),
  isActive: z.boolean(),
});

export const userCreateSchema = userBase.extend({
  password: z.string().min(8, 'At least 8 characters'),
  isActive: z.boolean().default(true),
});
export type UserCreateInput = z.infer<typeof userCreateSchema>;

// NB: built from a default-free base — in zod 4, .default() still fires inside .partial().
export const userUpdateSchema = userBase
  .partial()
  .extend({ password: z.preprocess(emptyToNull, z.string().min(8, 'At least 8 characters').nullable()).optional() });
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

// ---- Customers ----------------------------------------------------------
const customerBase = z.object({
  // Basic
  name: z.string().trim().min(2, 'Name is required').max(120),
  phone: z.preprocess(
    phoneClean,
    z.string().min(1, 'Phone is required').min(6, 'Invalid phone number').max(20),
  ),
  altPhone: optPhone,
  email: z.preprocess(emptyToNull, z.string().trim().email().nullable()).optional(),
  nid: optStr(40),
  address: z.string().trim().min(3, 'Address is required').max(500),
  area: optStr(100),
  status: z.enum(CUSTOMER_STATUSES),

  // Service & billing
  packageSpeed: z.string().trim().min(1, 'Speed is required').max(50),
  monthlyFee: z.coerce.number().min(0, 'Must be ≥ 0').max(10_000_000),
  connectionDate: optDate,
  billingDate: optDate,
  expireDate: optDate,

  // Network / RADIUS / ONU
  radiusId: optInt(1, 2_147_483_647),
  pppoeUsername: optStr(100),
  onuSerial: optStr(100),
  onuModel: optStr(100),
  ponId: optInt(0, 1024),

  // Fiber — OLT & PON
  oltName: optStr(100),
  ponPort: optStr(30),
  onuId: optInt(0, 4096),
  // Fiber — splitter & box
  splitterName: optStr(100),
  splitterRatio: optStr(10),
  splitterPort: optInt(0, 256),
  boxName: optStr(100),
  // Fiber — cable & core
  cableId: optStr(100),
  coreNumber: optInt(0, 1000),
  coreColor: optStr(30),
  tubeColor: optStr(30),
  // Fiber — signal & distance
  rxPower: optNum(-60, 20),
  txPower: optNum(-60, 20),
  cableLength: optInt(0, 200_000),

  // Location
  latitude: optNum(-90, 90),
  longitude: optNum(-180, 180),

  notes: optStr(2000),
});

export const customerSchema = customerBase.extend({
  status: z.enum(CUSTOMER_STATUSES).default('ACTIVE'),
});
export type CustomerInput = z.input<typeof customerSchema>;
export type CustomerData = z.output<typeof customerSchema>;

// NB: built from the default-free base so a PATCH never silently resets `status`.
export const customerUpdateSchema = customerBase.partial();

/**
 * Quick add: create several customers at once with only the essentials.
 * Everything else (address, package, fee, fiber…) is filled in later from the edit form.
 */
export const quickCustomerSchema = z.object({
  name: customerBase.shape.name,
  phone: customerBase.shape.phone,
  radiusId: customerBase.shape.radiusId,
  pppoeUsername: customerBase.shape.pppoeUsername,
  onuSerial: customerBase.shape.onuSerial,
  ponId: customerBase.shape.ponId,
  onuId: customerBase.shape.onuId,
});
export type QuickCustomerInput = z.input<typeof quickCustomerSchema>;

export const quickCustomerBatchSchema = z.object({
  status: z.enum(CUSTOMER_STATUSES).default('ACTIVE'),
  /** Raw rows — each is validated on its own so one bad row doesn't block the rest. */
  customers: z.array(z.unknown()).min(1, 'Add at least one customer').max(200, 'Maximum 200 customers at once'),
});
export type QuickCustomerBatchInput = z.input<typeof quickCustomerBatchSchema>;

/** Bulk edit: apply the same values to many customers. Only keys present in `data` change. */
export const customerBulkUpdateSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'Select at least one customer').max(1000, 'Maximum 1000 customers at once'),
  data: customerBase
    .pick(Object.fromEntries(BULK_EDIT_FIELDS.map((f) => [f, true])) as { [K in (typeof BULK_EDIT_FIELDS)[number]]: true })
    .partial()
    .refine((d) => Object.values(d).some((v) => v !== undefined), { message: 'Choose at least one field to change' }),
});
export type CustomerBulkUpdateInput = z.input<typeof customerBulkUpdateSchema>;

export const customerStatusSchema = z.object({ status: z.enum(CUSTOMER_STATUSES) });

export const customerListQuerySchema = z.object({
  q: z.string().trim().optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  /** expired = expireDate < today; expiring = within EXPIRING_SOON_DAYS */
  expiry: z.enum(['expired', 'expiring', 'valid']).optional(),
  area: z.string().trim().optional(),
  ponId: z.coerce.number().int().min(0).max(1024).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  sort: z
    .enum(['createdAt', 'name', 'expireDate', 'billingDate', 'monthlyFee', 'customerCode'])
    .default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

// ---- Payments -----------------------------------------------------------
export const paymentCreateSchema = z.object({
  customerId: z.string().min(1),
  amount: z.coerce.number().positive('Amount must be > 0').max(10_000_000),
  method: z.enum(PAYMENT_METHODS).default('CASH'),
  transactionId: optStr(100),
  /** Months of service this payment covers; 0 = no renewal (e.g. partial / due payment). */
  months: z.coerce.number().int().min(0).max(24).default(1),
  paidAt: optDate,
  note: optStr(500),
  /** Staff user who collected the money. Defaults to the logged-in user. */
  collectedById: optStr(64),
  /**
   * Also add the money to the business ledger as income received by this partner
   * (category = the "customer bill" income category). Needs `ledger:write`.
   */
  ledgerPartnerId: optStr(64),
});
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

export const paymentListQuerySchema = z.object({
  customerId: z.string().optional(),
  q: z.string().trim().optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: optDate,
  to: optDate,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

// ---- Fiber network (builder) ----------------------------------------------
const fiberNodeBase = z.object({
  type: z.enum(FIBER_NODE_TYPES),
  name: z.string().trim().min(1, 'Name is required').max(100),
  latitude: optNum(-90, 90),
  longitude: optNum(-180, 180),
  address: optStr(300),
  // OLT
  ipAddress: optStr(100),
  model: optStr(100),
  ponPorts: optInt(1, 128),
  ponPrefix: optStr(20),
  // TJ box
  cablePorts: optInt(1, 48),
  // Splitter
  splitterRatio: optStr(10),
  boxId: optStr(64),
  notes: optStr(2000),
  posX: z.coerce.number().optional(),
  posY: z.coerce.number().optional(),
});

export const fiberNodeCreateSchema = fiberNodeBase;
export type FiberNodeInput = z.input<typeof fiberNodeCreateSchema>;
// Type is fixed after creation.
export const fiberNodeUpdateSchema = fiberNodeBase.omit({ type: true }).partial();
export type FiberNodeUpdateInput = z.input<typeof fiberNodeUpdateSchema>;

export const fiberPositionsSchema = z.object({
  positions: z
    .array(z.object({ id: z.string().min(1), x: z.number().finite(), y: z.number().finite() }))
    .max(2000),
});

const latLng = z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]);

const fiberLinkBase = z.object({
  fromNodeId: z.string().min(1),
  fromPort: optInt(1, 128),
  toNodeId: z.string().min(1),
  /** TJ box target only: splice position the core lands on. */
  toPort: optInt(1, 128),
  /**
   * TJ box source only: the splice position (incoming core) this outgoing core is joined to —
   * any position, not just the same number. Null = not spliced (spare core). Omitted on create →
   * the same-numbered position when it is free.
   */
  spliceIn: optInt(1, 128),
  cableCode: optStr(100),
  coreCount: optInt(1, 1000),
  tubeColor: optStr(30),
  coreNumber: optInt(1, 1000),
  coreColor: optStr(30),
  length: optInt(0, 200_000),
  /** Meter mark printed on the cable sheath at the start (from) and end (to) of this run. */
  startMark: optInt(0, 1_000_000),
  endMark: optInt(0, 1_000_000),
  path: z.array(latLng).max(500).nullable().optional(),
  notes: optStr(2000),
});

export const fiberLinkCreateSchema = fiberLinkBase;
export type FiberLinkInput = z.input<typeof fiberLinkCreateSchema>;
// Endpoints are fixed after creation — delete and redraw to re-route. The splice (`spliceIn`) can change.
export const fiberLinkUpdateSchema = fiberLinkBase.omit({ fromNodeId: true, fromPort: true, toNodeId: true, toPort: true }).partial();
export type FiberLinkUpdateInput = z.input<typeof fiberLinkUpdateSchema>;

/**
 * Cut a cable and put a TJ box in the middle: A → B becomes A → box (splice position N) and
 * box Out N → B, for one core or every core of the cable. Either `boxId` (existing TJ box) or
 * `newBox` (created on the fly) is required.
 */
export const fiberInsertBoxSchema = z
  .object({
    boxId: optStr(64),
    newBox: fiberNodeBase
      .pick({ name: true, latitude: true, longitude: true, address: true, cablePorts: true, notes: true, posX: true, posY: true })
      .optional(),
    /** All cores of the physical cable (true) or only the selected core. */
    wholeCable: z.boolean().optional(),
    /** Sheath meter mark at the new box: ends the first run and starts the second. */
    mark: optInt(0, 1_000_000),
    /** Length of the first run (from the upstream end to the box), m. */
    lengthToBox: optInt(0, 200_000),
  })
  .refine((v) => !!v.boxId || !!v.newBox, { message: 'Choose a TJ box or create a new one', path: ['boxId'] });
export type FiberInsertBoxInput = z.input<typeof fiberInsertBoxSchema>;
export type FiberInsertBoxData = z.output<typeof fiberInsertBoxSchema>;

/** Turn a core leaving a TJ box around (see `planTurnCore`) and feed a splitter inside that box from it. */
export const fiberFeedSplitterSchema = z.object({ splitterId: z.string().min(1) });
export type FiberFeedSplitterInput = z.input<typeof fiberFeedSplitterSchema>;

export const fiberAssignSchema = z.object({
  customerId: z.string().min(1),
  nodeId: z.string().min(1),
  port: z.coerce.number().int().min(1).max(128),
});
export type FiberAssignInput = z.input<typeof fiberAssignSchema>;

// ---- Business ledger (income / expenses) & partners -----------------------------
/** Accepts an ISO timestamp (or "YYYY-MM-DD"); output is a Date. */
const optDateTime = z.preprocess(
  emptyToNull,
  z.coerce.date({ error: 'Invalid date / time' }).nullable(),
).optional();

const partnerBase = z.object({
  name: z.string().trim().min(2, 'Name is required').max(100),
  phone: optPhone,
  /** Profit / loss share in percent (weights; all 0 = equal split). */
  sharePercent: z.coerce.number({ error: 'Must be a number' }).min(0).max(100),
  isActive: z.boolean(),
  /** Staff login of this partner (optional). */
  userId: optStr(64),
  notes: optStr(1000),
});
export const partnerCreateSchema = partnerBase.extend({
  sharePercent: partnerBase.shape.sharePercent.default(0),
  isActive: z.boolean().default(true),
});
export type PartnerInput = z.input<typeof partnerCreateSchema>;
// NB: default-free base (zod 4 .default() fires inside .partial()).
export const partnerUpdateSchema = partnerBase.partial();
export type PartnerUpdateInput = z.input<typeof partnerUpdateSchema>;

const ledgerCategoryBase = z.object({
  name: z.string().trim().min(2, 'Name is required').max(100),
  direction: z.enum(LEDGER_DIRECTIONS),
  isCustomerBill: z.boolean(),
  isActive: z.boolean(),
});
export const ledgerCategoryCreateSchema = ledgerCategoryBase.extend({
  isCustomerBill: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export type LedgerCategoryInput = z.input<typeof ledgerCategoryCreateSchema>;
// Direction is fixed after creation (it would flip the meaning of existing entries).
export const ledgerCategoryUpdateSchema = ledgerCategoryBase.omit({ direction: true }).partial();
export type LedgerCategoryUpdateInput = z.input<typeof ledgerCategoryUpdateSchema>;

const ledgerEntryBase = z.object({
  direction: z.enum(LEDGER_DIRECTIONS),
  amount: z.coerce.number({ error: 'Must be a number' }).positive('Amount must be > 0').max(100_000_000),
  /** When the money moved (ISO timestamp). Defaults to now. */
  occurredAt: optDateTime,
  categoryId: z.string().min(1, 'Choose a category'),
  /** Partner who received (IN) or paid (OUT) the money. */
  partnerId: z.string().min(1, 'Choose who paid / received'),
  method: z.enum(PAYMENT_METHODS),
  /** Customer the money came from (required for "customer bill" categories). */
  customerId: optStr(64),
  note: optStr(1000),
});
export const ledgerEntryCreateSchema = ledgerEntryBase.extend({ method: z.enum(PAYMENT_METHODS).default('CASH') });
export type LedgerEntryInput = z.input<typeof ledgerEntryCreateSchema>;
export const ledgerEntryUpdateSchema = ledgerEntryBase.partial();
export type LedgerEntryUpdateInput = z.input<typeof ledgerEntryUpdateSchema>;

export const ledgerEntryListQuerySchema = z.object({
  q: z.string().trim().optional(),
  direction: z.enum(LEDGER_DIRECTIONS).optional(),
  categoryId: z.string().optional(),
  partnerId: z.string().optional(),
  customerId: z.string().optional(),
  /** settled = cleared in a settlement; unsettled = still counts toward current partner dues. */
  settled: z.enum(['settled', 'unsettled']).optional(),
  settlementId: z.string().optional(),
  from: optDate,
  to: optDate,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type LedgerEntryListQuery = z.infer<typeof ledgerEntryListQuerySchema>;

export const ledgerReportQuerySchema = z.object({
  from: optDate,
  to: optDate,
  partnerId: z.string().optional(),
});
export type LedgerReportQuery = z.infer<typeof ledgerReportQuerySchema>;

export const settlementCreateSchema = z.object({
  /** Include unsettled entries dated up to this instant. Defaults to now. */
  asOf: optDateTime,
  note: optStr(1000),
});
export type SettlementCreateInput = z.input<typeof settlementCreateSchema>;

// ---- OLT monitoring (SNMP) ----------------------------------------------------
const oltBase = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  vendor: z.enum(OLT_VENDORS),
  host: z
    .string()
    .trim()
    .min(1, 'IP address is required')
    .max(253)
    .regex(/^[A-Za-z0-9.:-]+$/, 'Enter only the IP address or host name (no http://, port or path)'),
  snmpPort: z.coerce.number({ error: 'Must be a number' }).int().min(1).max(65535),
  snmpVersion: z.enum(SNMP_VERSIONS),
  community: z.string().min(1, 'SNMP community is required').max(128),
  /** Minutes between automatic syncs, 0 = only when "Sync now" is pressed. */
  syncIntervalMin: z.coerce.number({ error: 'Must be a number' }).int().min(0).max(1440),
  /** Write signal levels (and still empty ONU fields) to the linked customers after each sync. */
  updateCustomers: z.boolean(),
  notes: optStr(2000),
});

export const oltCreateSchema = oltBase.extend({
  vendor: z.enum(OLT_VENDORS).default('AUTO'),
  snmpPort: oltBase.shape.snmpPort.default(161),
  snmpVersion: z.enum(SNMP_VERSIONS).default('2c'),
  syncIntervalMin: oltBase.shape.syncIntervalMin.default(15),
  updateCustomers: z.boolean().default(true),
});
export type OltInput = z.input<typeof oltCreateSchema>;

/** An empty community keeps the saved one (the API never sends it back). */
export const oltUpdateSchema = oltBase
  .extend({ community: z.preprocess((v) => (v === '' || v === null ? undefined : v), oltBase.shape.community.optional()) })
  .partial();
export type OltUpdateInput = z.input<typeof oltUpdateSchema>;

/** Test a connection before saving. With `id`, an empty community means the saved one. */
export const oltTestSchema = z.object({
  id: z.string().min(1).optional(),
  vendor: z.enum(OLT_VENDORS).default('AUTO'),
  host: oltBase.shape.host,
  snmpPort: oltBase.shape.snmpPort.default(161),
  snmpVersion: z.enum(SNMP_VERSIONS).default('2c'),
  community: z.string().max(128).optional(),
});
export type OltTestInput = z.input<typeof oltTestSchema>;

export const oltHistorySchema = z.object({ hours: z.coerce.number().int().min(1).max(OLT_HISTORY_DAYS * 24).default(24) });

/** Link an ONU to a customer; null = unlink and do not match it automatically again. */
export const onuLinkSchema = z.object({ customerId: z.string().min(1).nullable() });
export type OnuLinkInput = z.input<typeof onuLinkSchema>;
