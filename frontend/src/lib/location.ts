import { createContext, startTransition, useContext, useEffect, useState } from 'react'
import type { View, UpdateParams } from './types'

export const ViewSettings = createContext<{ params: URLSearchParams; update: UpdateParams } | null>(
  null,
)

// Record display choices on the current history entry. Drill-down and Back restore
// the same chart, without turning every tab click into a separate Back step.
export function useViewSetting(key: string, fallback: string, options: string[]) {
  const route = useContext(ViewSettings)!
  const value = route.params.get(key)
  return [
    value && options.includes(value) ? value : fallback,
    (next: string) => route.update({ [key]: next === fallback ? null : next }, true),
  ] as const
}
export function useViewFlag(key: string) {
  const [value, setValue] = useViewSetting(key, '0', ['1'])
  return [value === '1', (next: boolean) => setValue(next ? '1' : '0')] as const
}
export function useLocationState() {
  const [search, setSearch] = useState(() => window.location.search)
  useEffect(() => {
    const previous = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
    const pop = () => {
      setSearch(window.location.search)
      restoreScroll(window.history.state?.atlasScroll || 0)
    }
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('popstate', pop)
      window.history.scrollRestoration = previous
    }
  }, [])
  const params = new URLSearchParams(search)
  const candidate = params.get('view') || 'overview'
  const view = (
    ['overview', 'analysis', 'ledger', 'annual', 'data'].includes(candidate)
      ? candidate
      : 'overview'
  ) as View
  function update(patch: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(window.location.search)
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)))
    const query = next.toString()
    if (!replace)
      window.history.replaceState({ ...window.history.state, atlasScroll: window.scrollY }, '')
    window.history[replace ? 'replaceState' : 'pushState'](
      { atlasScroll: window.scrollY },
      '',
      `${window.location.pathname}${query ? '?' + query : ''}`,
    )
    // Keep the current page painted while React resolves a lazy page module.
    // Filters and text inputs on the same page still update synchronously.
    const search = window.location.search
    if ((next.get('view') || 'overview') !== view) startTransition(() => setSearch(search))
    else setSearch(search)
  }
  function restore(query: string, top: number) {
    window.history.replaceState({ ...window.history.state, atlasScroll: window.scrollY }, '')
    window.history.pushState({ atlasScroll: top }, '', window.location.pathname + query)
    setSearch(query)
    restoreScroll(top)
  }
  return { view, month: params.get('month') || '', params, update, restore }
}

let stopRestoring: (() => void) | undefined
function restoreScroll(top: number) {
  stopRestoring?.()
  let timer = 0
  const apply = () => {
    window.scrollTo({ top, behavior: 'instant' })
    if (document.documentElement.scrollHeight - innerHeight >= top) stop()
  }
  const observer = new ResizeObserver(apply)
  function stop() {
    observer.disconnect()
    clearTimeout(timer)
    stopRestoring = undefined
  }
  stopRestoring = stop
  observer.observe(document.body)
  timer = window.setTimeout(stop, 2000)
  requestAnimationFrame(apply)
}
