import type {
  CustomerStatus,
  FiberNodeType,
  LedgerDirection,
  OltVendor,
  OnuStatus,
  PaymentMethod,
  Role,
  SnmpVersion,
} from './constants';

/** API response shapes (dates are ISO strings / "YYYY-MM-DD" for date-only). */

export interface ApiError {
  error: { message: string; code?: string; details?: unknown };
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

/** A phone logged in with the mobile app — GET /auth/sessions. */
export interface DeviceSession {
  id: string;
  name: string;
  platform: string | null;
  appVersion: string | null;
  createdAt: string;
  lastUsedAt: string;
  /** The session making this request. */
  current: boolean;
}

export interface Customer {
  id: string;
  customerCode: string;
  name: string;
  phone: string;
  altPhone: string | null;
  email: string | null;
  nid: string | null;
  address: string;
  area: string | null;
  status: CustomerStatus;

  packageSpeed: string;
  monthlyFee: number;
  connectionDate: string | null;
  billingDate: string | null;
  expireDate: string | null;

  radiusId: number | null;
  pppoeUsername: string | null;
  onuSerial: string | null;
  onuModel: string | null;
  ponId: number | null;

  oltName: string | null;
  ponPort: string | null;
  onuId: number | null;
  splitterName: string | null;
  splitterRatio: string | null;
  splitterPort: number | null;
  boxName: string | null;
  cableId: string | null;
  coreNumber: number | null;
  coreColor: string | null;
  tubeColor: string | null;
  rxPower: number | null;
  txPower: number | null;
  cableLength: number | null;

  latitude: number | null;
  longitude: number | null;
  notes: string | null;
  /** Splitter (fiber builder) this customer is patched into; port = splitterPort. */
  fiberNodeId: string | null;

