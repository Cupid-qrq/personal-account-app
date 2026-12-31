import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { request, ApiError } from '@/lib/api'
import { categoryPath, hasNote, money } from '@/lib/format'
import { useIdentity } from '@/lib/auth'
import type { Transaction } from '@/lib/types'
import { Choice, ErrorState, Loading } from './shared'
import { Button } from './ui/button'
import { Input } from './ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog'
import { AdminSessionNotice } from './account-menu'

export default function ClassifyExpenses({
  rows,
  authRequired,
  close,
}: {
  rows: Transaction[]
  authRequired: boolean
  close: () => void
}) {
  const { isAdmin } = useIdentity()
  const qc = useQueryClient()
  const options = useQuery({
    queryKey: ['categories'],
    queryFn: ({ signal }) =>
      request<{ expense: Record<string, string[]>; income: string[] }>('/categories', { signal }),
  })
  const [ids, setIds] = useState<Set<string>>(() => new Set())
  const [category, setCategory] = useState(rows[0].category)
  const [sub, setSub] = useState('')
  const [page, setPage] = useState(0)
  const [preview, setPreview] = useState(false)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const children = options.data?.expense[category] || []
  const changed = rows.filter(
    (r) => ids.has(r.id) && (r.category !== category || r.subcategory !== sub),
  )
  const list = preview ? changed : rows
  const size = 15
  const visible = list.slice(page * size, (page + 1) * size)
  const amount = changed.reduce((sum, r) => sum + Math.round(r.amount * 100), 0) / 100
  const label = category + ' / ' + sub
  async function confirm() {
    if (!preview || !changed.length || busy || !isAdmin || stale) return
    setBusy(true)
    setError('')
    try {
      const response = await request<{ changed: number; warning?: string }>(
        '/transactions/classify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
          body: JSON.stringify({
            ids: changed.map((r) => r.id),
            revision: rows[0].revision,
            category,
            subcategory: sub,
          }),
        },
      )
      await qc.invalidateQueries()
      if (response.warning) toast.warning(response.warning)
      else toast.success('已整理 ' + response.changed + ' 笔支出，可在历史版本中查看差异')
      close()
    } catch (err) {
      setError((err as Error).message)
      if (err instanceof ApiError && err.status === 409) {
        setStale(true)
        await qc.invalidateQueries()
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent className="classify-dialog">
        <DialogHeader>
          <DialogTitle>{preview ? '核对分类变更' : '批量整理支出'}</DialogTitle>
          <DialogDescription>
            {preview
              ? '将 ' +
                changed.length +
                ' 笔支出归入「' +
                label +
                '」，金额合计 ' +
                money(amount) +
                '。仅修改分类。'
              : '当前范围共 ' + rows.length + ' 笔支出。勾选后指定新分类。'}
          </DialogDescription>
        </DialogHeader>
        <AdminSessionNotice />
        {options.isPending ? (
          <Loading />
        ) : options.isError ? (
          <ErrorState error={options.error} retry={() => options.refetch()} />
        ) : (
          <>
            {!preview && (
              <div className="bulk-picks">
                <label>
                  一级分类
                  <Choice
                    label="目标一级分类"
                    value={category}
                    items={Object.keys(options.data.expense).map((value) => ({
                      label: value,
                      value,
                    }))}
                    onChange={(value) => {
                      setCategory(value)
                      setSub('')
                    }}
                  />
                </label>
                <label>
                  二级分类
                  <Choice
                    label="目标二级分类"
                    value={sub ? 'sub:' + sub : 'choose'}
                    items={[
                      { label: '选择二级分类', value: 'choose' },
                      ...children.map((name) => ({ label: name, value: 'sub:' + name })),
                    ]}
                    onChange={(v) => setSub(v === 'choose' ? '' : v.slice(4))}
                  />
                </label>
              </div>
            )}
            <div className="bulk-heading">
              {preview ? (
                <span>
                  {ids.size > changed.length
                    ? '已略过 ' + (ids.size - changed.length) + ' 笔相同分类'
                    : '以下记录将写入同一历史版本'}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setIds(ids.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))
                  }
                >
                  {ids.size === rows.length ? '取消全选' : '全选全部 ' + rows.length + ' 笔支出'}
                </button>
              )}
              {list.length > size && (
                <span>
                  <button
                    type="button"
                    aria-label="上一组"
                    disabled={page === 0}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft size={15} />
                  </button>
                  {page + 1} / {Math.ceil(list.length / size)}
                  <button
                    type="button"
                    aria-label="下一组"
                    disabled={list.length <= (page + 1) * size}
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight size={15} />
                  </button>
                </span>
              )}
            </div>
            <div
              key={page + ':' + preview}
              className="bulk-list"
              tabIndex={0}
              role="region"
              aria-label={preview ? '待确认的支出' : '选择支出'}
            >
              {visible.map((r) => {
                const title = hasNote(r.note) ? r.note : categoryPath(r)
                const fields = (
                  <>
                    <span>
                      <strong>{title}</strong>
                      <small>
                        {r.date.slice(0, 16)} · {categoryPath(r)}
                      </small>
                    </span>
                    <b>{money(r.amount)}</b>
                  </>
                )
                return preview ? (
                  <div key={r.id}>{fields}</div>
                ) : (
                  <label key={r.id}>
                    <input
                      aria-label={'选择 ' + title + ' ' + r.date + ' ' + money(r.amount)}
                      type="checkbox"
                      checked={ids.has(r.id)}
                      onChange={(e) => {
                        const next = new Set(ids)
                        if (e.target.checked) next.add(r.id)
                        else next.delete(r.id)
                        setIds(next)
                      }}
                    />
                    {fields}
                  </label>
                )
              })}
            </div>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            {authRequired && preview && (
              <Input
                type="password"
                aria-label="管理令牌"
                placeholder="管理令牌"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            )}
            <DialogFooter>
              {preview ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setPage(0)
                      setPreview(false)
                      setError('')
                    }}
                    disabled={busy || stale}
                  >
                    返回修改
                  </Button>
                  {stale ? (
                    <Button type="button" onClick={close}>
                      关闭并重新选择
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={confirm}
                      aria-busy={busy}
                      disabled={busy || !isAdmin || (authRequired && !token)}
                    >
                      {busy ? '保存中…' : '确认修改 ' + changed.length + ' 笔'}
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <span>
                    {sub && ids.size && !changed.length ? '已是该分类' : '已选 ' + ids.size + ' 笔'}
                  </span>
                  <Button
                    type="button"
                    disabled={!sub || !changed.length || !isAdmin}
                    onClick={() => {
                      setPreview(true)
                      setPage(0)
                    }}
                  >
                    预览变更
                    <ArrowRight size={15} />
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
