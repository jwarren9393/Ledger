import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { db } from '../db/db'
import type { Account, AlertEntry, PaymentMethod, Subscription, Transaction } from '../db/types'

/** Live (auto-updating) views over IndexedDB. `undefined` while the first read is pending. */
export function useSubs(): Subscription[] | undefined {
  return useLiveQuery(() => db.subscriptions.toArray(), [])
}
export function useAccounts(): Account[] | undefined {
  return useLiveQuery(() => db.accounts.orderBy('email').toArray(), [])
}
export function useCards(): PaymentMethod[] | undefined {
  return useLiveQuery(() => db.payment_methods.toArray(), [])
}
export function useTransactions(): Transaction[] | undefined {
  return useLiveQuery(() => db.transactions.orderBy('date').reverse().toArray(), [])
}
export function useAlerts(): AlertEntry[] | undefined {
  return useLiveQuery(() => db.alerts.orderBy('createdAt').reverse().toArray(), [])
}

export function useLookups() {
  const accounts = useAccounts()
  const cards = useCards()
  return useMemo(
    () => ({
      accounts: accounts ?? [],
      cards: cards ?? [],
      accountById: new Map((accounts ?? []).map((a) => [a.id, a])),
      cardById: new Map((cards ?? []).map((c) => [c.id, c])),
    }),
    [accounts, cards],
  )
}

export function useSetting<T>(key: string, fallback: T): [T, (v: T) => Promise<void>] {
  const row = useLiveQuery(() => db.settings.get(key), [key])
  const value = (row?.value as T | undefined) ?? fallback
  return [value, async (v: T) => void (await db.settings.put({ key, value: v }))]
}
