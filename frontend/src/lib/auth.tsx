import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, request } from './api'

export type Identity = { role: 'admin' | 'family'; name: string; needs_setup: boolean }
const family: Identity = { role: 'family', name: '家人', needs_setup: false }
const AuthContext = createContext<{
  identity: Identity
  isAdmin: boolean
  ready: boolean
  error: Error | null
  authenticate: (path: string, values: Record<string, string>) => Promise<void>
  logout: () => Promise<void>
}>({
  identity: family,
  isAdmin: false,
  ready: false,
  error: null,
  authenticate: async () => {},
  logout: async () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['identity'],
    queryFn: ({ signal }) => request<Identity>('/auth/session', { signal }),
    refetchOnWindowFocus: true,
    refetchInterval: 60000,
    retry: 1,
  })
  useEffect(() => {
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ['identity'] })
    }
    window.addEventListener('atlas-permission-changed', refresh)
    return () => window.removeEventListener('atlas-permission-changed', refresh)
  }, [qc])
  async function updateIdentity(identity: Identity) {
    await qc.cancelQueries({
      predicate: (q) =>
        [
          'identity',
          'data-room',
          'history',
          'ledger-history',
          'history-diff',
          'restore-preview',
        ].includes(String(q.queryKey[0])),
    })
    qc.removeQueries({
      predicate: (q) =>
        ['data-room', 'history', 'ledger-history', 'history-diff', 'restore-preview'].includes(
          String(q.queryKey[0]),
        ),
    })
    qc.setQueryData(['identity'], identity)
  }
  async function authenticate(path: string, values: Record<string, string>) {
    try {
      const identity = await request<Identity>(`/auth/${path}`, {
        method: path === 'password' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      await updateIdentity(identity)
    } catch (error) {
      if (path === 'setup' && error instanceof ApiError && error.status === 409) {
        await qc.invalidateQueries({ queryKey: ['identity'] })
      }
      throw error
    }
  }
  async function logout() {
    await updateIdentity(await request<Identity>('/auth/logout', { method: 'POST' }))
  }
  const identity = query.data || family
  return (
    <AuthContext.Provider
      value={{
        identity,
        isAdmin: identity.role === 'admin',
        ready: !query.isPending,
        error: query.error,
        authenticate,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
export const useIdentity = () => useContext(AuthContext)