  createdAt: string;
  updatedAt: string;
}

/** A row of GET /customers: the customer with the live state of its linked ONU (null = none linked). */
export interface CustomerListItem extends Customer {
  onu: Pick<Onu, 'status' | 'present' | 'rxPower'> | null;
}

export interface CustomerMapPoint {
  id: string;
  customerCode: string;
  name: string;
  phone: string;
  status: CustomerStatus;
  expireDate: string | null;
  packageSpeed: string;
  latitude: number;
  longitude: number;
}

export interface Payment {
  id: string;
  receiptNo: string;
  customerId: string;
  customer?: Pick<Customer, 'id' | 'customerCode' | 'name' | 'phone' | 'address' | 'packageSpeed'>;
  amount: number;
  method: PaymentMethod;
  transactionId: string | null;
  months: number;
  periodFrom: string | null;
  periodTo: string | null;
  paidAt: string;
  note: string | null;
  collectedBy: Pick<User, 'id' | 'name'> | null;
  createdAt: string;
}

export interface DashboardStats {
  customers: {
    total: number;
    active: number;
    pending: number;
    suspended: number;
    disconnected: number;
    expired: number;
    expiringSoon: number;
    newThisMonth: number;
  };
  revenue: {
    thisMonth: number;
    lastMonth: number;
    today: number;
    expectedMonthly: number;
  };
  monthly: { month: string; collected: number; newCustomers: number }[];
  expiringSoon: Pick<Customer, 'id' | 'customerCode' | 'name' | 'phone' | 'expireDate' | 'monthlyFee' | 'status'>[];
  recentPayments: Payment[];
}

export interface ImportResult {
  created: number;
  updated: number;
  failed: { row: number; message: string }[];
}

/** Result of POST /customers/quick — `index` is the row's position in the request. */
export interface QuickAddResult {
  created: { index: number; id: string; customerCode: string; name: string }[];
  failed: { index: number; field?: string; message: string }[];
}

/** Result of PATCH /customers/bulk. */
export interface BulkUpdateResult {
  updated: number;
}

/** Active staff member who can be credited with collecting a payment. */
export type Collector = Pick<User, 'id' | 'name' | 'role'>;

// ---- Fiber network (builder) ----------------------------------------------
export interface FiberNode {
  id: string;
  type: FiberNodeType;
  name: string;
  latitude: number | null;
  longitude: number | null;
  address: string | null;
  ipAddress: string | null;
  model: string | null;
  ponPorts: number | null;
  ponPrefix: string | null;
  /** TJ box: splice positions (in N → out N). */
  cablePorts: number | null;
  splitterRatio: string | null;
  boxId: string | null;
  notes: string | null;
  posX: number;
  posY: number;
  createdAt: string;
  updatedAt: string;
}

export interface FiberLink {
  id: string;
  fromNodeId: string;
  fromPort: number | null;
  toNodeId: string;
  /** TJ box target: splice position the core lands on. */
  toPort: number | null;
  /** TJ box source: splice position whose incoming core this core is joined to (null = not spliced). */
  spliceIn: number | null;
  cableCode: string | null;
  coreCount: number | null;
  tubeColor: string | null;
  coreNumber: number | null;
  coreColor: string | null;
  length: number | null;
  /** Cable sheath meter marks at the from / to end. */
  startMark: number | null;
  endMark: number | null;
  path: [number, number][] | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Customer patched into a splitter output port. */
export type FiberCustomer = Pick<
  Customer,
  'id' | 'customerCode' | 'name' | 'phone' | 'status' | 'latitude' | 'longitude' | 'rxPower' | 'onuSerial' | 'splitterPort'
> & { fiberNodeId: string };

export interface FiberNetwork {
  nodes: FiberNode[];
  links: FiberLink[];
  customers: FiberCustomer[];
}

/** Everything the mobile app keeps for offline viewing — GET /sync (ETag / 304). NID is left out on purpose. */
export interface SyncSnapshot {
  customers: Omit<Customer, 'nid'>[];
  /** Null when the user's role has no `network:read`. */
  network: FiberNetwork | null;
}

// ---- Business ledger (income / expenses) & partners -----------------------------
export interface Partner {
  id: string;
  name: string;
  phone: string | null;
  sharePercent: number;
  isActive: boolean;
  userId: string | null;
  user: Pick<User, 'id' | 'name'> | null;
  notes: string | null;
  /** Number of ledger entries (a partner with entries can only be deactivated). */
  entryCount: number;
  createdAt: string;
}

export interface LedgerCategory {
  id: string;
  name: string;
  direction: LedgerDirection;
  isCustomerBill: boolean;
  isActive: boolean;
  entryCount: number;
}

export interface LedgerEntry {
  id: string;
  direction: LedgerDirection;
  amount: number;
  occurredAt: string;
  method: PaymentMethod;
  note: string | null;
  category: Pick<LedgerCategory, 'id' | 'name' | 'isCustomerBill'>;
  partner: Pick<Partner, 'id' | 'name'>;
  customer: Pick<Customer, 'id' | 'customerCode' | 'name' | 'phone'> | null;
  /** Linked customer payment (entry created from Record payment). */
  payment: Pick<Payment, 'id' | 'receiptNo'> | null;
  settlement: { id: string; seq: number; createdAt: string } | null;
  createdBy: Pick<User, 'id' | 'name'> | null;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntryListMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalIn: number;
  totalOut: number;
}

export interface LedgerReport {
  from: string | null;
  to: string | null;
  totals: { in: number; out: number; net: number; entries: number };
  byCategory: { categoryId: string; name: string; direction: LedgerDirection; total: number; count: number }[];
  byPartner: { partnerId: string; name: string; in: number; out: number }[];
  byMethod: { method: PaymentMethod; in: number; out: number }[];
  /** One row per month in the range (YYYY-MM), in business timezone. */
  monthly: { month: string; in: number; out: number; net: number }[];
}

/** One partner's position in a dues calculation (positive balance = owes the others). */
export interface DuesLine {
  partnerId: string;
  name: string;
  /** Effective share used (normalised percent). */
  sharePercent: number;
  /** Income this partner received / holds. */
  received: number;
  /** Expenses this partner paid. */
  paid: number;
  /** received − paid: business money currently with this partner (negative = out of pocket). */
  held: number;
  /** This partner's share of the net result (share × (total in − total out)). */
  fairShare: number;
  /** held − fairShare: > 0 pays out, < 0 gets paid back. */
  balance: number;
}

export interface DuesTransfer {
  fromPartnerId: string;
  fromName: string;
  toPartnerId: string;
  toName: string;
  amount: number;
}

/** Current (unsettled) partner dues — GET /ledger/dues. */
export interface DuesSummary {
  asOf: string;
  entryCount: number;
  periodFrom: string | null;
  periodTo: string | null;
  totalIn: number;
  totalOut: number;
  net: number;
  lines: DuesLine[];
  transfers: DuesTransfer[];
  lastSettlement: Pick<Settlement, 'id' | 'seq' | 'asOf' | 'createdAt'> | null;
  /** Unsettled entries dated after `asOf` (not included). */
  laterEntries: number;
}

export interface Settlement {
  id: string;
  seq: number;
  asOf: string;
  periodFrom: string | null;
  periodTo: string | null;
  entryCount: number;
  totalIn: number;
  totalOut: number;
  net: number;
  lines: DuesLine[];
  transfers: DuesTransfer[];
  note: string | null;
  createdBy: Pick<User, 'id' | 'name'> | null;
  createdAt: string;
}

// ---- OLT monitoring (SNMP) ----------------------------------------------------
export interface Olt {
  id: string;
  name: string;
  vendor: OltVendor;
  host: string;
  snmpPort: number;
  snmpVersion: SnmpVersion;
  syncIntervalMin: number;
  updateCustomers: boolean;
  notes: string | null;
  /** Table layouts found on the device, e.g. "V-SOL EPON". */
  detected: string | null;
  sysName: string | null;
  sysDescr: string | null;
  sysObjectId: string | null;
  /** Seconds, at the last successful sync. */
  uptime: number | null;
  syncing: boolean;
  lastAttemptAt: string | null;
  /** Last successful sync. */
  lastSyncAt: string | null;
  lastError: string | null;
  /** Optional ONU details the device did not return. */
  lastWarning: string | null;
  counts: { total: number; online: number; offline: number; weak: number; unlinked: number };
  /** Condition of the OLT itself at the last successful sync; null before the first one. */
  health: OltHealth | null;
  createdAt: string;
}

/** Every value is null (or its list empty) when the model does not report it. */
export interface OltHealth {
  /** Percent. With several cards: the busiest one. */
  cpu: number | null;
  memory: number | null;
  /** °C. With several cards: the hottest one. */
  temperature: number | null;
  firmware: string | null;
  hardware: string | null;
  serialNumber: string | null;
  fanMode: string | null;
  /** Power supplies and fans; `ok` is null when the state is not understood. */
  modules: { kind: 'POWER' | 'FAN'; name: string; state: string; ok: boolean | null }[];
  /** Optical modules of the OLT's own ports. */
  optics: OltOptic[];
  interfaces: OltInterface[];
}

export interface OltOptic {
  kind: 'PON' | 'UPLINK';
  port: string;
  temperature: number | null;
  voltage: number | null;
  /** Laser bias current, mA. */
  bias: number | null;
  txPower: number | null;
  rxPower: number | null;
}

export interface OltInterface {
  index: number;
  name: string;
  up: boolean;
  speedMbps: number | null;
  /** Average traffic between the last two syncs; "in" = received by the OLT. */
  inMbps: number | null;
  outMbps: number | null;
}

/** GET /olts/:id/history. All values are null where syncs are missing (OLT unreachable). */
export interface OltHistoryPoint {
  at: string;
  cpu: number | null;
  memory: number | null;
  temperature: number | null;
  /** Lowest number of online ONUs in the period of this point. */
  online: number | null;
}

export interface Onu {
  id: string;
  oltId: string;
  ponNo: number | null;
  onuNo: number | null;
  /** As the OLT names it, e.g. "0/1/4:12". */
  position: string;
  serial: string | null;
  mac: string | null;
  name: string | null;
  vendor: string | null;
  model: string | null;
  hwVersion: string | null;
  swVersion: string | null;
  status: OnuStatus;
  downReason: string | null;
  /** dBm received by the ONU. */
  rxPower: number | null;
  /** dBm sent by the ONU. */
  txPower: number | null;
  /** dBm received by the OLT from this ONU. */
  oltRxPower: number | null;
  temperature: number | null;
  voltage: number | null;
  /** Meters. */
  distance: number | null;
  /** Times in the OLT's own clock and format. */
  lastUp: string | null;
  lastDown: string | null;
  /** False when the OLT no longer lists it (kept because it is linked to a customer). */
  present: boolean;
  customer: Pick<Customer, 'id' | 'customerCode' | 'name' | 'phone' | 'status'> | null;
  /** Linked or unlinked by hand: automatic matching leaves it alone. */
  linkLocked: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

/** The ONU linked to a customer (GET /customers/:id/onu). */
export interface CustomerOnu extends Onu {
  olt: Pick<Olt, 'id' | 'name'>;
}

export interface OltTestResult {
  sysName: string | null;
  sysDescr: string | null;
  sysObjectId: string | null;
  uptime: number | null;
  /** Empty when the device answers SNMP but none of the known ONU tables. */
  detected: string[];
}
