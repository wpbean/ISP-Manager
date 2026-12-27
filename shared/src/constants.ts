// ---- Roles & permissions -------------------------------------------------
export const ROLES = ['ADMIN', 'MANAGER', 'TECHNICIAN', 'BILLING'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  TECHNICIAN: 'Technician',
  BILLING: 'Billing / Collector',
};

export const PERMISSIONS = [
  'customers:read',
  'customers:create',
  'customers:update', // all customer fields
  'customers:update_network', // ONU / fiber / RADIUS / GPS fields only
  'customers:delete',
  'customers:import',
  'customers:export',
  'payments:read',
  'payments:create',
  'payments:delete',
  'dashboard:read',
  'network:read', // fiber builder (OLT / TJ box / splitter / cables)
  'network:manage',
  'ledger:read', // business income / expense book, reports, partner dues
  'ledger:write', // add / edit / delete unsettled entries
  'ledger:settle', // partners, categories, clear partner dues (settlements)
  'users:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  MANAGER: PERMISSIONS.filter((p) => p !== 'users:manage'),
  TECHNICIAN: ['customers:read', 'customers:update_network', 'dashboard:read', 'network:read', 'network:manage'],
  BILLING: [
    'customers:read',
    'customers:export',
    'payments:read',
    'payments:create',
    'dashboard:read',
  ],
};

export function can(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

// ---- Customers ----------------------------------------------------------
export const CUSTOMER_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'DISCONNECTED'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_STATUS_LABELS: Record<CustomerStatus, string> = {
  PENDING: 'Pending',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  DISCONNECTED: 'Disconnected',
};

/** Fields a TECHNICIAN may edit (customers:update_network). */
export const NETWORK_FIELDS = [
  'radiusId',
  'pppoeUsername',
  'onuSerial',
  'onuModel',
  'ponId',
  'oltName',
  'ponPort',
  'onuId',
  'splitterName',
  'splitterRatio',
  'splitterPort',
  'boxName',
  'cableId',
  'coreNumber',
  'coreColor',
  'tubeColor',
  'rxPower',
  'txPower',
  'cableLength',
  'latitude',
  'longitude',
] as const;

/**
 * Fields that are typically shared by several customers and can be set for many at once
 * (PATCH /customers/bulk). Per-customer identifiers (name, phone, RADIUS ID, ONU serial…) are excluded.
 */
export const BULK_EDIT_FIELDS = [
  'area',
  'address',
  'status',
  'packageSpeed',
  'monthlyFee',
  'connectionDate',
  'expireDate',
  'onuModel',
  'ponId',
  'oltName',
  'ponPort',
  'splitterName',
  'splitterRatio',
  'boxName',
  'cableId',
  'tubeColor',
] as const;
export type BulkEditField = (typeof BULK_EDIT_FIELDS)[number];

export const FIBER_COLORS = [
  'Blue',
  'Orange',
  'Green',
  'Brown',
  'Slate',
  'White',
  'Red',
  'Black',
  'Yellow',
  'Violet',
  'Rose',
  'Aqua',
] as const;

export const SPLITTER_RATIOS = ['1:2', '1:4', '1:8', '1:16', '1:32', '1:64'] as const;

/** Display hex for each TIA-598 fiber color (core / tube / splitter output). */
export const FIBER_HEX: Record<(typeof FIBER_COLORS)[number], string> = {
  Blue: '#1e6fd9',
  Orange: '#f08a24',
  Green: '#16a34a',
  Brown: '#8b5a2b',
  Slate: '#64748b',
  White: '#f5f5f5',
  Red: '#dc2626',
  Black: '#111111',
  Yellow: '#facc15',
  Violet: '#7c3aed',
  Rose: '#f472b6',
  Aqua: '#22d3ee',
};

/** Standard color of fiber/port N (1-based, repeats every 12). */
export const fiberColorFor = (n: number): (typeof FIBER_COLORS)[number] =>
  FIBER_COLORS[(((n - 1) % 12) + 12) % 12]!;

/** Output port count of a splitter ratio like "1:8" (null if unparseable). */
export function splitterOutputs(ratio: string | null | undefined): number | null {
  const m = /^\s*1\s*:\s*(\d+)\s*$/.exec(ratio ?? '');
  return m ? Math.min(Number(m[1]), 128) : null;
}

// ---- Fiber network (builder) ----------------------------------------------
export const FIBER_NODE_TYPES = ['OLT', 'TJ_BOX', 'SPLITTER'] as const;
export type FiberNodeType = (typeof FIBER_NODE_TYPES)[number];

export const FIBER_NODE_LABELS: Record<FiberNodeType, string> = {
  OLT: 'OLT',
  TJ_BOX: 'TJ box',
  SPLITTER: 'Splitter',
};

/** PON label of OLT port N, e.g. prefix "0/1/" + 4 → "0/1/4". */
export const ponLabel = (prefix: string | null | undefined, port: number) => `${prefix ?? ''}${port}`;

/** Default number of outgoing cable ports on a new TJ box. */
export const DEFAULT_BOX_PORTS = 4;
/**
 * Total port counts offered for a TJ box: 2, 4, 6 … 48. Half are In (left), half Out (right), so a
 * "4 port" box has 2 splice rows — stored `cablePorts` is the row count (= total / 2).
 */
export const TJ_BOX_PORT_OPTIONS = Array.from({ length: 24 }, (_, i) => (i + 1) * 2);

/** Cable run length from its sheath meter marks (either direction), or null. */
export const markLength = (start: number | null | undefined, end: number | null | undefined) =>
  start != null && end != null ? Math.abs(end - start) : null;

/**
 * Fields shared by every core of one physical cable. Cores with the same `cableCode` running
 * between the same two nodes are one multi-core cable; editing these on one core updates all.
 */
export const CABLE_SHARED_FIELDS = ['coreCount', 'length', 'startMark', 'endMark', 'path'] as const;

/** Start of every `cableKey` between two devices, whichever way the cores run. */
export const cablePairKey = (a: string, b: string) => (a < b ? `${a}>${b}>` : `${b}>${a}>`);

/**
 * Key grouping cores into one physical cable (null when the core has no cable ID). Cores of one cable
 * can carry light in opposite directions, so the direction of the core does not matter.
 */
export const cableKey = (l: { fromNodeId: string; toNodeId: string; cableCode: string | null }) =>
  l.cableCode?.trim() ? `${cablePairKey(l.fromNodeId, l.toNodeId)}${l.cableCode.trim()}` : null;

export const CABLE_CORE_COUNTS = [1, 2, 4, 6, 8, 12, 24, 48, 96] as const;

// ---- Payments -----------------------------------------------------------
export const PAYMENT_METHODS = ['CASH', 'BKASH', 'NAGAD', 'ROCKET', 'BANK', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  BKASH: 'bKash',
  NAGAD: 'Nagad',
  ROCKET: 'Rocket',
  BANK: 'Bank',
  OTHER: 'Other',
};

// ---- Business ledger (income / expenses) ---------------------------------------
export const LEDGER_DIRECTIONS = ['IN', 'OUT'] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];

