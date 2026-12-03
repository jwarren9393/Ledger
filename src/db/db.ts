import Dexie, { type EntityTable } from 'dexie'
import type { Account, AlertEntry, PaymentMethod, Setting, Subscription, Transaction } from './types'

/**
 * The Dexie database. Imported by BOTH the React app and the service worker
 * (the SW uses it to fire reminders and handle "Mark Paid / Mark Cancelled"
 * notification actions), so this module must stay free of React/DOM imports.
 */
export class LedgerDB extends Dexie {
  accounts!: EntityTable<Account, 'id'>
  payment_methods!: EntityTable<PaymentMethod, 'id'>
  subscriptions!: EntityTable<Subscription, 'id'>
  transactions!: EntityTable<Transaction, 'id'>
  alerts!: EntityTable<AlertEntry, 'id'>
  settings!: EntityTable<Setting, 'key'>

  constructor(name = 'ledger') {
    super(name)
    // Only indexed fields are listed; everything else is stored as-is.
    this.version(1).stores({
      accounts: 'id, email',
      payment_methods: 'id, last4',
      subscriptions: 'id, status, kind, category, nextChargeDate, trialEndDate, paymentMethodId, accountId',
      transactions: 'id, date, type, subscriptionId',
      alerts: 'id, type, date, createdAt, paymentMethodId, &reminderKey',
      settings: 'key',
    })
  }
}

export const db = new LedgerDB()
