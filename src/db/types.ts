/**
 * Ledger data model (IndexedDB via Dexie).
 *
 * Conventions
 *  - Primary keys are client-generated UUID strings, so two devices' backups can be merged safely.
 *  - All money is stored as INTEGER CENTS (never floats).
 *  - All calendar dates are local `YYYY-MM-DD` strings (no timezone drift); timestamps are epoch ms.
 */

export type ID = string
/** Local calendar date, `YYYY-MM-DD`. */
export type ISODate = string

export const CATEGORIES = [
  'Digital Subscriptions',
  'Housing / Storage',
  'Mobile / Utilities',
  'Insurance',
  'Other',
] as const
export type Category = (typeof CATEGORIES)[number]

export const PLATFORMS = ['Stripe', 'Google Play / Payments', 'Apple', 'Direct merchant', 'App-only'] as const
export type Platform = (typeof PLATFORMS)[number]

export const CARD_NETWORKS = ['Visa', 'Mastercard', 'Amex', 'Discover', 'Debit', 'Other'] as const
export type CardNetwork = (typeof CARD_NETWORKS)[number]

export type Cadence = 'monthly' | 'quarterly' | 'annual'
export type SubKind = 'subscription' | 'bill'
export type SubStatus = 'trial' | 'active' | 'cancelled'

/** A login/email that owns one or more subscriptions. */
export interface Account {
  id: ID
  email: string
  label?: string
  notes?: string
  createdAt: number
  /** Epoch ms of the last local edit. Cloud sync keeps the copy with the newest value. */
  updatedAt: number
}

/** A card / payment method on file. Only the last 4 digits are ever stored. */
export interface PaymentMethod {
  id: ID
  network: CardNetwork
  last4: string
  expMonth?: number
  expYear?: number // 4-digit
  nickname?: string
  createdAt: number
  updatedAt: number
}

export interface LineItem {
  label: string
  costCents: number
}

export interface Subscription {
  id: ID
  name: string
  kind: SubKind
  category: Category
  status: SubStatus

  /** Base price per billing cycle (post-trial price for trials). */
  costCents: number
  taxCents: number
  cadence: Cadence
  /** Next renewal / bill-due date. For auto-converting trials this equals the trial end. */
  nextChargeDate?: ISODate

  /** AutoPay vs manual payment. */
  autopay: boolean
  /** Monthly savings available if the user enrolls in AutoPay (flags a discount opportunity). */
  autopayDiscountCents?: number

  // Trial-only
  trialEndDate?: ISODate
  /** true = converts to paid and charges the card; false = promo that ends cleanly. */
  autoConverts?: boolean

  // Cancellation-only
  cancelledOn?: ISODate
  /** Last day of paid-for access after cancelling. */
  accessEndDate?: ISODate

  accountId?: ID
  paymentMethodId?: ID
  platform: Platform
  manageUrl?: string

  /** Itemized lines under one bill (e.g. phone + watch + tablet). */
  lineItems?: LineItem[]
  /** Free-form multi-line notes. */
  notes?: string

  createdAt: number
  updatedAt: number
}

export type TransactionType = 'income' | 'expense' | 'bill_payment'

/**
 * One ledger for everything.
 *  - income:       money in. `recurring: true` counts toward every month from `date` onward.
 *  - expense:      one-off spending (counts against discretionary budget in its month).
 *  - bill_payment: a recorded payment of a subscription/bill (history only; the recurring
 *                  commitment is already in the fixed-cost total, so it is not double counted).
 */
export interface Transaction {
  id: ID
  type: TransactionType
  description: string
  amountCents: number
  date: ISODate
  category?: string
  recurring?: boolean
  subscriptionId?: ID
  paymentMethodId?: ID
  createdAt: number
  updatedAt: number
}

export type AlertType = 'decline' | 'reminder'
export type ReminderKind = 'trial-end' | 'renewal' | 'manual-due'

export interface AlertEntry {
  id: ID
  type: AlertType
  createdAt: number
  updatedAt: number
  date: ISODate

  // decline
  paymentMethodId?: ID
  /** Subscriptions affected by the decline. Defaults to all subs on the card. */
  subscriptionIds?: ID[]
  message?: string
  resolved?: boolean

  // reminder (also acts as the de-duplication record: one per subscription+date+kind)
  reminderKey?: string
  reminderKind?: ReminderKind
  subscriptionId?: ID
  dueDate?: ISODate
}

/** Key/value app settings (notification prefs, BYOK vision config, UI flags). */
export interface Setting {
  key: string
  value: unknown
}

/** The five tables that are synced between devices (settings are device-local and never synced). */
export const SYNC_TABLES = ['accounts', 'payment_methods', 'subscriptions', 'transactions', 'alerts'] as const
export type SyncTable = (typeof SYNC_TABLES)[number]

/**
 * A remembered deletion. Without it, a merge with another device's copy would bring a deleted row
 * back to life. `id` is deterministic (`table:rowId`) so the same deletion on two devices is one row.
 */
export interface Tombstone {
  id: string
  table: SyncTable
  rowId: ID
  /** Epoch ms of the deletion. A row edited AFTER this time survives (the edit wins). */
  deletedAt: number
}

export const tombstoneId = (table: SyncTable, rowId: ID) => `${table}:${rowId}`

/** Version of the stored data model / backup format (Dexie schema version is kept in step). */
export const SCHEMA_VERSION = 2

export interface BackupFile {
  app: 'ledger'
  schemaVersion: number
  exportedAt: string
  data: {
    accounts: Account[]
    payment_methods: PaymentMethod[]
    subscriptions: Subscription[]
    transactions: Transaction[]
    alerts: AlertEntry[]
    /** Added in schema 2; absent in older backups. */
    tombstones?: Tombstone[]
    settings?: Setting[]
  }
}
