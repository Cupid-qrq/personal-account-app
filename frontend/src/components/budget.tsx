import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, PencilLine, Undo2, Copy, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogHeader,
  DialogFooter,
} from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { AdminSessionNotice } from './account-menu'
import { useIdentity } from '@/lib/auth'
import { request, ApiError } from '@/lib/api'
import { money, monthLabel, percent, categoryColor } from '@/lib/format'
import type { Summary, OpenLedger } from '@/lib/types'
import { ErrorState, Loading } from './shared'
import '../styles/budget.css'

const cents = (v: number) => Math.round(v * 100)
const fromPlan = (plan: Record<string, number>) =>
  Object.fromEntries(Object.entries(plan).map(([name, value]) => [name, String(value)]))

export function BudgetProgress({
  data,
  onEdit,
  onLedger,
}: {
  data: Summary
  onEdit?: () => void
  onLedger: OpenLedger
}) {
  const plan = data.budget_limits ?? {}
  const spend = cents(data.metrics.expense),
    budget = cents(data.budget || 3000)
  const coverage = data.coverage!
  const remainingDays = coverage.month_days - coverage.observed_days
  const used = (spend / budget) * 100
  const time = (coverage.observed_days / coverage.month_days) * 100
  const remaining = (budget - spend) / 100
  const items = Object.entries(plan)
  return (
    <section className="budget-progress">
      <div className="figure-heading">
        <h2>预算进度</h2>
        {onEdit && (
          <button className="atlas-link" onClick={onEdit}>
            <PencilLine size={15} />
            分配预算
          </button>
        )}
      </div>
      <div className="plan-overview">
        <div className="plan-line">
          <span>
            <b>{money(spend / 100)}</b> / {money(budget / 100)}
          </span>
          <span>
            {remaining < 0 ? '已超出 ' : '已使用 '}
            <strong className={remaining < 0 ? 'expense' : ''}>
              {remaining < 0 ? money(-remaining) : percent(used)}
            </strong>
          </span>
        </div>
        <div className="pace" aria-hidden="true">
          <i style={{ width: Math.min(used, 100) + '%' }} />
          {time < 100 && <span style={{ left: time + '%' }} />}
        </div>
        <div className="plan-line plan-pace">
          <span>
            {remainingDays > 0
              ? '统计至 ' + coverage.observed_days + ' 日 · 月进度 ' + percent(time)
              : coverage.month_days + ' 天 · 整月统计'}
          </span>
          {remainingDays > 0 && remaining > 0 ? (
            <span>
              余下 {remainingDays} 天日均可用 {money(remaining / remainingDays)}
            </span>
          ) : remaining >= 0 ? (
            <span>剩余 {money(remaining)}</span>
          ) : (
            <span>已使用 {percent(used)}</span>
          )}
        </div>
      </div>
      {items.length > 0 && (
        <div className="limit-lines">
          {items.map(([name, limit]) => {
            const spent = data.categories.find((c) => c.name === name)?.amount ?? 0
            const delta = (cents(limit) - cents(spent)) / 100
            return (
              <button
                key={name}
                onClick={() => onLedger({ category: name, type: '支出' })}
                disabled={!spent}
              >
                <span>
                  <i style={{ background: categoryColor(name) }} />
                  {name}
                </span>
                <span>
                  {money(spent)} / {money(limit)}
                </span>
                <span className={delta < 0 ? 'expense' : ''}>
                  {delta < 0 ? '超出 ' : '剩余 '}
                  {money(Math.abs(delta))}
                  {!!spent && <ArrowRight size={14} />}
                </span>
                <div>
                  <i
                    style={{
                      width: Math.min(100, (spent / limit) * 100) + '%',
                      background: categoryColor(name),
                    }}
                  />
                </div>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default function BudgetDialog({
  data,
  authRequired,
  onClose,
}: {
  data: Summary
  authRequired: boolean
  onClose: () => void
}) {
  const { isAdmin } = useIdentity()
  const [amount, setAmount] = useState(String(data.budget ?? 3000))
  const [limits, setLimits] = useState(() => fromPlan(data.budget_limits ?? {}))
  const [version, setVersion] = useState(data.budget_version)
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['categories'],
    queryFn: ({ signal }) =>
      request<{ expense: Record<string, string[]>; income: string[] }>('/categories', { signal }),
  })
  const dirty =
    amount !== String(data.budget ?? 3000) ||
    JSON.stringify(fromPlan(data.budget_limits ?? {})) !==
      JSON.stringify(Object.fromEntries(Object.entries(limits).filter(([, v]) => v)))
  const names = Array.from(
    new Set([...Object.keys(query.data?.expense ?? {}), ...Object.keys(limits)]),
  )
  const selected = Object.entries(limits).filter(([, v]) => v !== '')
  const allocated = selected.reduce((sum, [, val]) => sum + cents(Number(val)), 0)
  const valid = (v: string) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= 10000000
  const total = valid(amount) ? cents(Number(amount)) : 0,
    left = (total - allocated) / 100
  function usePlan(value: number, parts: Record<string, number>) {
    setAmount(String(value))
    setLimits(fromPlan(parts))
    setError('')
  }
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !isAdmin || conflict || discard || query.isPending || query.isError) return
    if (!valid(amount) || selected.some(([, v]) => !valid(v))) {
      setError('预算须大于 0 且不超过 1000 万元，最多两位小数。无需单列的分类请留空。')
      return
    }
    if (left < 0) {
      setError('请减少分类额度，或调高月度总预算。')
      return
    }
    setBusy(true)
    setError('')
    try {
      await request('/budgets/' + data.month, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
        body: JSON.stringify({
          amount: Number(amount),
          version,
          limits: Object.fromEntries(selected.map(([k, v]) => [k, Number(v)])),
        }),
      })
      await Promise.all(
        ['summary', 'comparison', 'annual'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      )
      toast.success('已保存' + monthLabel(data.month!) + '预算')
      onClose()
    } catch (err) {
      setError((err as Error).message)
      if (err instanceof ApiError && err.status === 409) setConflict(true)
    } finally {
      setBusy(false)
    }
  }
  async function reload() {
    setBusy(true)
    try {
      const fresh = await request<Summary>('/summary?month=' + data.month)
      if (fresh.month !== data.month) throw Error('该月份已没有账单，请关闭窗口并刷新。')
      usePlan(fresh.budget!, fresh.budget_limits)
      setVersion(fresh.budget_version)
      setConflict(false)
      await qc.invalidateQueries({ queryKey: ['summary'] })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || busy) return
        if (dirty) setDiscard(true)
        else onClose()
      }}
    >
      <DialogContent className="plan-dialog">
        <DialogHeader>
          <DialogTitle>分配月度预算</DialogTitle>
          <DialogDescription>
            {monthLabel(data.month!)} · 本月已支出 {money(data.metrics.expense)}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} aria-busy={busy} noValidate>
          <div className="plan-fields">
            <AdminSessionNotice />
            <fieldset disabled={busy || discard}>
              <div className="plan-line">
                <label htmlFor="budget-amount">月度总预算（元）</label>
                {data.previous_plan && (
                  <button
                    type="button"
                    className="atlas-link"
                    onClick={() => usePlan(data.previous_plan!.amount, data.previous_plan!.limits)}
                  >
                    <Copy size={13} />
                    沿用上月
                  </button>
                )}
              </div>
              <Input
                id="budget-amount"
                name="budget"
                type="number"
                min=".01"
                step=".01"
                max="10000000"
                inputMode="decimal"
                required
                autoComplete="off"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value)
                  setError('')
                }}
              />
              <div className="plan-tape" aria-hidden="true">
                {selected.map(([name, val]) => (
                  <i
                    key={name}
                    style={{
                      background: categoryColor(name),
                      width:
                        (Math.max(0, cents(Number(val))) / Math.max(total, allocated, 1)) * 100 +
                        '%',
                    }}
                  />
                ))}
              </div>
              <div className="plan-line" aria-live="polite">
                <span>已分配 {money(allocated / 100)}</span>
                <span className={left < 0 ? 'expense' : ''}>
                  {left < 0 ? '超出总额' : '未分配'} {money(Math.abs(left))}
                </span>
              </div>
              <h3>分类额度</h3>
              <p>留空的分类只计入总预算。</p>
              {query.isPending ? (
                <Loading />
              ) : query.isError ? (
                <ErrorState error={query.error} retry={() => query.refetch()} />
              ) : (
                names.map((name) => {
                  const spent = data.categories.find((c) => c.name === name)?.amount || 0
                  const value = Object.hasOwn(limits, name) ? limits[name] : ''
                  const over = valid(value) && spent > Number(value)
                  return (
                    <label className="plan-field" key={name}>
                      <span>
                        <i style={{ background: categoryColor(name) }} />
                        {name}
                      </span>
                      <small className={over ? 'expense' : ''}>
                        {over ? '已超 ' + money(spent - Number(value)) : '已用 ' + money(spent)}
                      </small>
                      <Input
                        aria-label={name + '预算（元）'}
                        placeholder="不限"
                        type="number"
                        min=".01"
                        step=".01"
                        inputMode="decimal"
                        value={value}
                        onChange={(e) => {
                          setLimits({ ...limits, [name]: e.target.value })
                          setError('')
                        }}
                      />
                    </label>
                  )
                })
              )}
              {authRequired && (
                <label className="field-label">
                  管理令牌
                  <Input
                    type="password"
                    autoComplete="off"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </label>
              )}
            </fieldset>
          </div>
          {error && (
            <div className="form-error" role="alert">
              {error}{' '}
              {conflict && (
                <Button type="button" variant="outline" disabled={busy} onClick={reload}>
                  放弃草稿并重新读取
                </Button>
              )}
            </div>
          )}
          <DialogFooter>
            {discard ? (
              <>
                <Button type="button" variant="outline" onClick={() => setDiscard(false)}>
                  继续编辑
                </Button>
                <Button type="button" onClick={onClose}>
                  放弃修改
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => usePlan(3000, {})}
                >
                  <Undo2 size={14} />
                  重置为默认值
                </Button>
                <Button
                  type="submit"
                  disabled={busy || !isAdmin || conflict || !query.data || (authRequired && !token)}
                >
                  {busy && <Loader2 size={14} className="animate-spin" />}保存预算
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
