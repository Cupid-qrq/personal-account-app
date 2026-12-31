import { monthQuery, request } from './api'
import type { Patterns, Transaction } from './types'

export const transactionQuery = (month: string, scope: 'month' | 'year' | 'all') => ({
  queryKey: ['transactions', month, scope],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    request<{ rows: Transaction[] }>(`/transactions${monthQuery(month)}&scope=${scope}`, {
      signal,
    }),
})

export const patternQuery = (month: string) => ({
  queryKey: ['patterns', month],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    request<Patterns>(`/patterns${monthQuery(month)}`, { signal }),
})