export const LEDGER_DIRECTION_LABELS: Record<LedgerDirection, string> = {
  IN: 'Income',
  OUT: 'Expense',
};

// ---- Misc ---------------------------------------------------------------
export const CURRENCY = { code: 'BDT', symbol: '৳', locale: 'en-BD' } as const;

/** Customers whose expiry is within this many days count as "expiring soon". */
export const EXPIRING_SOON_DAYS = 7;

/** One billing month = this many days. A renewal of N months extends expiry by N × 30 days. */
export const BILLING_CYCLE_DAYS = 30;

// ---- Mobile clients -------------------------------------------------------
/** A phone stays logged in until it has not been used for this many days (or is logged out remotely). */
export const DEVICE_SESSION_IDLE_DAYS = 60;

/** Send a UUID in this header on POSTs: retrying with the same key never creates the record twice. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

// ---- OLT monitoring (SNMP) --------------------------------------------------
/**
 * Brands offered when adding an OLT. The brand only decides which ONU tables are tried first: the server
 * always probes every known table layout, because many brands (DBC, DM…) are rebadged hardware.
 */
export const OLT_VENDORS = [
  'AUTO',
  'DBC',
  'DM',
  'VSOL',
  'CDATA',
  'HSGQ',
  'BDCOM',
  'HUAWEI',
  'ZTE',
  'FIBERHOME',
  'HIOSO',
  'OTHER',
] as const;
export type OltVendor = (typeof OLT_VENDORS)[number];

export const OLT_VENDOR_LABELS: Record<OltVendor, string> = {
  AUTO: 'Auto-detect',
  DBC: 'DBC',
  DM: 'DM',
  VSOL: 'V-SOL',
  CDATA: 'C-Data',
  HSGQ: 'HSGQ',
  BDCOM: 'BDCOM',
  HUAWEI: 'Huawei',
  ZTE: 'ZTE',
  FIBERHOME: 'FiberHome',
  HIOSO: 'HiOSO',
  OTHER: 'Other brand',
};

export const SNMP_VERSIONS = ['1', '2c'] as const;
export type SnmpVersion = (typeof SNMP_VERSIONS)[number];

export const ONU_STATUSES = ['ONLINE', 'OFFLINE', 'LOS', 'POWER_OFF', 'UNKNOWN'] as const;
export type OnuStatus = (typeof ONU_STATUSES)[number];

export const ONU_STATUS_LABELS: Record<OnuStatus, string> = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  LOS: 'Signal lost',
  POWER_OFF: 'Power off',
  UNKNOWN: 'Unknown',
};

/** RX power (dBm) below these is weak / poor. */
export const RX_WEAK_DBM = -25;
export const RX_POOR_DBM = -27;
/** Above this the ONU's receiver is overloaded. */
export const RX_STRONG_DBM = -8;

/** OLT condition: from `warn` on it is worth a look, from `high` on it needs action. CPU / RAM in %, temperature in °C. */
export const OLT_LIMITS = {
  cpu: { warn: 80, high: 90 },
  memory: { warn: 80, high: 90 },
  temperature: { warn: 60, high: 70 },
} as const;
/** One sample per sync is kept this long. */
export const OLT_HISTORY_DAYS = 30;
