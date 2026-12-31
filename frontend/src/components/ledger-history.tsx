import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from './ui/button'
import { Input } from './ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from './ui/dialog'
import { Loading, ErrorState } from './shared'
import { request } from '@/lib/api'
import { exportCsv } from '@/lib/format'

type Change = {
  id: string
  action: string
  fields: { field: string; before: string; after: string }[]
}
type Version = {
  revision: string
  parent: string | null
  created_at: string
  kind: string
  label: string
  changed_rows: number
}
export function LedgerHistory({ authRequired }: { authRequired: boolean }) {
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const query = useQuery({
    queryKey: ['history', page, search],
    queryFn: ({ signal }) =>
      request<{ revision: string; versions: Version[]; has_more: boolean }>(
        `/history?${new URLSearchParams({ limit: '5', offset: String(page * 5), query: search })}`,
        { signal },
      ),
  })
  const [selected, setSelected] = useState<Version | null>(null),
    [error, setError] = useState('')
  const [busy, setBusy] = useState(false),
    [token, setToken] = useState('')
  const qc = useQueryClient()
  const preview = useQuery({
    queryKey: ['restore-preview', selected?.revision],
    enabled: !!selected,
    staleTime: 0,
    queryFn: () =>
      request<{ revision: string; rows: number; changes: Change[] }>(
        `/history/${selected!.revision}/preview`,
      ),
  })
  async function downloadDiff(version: Version) {
    try {
      const result = await request<{ changes: Change[] }>(`/history/${version.revision}/changes`)
      if (!result.changes.length) {
        toast.info('初始快照没有变更记录')
        return
      }
      exportCsv(
        result.changes.flatMap((c) =>
          c.fields.map((f) => ({
            ID: c.id,
            操作: c.action,
            字段: f.field,
            修改前: f.before,
            修改后: f.after,
          })),
        ),
        `账单变更-${version.revision.slice(0, 8)}.csv`,
      )
    } catch (err) {
      toast.error((err as Error).message)
    }
  }
  async function restore() {
    if (!selected || !preview.data) return
    setBusy(true)
    setError('')
    try {
      await request(`/history/${selected.revision}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
        body: JSON.stringify({ revision: preview.data.revision }),
      })
      await qc.invalidateQueries()
      setSelected(null)
      setToken('')
      toast.success('账单已恢复，本次恢复也已保存为新快照')
    } catch (err) {
      setError((err as Error).message)
      await preview.refetch()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="paper-panel ledger-history">
      <div className="panel-heading">
        <div>
          <h2>修改与导入记录</h2>
          <p>每次保存保留账单快照，可查看完整差异或恢复。预算与手记独立保存。</p>
        </div>
        <Button asChild variant="outline">
          <a href="/api/export/ledger.csv" download>
            下载完整账单 CSV
          </a>
        </Button>
      </div>
      <form
        className="history-search"
        onSubmit={(event) => {
          event.preventDefault()
          setSearch(draft.trim())
          setPage(0)
        }}
      >
        <Input
          aria-label="搜索修改记录"
          placeholder="按记录名称或日期查找"
          value={draft}
          maxLength={100}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button variant="outline" type="submit">
          查找
        </Button>
        {search && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSearch('')
              setDraft('')
              setPage(0)
            }}
          >
            清除
          </Button>
        )}
      </form>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : query.data.versions.length ? (
        <ol className="version-list">
          {query.data.versions.map((v) => (
            <li key={v.revision}>
              <div>
                <strong>{v.label}</strong>
                <small>
                  {new Intl.DateTimeFormat('zh-CN', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(new Date(v.created_at))}{' '}
                  · {v.changed_rows} 笔变更 {v.revision === query.data.revision && ' · 当前版本'}
                </small>
              </div>
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!v.changed_rows}
                  onClick={() => downloadDiff(v)}
                >
                  导出差异
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={v.revision === query.data.revision}
                  onClick={() => {
                    setError('')
                    setToken('')
                    setSelected(v)
                  }}
                >
                  预览恢复
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="quiet-note">
          {search || page
            ? '没有匹配的记录，可清除条件或返回上一页。'
            : '第一次编辑或导入时会自动保留初始快照，随后在这里显示修改历史。'}
        </p>
      )}
      {(page > 0 || query.data?.has_more) && (
        <div className="pagination">
          <span>第 {page + 1} 页 · 每页 5 条</span>
          <div>
            <Button
              variant="outline"
              disabled={!page || query.isFetching}
              onClick={() => setPage((p) => p - 1)}
            >
              上一页
            </Button>
            <Button
              variant="outline"
              disabled={!query.data?.has_more || query.isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      )}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setSelected(null)
            setToken('')
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>恢复账单快照</DialogTitle>
            <DialogDescription>
              {selected?.label}。恢复会影响整个账本；预算和月度手记保持当前内容。
            </DialogDescription>
          </DialogHeader>
          {preview.isPending ? (
            <Loading />
          ) : preview.isError ? (
            <ErrorState error={preview.error} retry={() => preview.refetch()} />
          ) : (
            <>
              <p>
                恢复后共 {preview.data.rows} 笔账单，将改变 {preview.data.changes.length} 笔记录。
              </p>
              <div className="restore-preview">
                {preview.data.changes.slice(0, 12).map((c) => (
                  <div key={c.id}>
                    <b>
                      {c.action} · {c.id}
                    </b>
                    <p>
                      {c.fields
                        .map((f) => `${f.field}：${f.before || '空'} → ${f.after || '空'}`)
                        .join('；')}
                    </p>
                  </div>
                ))}
              </div>
              {preview.data.changes.length > 12 && <p className="field-hint">展示前 12 笔。</p>}
              {preview.data.changes.length > 0 && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    exportCsv(
                      preview.data.changes.flatMap((c) =>
                        c.fields.map((f) => ({
                          ID: c.id,
                          操作: c.action,
                          字段: f.field,
                          恢复前: f.before,
                          恢复后: f.after,
                        })),
                      ),
                      '恢复前完整差异.csv',
                    )
                  }
                >
                  下载恢复前完整差异
                </Button>
              )}
            </>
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
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setSelected(null)}>
              取消
            </Button>
            <Button
              disabled={
                busy ||
                !preview.data ||
                preview.isFetching ||
                preview.isError ||
                (authRequired && !token)
              }
              onClick={restore}
            >
              {busy ? '恢复中…' : '确认恢复账单'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
