import { CalculatorIcon } from 'lucide-react'
import { Calculator } from './calculator'
import { useState, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Choice, Loading, ErrorState } from './shared'
import { request, ApiError } from '@/lib/api'
import { hasNote, exportCsv, localDate } from '@/lib/format'
import type { Transaction } from '@/lib/types'
import { useIdentity } from '@/lib/auth'
import { AdminSessionNotice } from './account-menu'

export function TransactionEditor({
  row,
  creating = false,
  recent = [],
  authRequired,
  onCancel,
  onSaved,
  closeRequest,
}: {
  row: Transaction
  creating?: boolean
  recent?: Transaction[]
  authRequired: boolean
  onCancel: () => void
  onSaved: (month: string) => void
  closeRequest: { current: (() => void) | null }
}) {
  const [baseline, setBaseline] = useState(row)
  const { isAdmin } = useIdentity()
  const toForm = (row: Transaction) => ({
    date: row.date.slice(0, 10),
    type: row.type,
    amount: creating && !row.amount ? '' : String(row.amount),
    category: row.category,
    subcategory: row.type === '收入' ? '' : row.subcategory || '未分类',
    note: hasNote(row.note) ? row.note : '',
    account: row.account || '',
    book: row.book || '',
    tags: row.tags || '',
  })
  const initial = toForm(baseline)
  const [form, setForm] = useState(initial)
  const [clock, setClock] = useState(row.date.slice(11, 16))
  const [custom, setCustom] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [latest, setLatest] = useState<Transaction | null>(null)
  const [amountError, setAmountError] = useState('')
  const [token, setToken] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [calculating, setCalculating] = useState(false)
  const [discard, setDiscard] = useState(false)
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['categories'],
    queryFn: () => request<{ expense: Record<string, string[]>; income: string[] }>('/categories'),
  })
  const dirty =
    JSON.stringify(form) !== JSON.stringify(initial) ||
    (creating && clock !== row.date.slice(11, 16))
  useEffect(() => {
    closeRequest.current = () => {
      if (calculating) {
        setCalculating(false)
        return
      }
      if (!busy) {
        if (dirty) setDiscard(true)
        else onCancel()
      }
    }
    return () => {
      closeRequest.current = null
    }
  }, [closeRequest, busy, dirty, onCancel, calculating])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const field = (key: keyof typeof form, value: string) =>
    setForm((old) => ({ ...old, [key]: value }))
  async function readLatest() {
    setBusy(true)
    try {
      if (creating) {
        const current = await request<{ revision: string }>('/summary')
        setBaseline((old) => ({ ...old, revision: current.revision }))
        setConflict(false)
        setError('账本已刷新，草稿仍保留。请确认没有重复入账后再保存。')
        return
      }
      setLatest(await request<Transaction>(`/transactions/${encodeURIComponent(row.id)}`))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function rebaseDraft() {
    if (!latest) return
    const current = toForm(latest)
    for (const key of Object.keys(form) as (keyof typeof form)[]) {
      if (form[key] !== initial[key]) current[key] = form[key]
    }
    // Type/category/subcategory form a single dependent selection.
    if (
      form.type !== initial.type ||
      form.category !== initial.category ||
      form.subcategory !== initial.subcategory
    ) {
      current.type = form.type
      current.category = form.category
      current.subcategory = form.subcategory
    }
    setBaseline(latest)
    setForm(current)
    setConflict(false)
    setLatest(null)
    setError('')
  }
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy || conflict || !isAdmin || discard || calculating) return
    if (
      !/^\d+(\.\d{1,2})?$/.test(form.amount) ||
      Number(form.amount) <= 0 ||
      Number(form.amount) > 10000000
    ) {
      setAmountError('金额须大于 0、不超过 1000 万元，最多保留两位小数。')
      document.getElementById('edit-amount')?.focus()
      return
    }
    setBusy(true)
    setError('')
    setAmountError('')
    try {
      const saved = await request<{ warning?: string }>(
        creating ? '/transactions' : `/transactions/${encodeURIComponent(row.id)}`,
        {
          method: creating ? 'POST' : 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
          body: JSON.stringify({
            ...form,
            revision: baseline.revision,
            custom_category: custom,
            ...(creating ? { time: clock } : {}),
          }),
        },
      )
      await qc.invalidateQueries()
      if (saved.warning) toast.warning(saved.warning)
      else
        toast.success(creating ? '已记入 ' + form.date.slice(0, 7) : '账单已保存，修改记录已保留')
      onSaved(form.date.slice(0, 7))
    } catch (err) {
      setError((err as Error).message)
      if (err instanceof ApiError && err.status === 409) {
        setConflict(true)
        setLatest(null)
        if (!creating) await readLatest()
      }
      await qc.invalidateQueries()
    } finally {
      setBusy(false)
    }
  }
  if (query.isPending) return <Loading />
  if (query.isError) return <ErrorState error={query.error} retry={() => query.refetch()} />
  const primary = form.type === '收入' ? query.data.income : Object.keys(query.data.expense)
  const shortcuts = recent
    .filter((r) => r.type === form.type && primary.includes(r.category))
    .filter(
      (r, i, all) =>
        all.findIndex((a) => a.category === r.category && a.subcategory === r.subcategory) === i,
    )
    .slice(0, 4)
  return (
    <form className="transaction-editor" onSubmit={save} aria-busy={busy}>
      <div className="editor-scroll">
        <AdminSessionNotice />
        {!creating && <p className="quiet-note">保存后自动更新统计。原始 ID 与来源文件保留。</p>}
        <fieldset disabled={busy}>
          <div className="entry-switch" aria-label="编辑收支类型" role="group">
            {['支出', '收入'].map((type) => (
              <button
                type="button"
                key={type}
                aria-pressed={type === form.type}
                onClick={() => {
                  if (type === form.type) return
                  setCustom(false)
                  setForm((old) => ({
                    ...old,
                    type,
                    category: type === '收入' ? '其它' : '餐饮',
                    subcategory: type === '收入' ? '' : '未分类',
                  }))
                }}
              >
                {type}
              </button>
            ))}
          </div>
          <div className="amount-head">
            <label className="field-label" htmlFor="edit-amount">
              金额（元）
            </label>
            <button
              type="button"
              className="atlas-link"
              aria-expanded={calculating}
              onClick={() => setCalculating(!calculating)}
            >
              <CalculatorIcon size={15} />
              {calculating ? '收起计算器' : '计算器'}
            </button>
          </div>
          <Input
            id="edit-amount"
            placeholder="0.00"
            className="entry-money"
            required
            inputMode="decimal"
            aria-invalid={!!amountError}
            aria-describedby={amountError ? 'edit-amount-error' : undefined}
            value={form.amount}
            readOnly={calculating}
            onChange={(e) => {
              setAmountError('')
              field('amount', e.target.value)
            }}
          />
          {amountError && (
            <p id="edit-amount-error" className="form-error" role="alert">
              {amountError}
            </p>
          )}

          {calculating && (
            <Calculator
              initial={form.amount}
              close={() => setCalculating(false)}
              apply={(value) => {
                field('amount', value)
                setAmountError('')
                setCalculating(false)
                requestAnimationFrame(() => document.getElementById('edit-amount')?.focus())
              }}
            />
          )}
          {creating && shortcuts.length > 0 && (
            <div className="quick-classes" role="group" aria-label="近期使用的分类">
              <span>近期</span>
              {shortcuts.map((r) => {
                const sub = form.type === '收入' ? '' : r.subcategory || '未分类'
                return (
                  <button
                    type="button"
                    key={r.id}
                    title={r.category + (sub ? ' / ' + sub : '')}
                    aria-pressed={
                      !custom && form.category === r.category && form.subcategory === sub
                    }
                    onClick={() => {
                      setCustom(false)
                      setForm((old) => ({ ...old, category: r.category, subcategory: sub }))
                    }}
                  >
                    {sub && sub !== '未分类' ? sub : r.category}
                  </button>
                )
              })}
            </div>
          )}
          <div className={creating ? 'entry-date-time' : ''}>
            <div>
              <label className="field-label" htmlFor="edit-date">
                记账日期
              </label>
              <Input
                id="edit-date"
                type="date"
                required
                min="1900-01-01"
                max="2099-12-31"
                value={form.date}
                onChange={(e) => field('date', e.target.value)}
              />
            </div>
            {creating && (
              <div>
                <label className="field-label" htmlFor="entry-time">
                  时间
                </label>
                <Input
                  type="time"
                  id="entry-time"
                  value={clock}
                  required
                  onChange={(e) => setClock(e.target.value)}
                />
              </div>
            )}
          </div>
          {form.date > localDate() && (
            <p className="field-hint">日期晚于今天，将归入 {form.date.slice(0, 7)}。</p>
          )}
          <div className="classification-option">
            <span className="field-label">一级分类</span>
            <button
              type="button"
              className="text-link"
              onClick={() => {
                setCustom(!custom)
                setForm((old) => ({
                  ...old,
                  category: custom ? primary[0] : '',
                  subcategory: custom && old.type === '支出' ? '未分类' : '',
                }))
              }}
            >
              {custom ? '选择已有分类' : '自定义分类'}
            </button>
          </div>
          {custom ? (
            <Input
              aria-label="自定义一级分类"
              placeholder="输入一级分类名称"
              required
              maxLength={50}
              value={form.category}
              onChange={(e) => field('category', e.target.value)}
            />
          ) : (
            <Choice
              label="编辑一级分类"
              value={form.category}
              items={primary.map((value) => ({ value, label: value }))}
              onChange={(category) =>
                setForm((old) => ({
                  ...old,
                  category,
                  subcategory: old.type === '收入' ? '' : '未分类',
                }))
              }
            />
          )}
          {form.type === '支出' && (
            <>
              <span className="field-label">二级分类</span>
              {custom ? (
                <Input
                  aria-label="自定义二级分类"
                  placeholder="可留空"
                  maxLength={50}
                  value={form.subcategory}
                  onChange={(e) => field('subcategory', e.target.value)}
                />
              ) : (
                <Choice
                  label="编辑二级分类"
                  value={form.subcategory}
                  items={[...new Set([...(query.data.expense[form.category] || []), '未分类'])].map(
                    (value) => ({
                      value,
                      label: value,
                    }),
                  )}
                  onChange={(v) => field('subcategory', v)}
                />
              )}
            </>
          )}
          <label className="field-label" htmlFor="edit-note">
            备注
          </label>
          <textarea
            id="edit-note"
            rows={3}
            maxLength={800}
            value={form.note}
            onChange={(e) => field('note', e.target.value)}
            placeholder="可留空"
          />
          <details className="editor-extra">
            <summary>账户、账本与标签</summary>
            {(['account', 'book', 'tags'] as const).map((key, i) => (
              <label className="field-label" key={key}>
                {['账户', '账本', '标签'][i]}
                <Input
                  maxLength={key === 'tags' ? 200 : 100}
                  value={form[key]}
                  onChange={(e) => field(key, e.target.value)}
                />
              </label>
            ))}
          </details>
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
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {conflict && (
          <section className="conflict-panel" aria-label="核对最新账单">
            <h3>账本已有更新，你的草稿已保留</h3>
            {latest ? (
              <>
                <p>以下为服务器上的最新内容。核对后，可保留你改动的字段并再次保存。</p>
                <dl>
                  {Object.entries(toForm(latest)).map(([key, value]) => (
                    <div key={key}>
                      <dt>
                        {
                          (
                            {
                              date: '日期',
                              type: '收支',
                              amount: '金额',
                              category: '分类',
                              subcategory: '二级分类',
                              note: '备注',
                              account: '账户',
                              book: '账本',
                              tags: '标签',
                            } as Record<string, string>
                          )[key]
                        }
                      </dt>
                      <dd>{value || '空'}</dd>
                    </div>
                  ))}
                </dl>
                <Button type="button" variant="outline" onClick={rebaseDraft}>
                  已核对，保留我的修改
                </Button>
              </>
            ) : (
              <Button type="button" variant="outline" disabled={busy} onClick={readLatest}>
                重新读取最新记录
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => exportCsv([{ ...form, ID: row.id }], '未保存的账单草稿.csv')}
            >
              下载当前草稿
            </Button>
          </section>
        )}
      </div>
      {discard && (
        <div className="discard-confirm" role="alert">
          <p>尚有未保存的修改。</p>
          <Button type="button" variant="outline" onClick={() => setDiscard(false)}>
            继续编辑
          </Button>
          <Button type="button" onClick={onCancel}>
            放弃修改
          </Button>
        </div>
      )}
      {!discard && (
        <div className="editor-actions">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (dirty && !discard) setDiscard(true)
              else onCancel()
            }}
          >
            {creating ? '取消' : '取消编辑'}
          </Button>
          <Button
            type="submit"
            disabled={
              calculating ||
              busy ||
              !isAdmin ||
              (!dirty && !(creating && row.amount > 0)) ||
              conflict ||
              (authRequired && !token)
            }
          >
            {busy ? '保存中…' : creating ? '保存账单' : '保存修改'}
          </Button>
        </div>
      )}
    </form>
  )
}
