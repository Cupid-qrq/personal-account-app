import { useState, useRef, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet'
import { request } from '@/lib/api'
import { money, hasNote, categoryPath } from '@/lib/format'
import { TransactionEditor } from './transaction-editor'
import { useIdentity } from '@/lib/auth'
import { AdminSessionNotice } from './account-menu'
import { CategoryIcon } from './shared'
import type { ImportPreview, Transaction } from '@/lib/types'

function RemoveEntry({
  row,
  onClose,
  authRequired,
}: {
  row: Transaction
  onClose: () => void
  authRequired: boolean
}) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const qc = useQueryClient()
  async function remove() {
    if (busy) return
    setBusy(true)
    try {
      const saved = await request<{ warning?: string }>(
        '/transactions/' + encodeURIComponent(row.id) + '/remove',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
          body: JSON.stringify({ revision: row.revision }),
        },
      )
      await qc.invalidateQueries()
      if (saved.warning) toast.warning(saved.warning)
      else toast.success('账单已移除，可在数据管理中恢复历史版本')
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return confirm ? (
    <div className="remove-entry" role="alert">
      <strong>
        移除这笔{row.type} {money(row.amount)}？
      </strong>
      <p>本月与年度统计将同步更新，原始文件和历史快照会保留。</p>
      {authRequired && (
        <Input
          type="password"
          aria-label="管理令牌"
          placeholder="管理令牌"
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      )}
      {error && <p className="form-error">{error}</p>}
      <div>
        <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
          保留账单
        </Button>
        <Button variant="destructive" disabled={busy || (authRequired && !token)} onClick={remove}>
          确认移除
        </Button>
      </div>
    </div>
  ) : (
    <Button variant="ghost" className="remove-trigger" onClick={() => setConfirm(true)}>
      移除账单
    </Button>
  )
}

export function TransactionDetail({
  row,
  onRepeat,
  sequence,
  onStep,
  onClose,
  authRequired,
}: {
  row: Transaction | null
  onRepeat: (row: Transaction) => void
  sequence: Transaction[]
  onStep: (row: Transaction) => void
  onClose: () => void
  authRequired: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState('')
  const current = row ? sequence.findIndex((item) => item.id === row.id) : -1
  const reading = !!row && !editing && current >= 0 && sequence.length > 1
  useEffect(() => {
    if (!reading) return
    function step(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[role=alert]'))
      )
        return
      const index = e.key === 'ArrowLeft' ? current - 1 : e.key === 'ArrowRight' ? current + 1 : -1
      if (sequence[index]) {
        e.preventDefault()
        onStep(sequence[index])
      }
    }
    document.addEventListener('keydown', step)
    return () => document.removeEventListener('keydown', step)
  }, [reading, current, sequence, onStep])
  const { isAdmin } = useIdentity()
  const closeRequest = useRef<(() => void) | null>(null)
  const returnFocus = useRef(document.activeElement as HTMLElement | null)
  const editButton = useRef<HTMLButtonElement>(null)
  function cancelEditing() {
    setEditing(false)
    requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }))
  }
  return (
    <Sheet
      open={!!row}
      onOpenChange={(open) => {
        if (!open) {
          if (editing) closeRequest.current?.()
          else onClose()
        }
      }}
    >
      <SheetContent
        className={`detail-sheet ${editing ? 'is-editing' : ''}`}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = returnFocus.current?.isConnected
            ? returnFocus.current
            : document.getElementById('page-title')
          target?.focus({ preventScroll: true })
        }}
      >
        <SheetHeader>
          <SheetTitle>{editing ? '编辑账单' : '账单详情'}</SheetTitle>
          <SheetDescription>
            {editing
              ? '核对修改后保存，历史版本会保留。'
              : row?.date.slice(0, 10).replaceAll('-', ' / ')}
          </SheetDescription>
        </SheetHeader>
        {row && editing ? (
          <TransactionEditor
            row={row}
            authRequired={authRequired}
            onCancel={cancelEditing}
            onSaved={onClose}
            closeRequest={closeRequest}
          />
        ) : (
          row && (
            <>
              {reading && (
                <div className="detail-pager">
                  <button
                    type="button"
                    disabled={!current}
                    aria-label="上一笔账单"
                    onClick={() => onStep(sequence[current - 1])}
                  >
                    <ChevronLeft size={15} />
                    上一笔
                  </button>
                  <span aria-live="polite">
                    {current + 1} / {sequence.length}
                  </span>
                  <button
                    type="button"
                    disabled={current >= sequence.length - 1}
                    aria-label="下一笔账单"
                    onClick={() => onStep(sequence[current + 1])}
                  >
                    下一笔
                    <ChevronRight size={15} />
                  </button>
                </div>
              )}
              <div key={row.id} className="detail-body">
                <CategoryIcon
                  name={row.category}
                  subcategory={row.subcategory}
                  income={row.type === '收入'}
                />
                <h2>{hasNote(row.note) ? row.note : categoryPath(row)}</h2>
                <div className={`detail-amount ${row.type === '收入' ? 'good' : ''}`}>
                  {row.type === '收入' ? '+' : '−'}
                  {money(row.amount)}
                </div>
                <span className="category-tag">{row.type}</span>
                <dl>
                  {[
                    ['记账时间', row.date],
                    ...(hasNote(row.note) ? [['分类', categoryPath(row)]] : []),
                    ...(row.account ? [['账户', row.account]] : []),
                    ['账本', row.book || '未提供'],
                    ['币种', row.currency || 'CNY'],
                    ...(row.tags ? [['标签', row.tags]] : []),
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                  <div>
                    <dt>账单 ID</dt>
                    <dd>
                      <button
                        className="copy-entry"
                        title="复制账单 ID"
                        aria-label="复制账单 ID"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(row.id)
                            setCopied(row.id)
                            toast.success('已复制账单 ID')
                          } catch {
                            toast.error('复制未成功，可手动选中账单 ID')
                          }
                        }}
                      >
                        {row.id}
                        {copied === row.id ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="quiet-note">
                  {isAdmin ? '修改记录保存在数据管理的历史版本中。' : '家人身份 · 只读'}
                </p>
                {isAdmin && (
                  <div className="detail-actions">
                    <Button ref={editButton} onClick={() => setEditing(true)}>
                      编辑这笔账单
                    </Button>
                    <Button variant="outline" onClick={() => onRepeat(row)}>
                      再记一笔
                    </Button>
                  </div>
                )}
                {isAdmin && <RemoveEntry row={row} onClose={onClose} authRequired={authRequired} />}
              </div>
            </>
          )
        )}
      </SheetContent>
    </Sheet>
  )
}
function TokenField({ value, setValue }: { value: string; setValue: (value: string) => void }) {
  return (
    <div className="token-field">
      <label className="field-label" htmlFor="admin-token">
        管理令牌
      </label>
      <Input
        id="admin-token"
        name="admin-token"
        type="password"
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        spellCheck={false}
        placeholder="输入服务器配置的管理令牌…"
      />
      <p className="field-hint">仅用于本次操作，不保存在浏览器。</p>
    </div>
  )
}
function importFileError(file?: File) {
  if (!file) return ''
  if (!/\.(csv|xlsx|xls)$/i.test(file.name)) return '请选择 CSV、XLSX 或 XLS 格式的账单。'
  if (file.size > 10 * 1024 * 1024) return '文件超过 10 MB，请分批导入。'
  return ''
}
export function ImportDialog({
  authRequired,
  onClose,
  initialFile,
  initialSource,
}: {
  authRequired: boolean
  onClose: () => void
  initialFile?: File
  initialSource?: string
}) {
  const { isAdmin } = useIdentity()
  const [file, setFile] = useState<File | null>(
      importFileError(initialFile) ? null : initialFile || null,
    ),
    [source, setSource] = useState(initialSource),
    [preview, setPreview] = useState<ImportPreview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(importFileError(initialFile)),
    [token, setToken] = useState(''),
    [done, setDone] = useState<{
      new_rows: number
      updated_rows: number
      unchanged_rows: number
      warning?: string
    } | null>(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    qc = useQueryClient()
  function selectFile(next: File | undefined) {
    if (busy || !next) return
    const issue = importFileError(next)
    setError(issue)
    setPreview(null)
    setSource(undefined)
    setFile(issue ? null : next)
  }
  async function submit(commit = false) {
    if ((!file && !source) || !isAdmin || busy) return
    setBusy(true)
    setError('')
    const body = new FormData()
    if (file) body.append('file', file)
    else if (source) {
      body.append('source', source)
      if (commit && preview) body.append('sha256', preview.sha256)
    }
    try {
      if (commit) {
        const result = await request<NonNullable<typeof done>>('/import', {
          method: 'POST',
          headers: { 'X-Admin-Token': token, 'X-Ledger-Revision': preview?.revision || '' },
          body,
        })
        await qc.invalidateQueries()
        setDone(result)
        toast.success('账单导入成功')
        if (result.warning) toast.warning(result.warning)
      } else
        setPreview(
          await request<ImportPreview>('/import/preview', {
            method: 'POST',
            headers: { 'X-Admin-Token': token },
            body,
          }),
        )
    } catch (err) {
      setError((err as Error).message)
      if (commit) setPreview(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="import-dialog" aria-busy={busy} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{done !== null ? '账本已更新' : '导入生活账单'}</DialogTitle>
          <DialogDescription>
            {done !== null
              ? '分析页面已刷新，可以继续查看最新数据。'
              : '先预览，确认后写入。支持 CSV、XLSX 和 XLS，最大 10 MB。'}
          </DialogDescription>
        </DialogHeader>
        <AdminSessionNotice />
        {done !== null ? (
          <>
            <div className="import-success">
              <CheckCircle2 size={42} />
              <strong>
                新增 {done.new_rows} 笔，更新 {done.updated_rows} 笔
              </strong>
              <p>
                {done.unchanged_rows} 笔保持不变。
                {done.warning || '已保留原始文件，并按月份整理归档。'}
              </p>
            </div>
            <Button onClick={onClose}>
              回到账本 <ArrowRight size={15} />
            </Button>
          </>
        ) : (
          <>
            <div className="import-steps" aria-label="导入步骤">
              <span className="active">1 选择文件</span>
              <i />
              <span className={preview ? 'active' : ''}>2 预览校验</span>
              <i />
              <span>3 确认导入</span>
            </div>
            <input
              ref={input}
              name="ledger-file"
              type="file"
              accept=".csv,.xlsx,.xls"
              className="sr-only"
              tabIndex={-1}
              aria-label="账单文件"
              disabled={busy}
              onChange={(e) => {
                selectFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <button
              type="button"
              className={`dropzone ${dragging ? 'dragging' : ''}`}
              disabled={busy}
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                if (e.dataTransfer.files.length === 1) selectFile(e.dataTransfer.files[0])
                else setError('请一次拖入一份账单。')
              }}
            >
              {file || source ? <FileSpreadsheet size={28} /> : <Upload size={28} />}
              <strong>{file?.name || source || '选择文件，或拖到这里'}</strong>
              <span>
                {file
                  ? `${(file.size / 1024).toFixed(1)} KB · 点击更换文件`
                  : source
                    ? '来源目录中的文件 · 点击更换文件'
                    : '从记账软件导出的原始账单'}
              </span>
            </button>
            {authRequired && <TokenField value={token} setValue={setToken} />}{' '}
            {preview && (
              <div className="import-preview" aria-live="polite">
                <div className={`validation-result ${preview.valid ? 'good' : 'warm'}`}>
                  {preview.valid ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
                  <strong>
                    {preview.valid
                      ? '校验通过，可以导入'
                      : `发现 ${preview.issue_count} 行问题，请修正文件`}
                  </strong>
                </div>
                <div className="preview-counts">
                  <div>
                    <b>{preview.new_rows}</b>
                    <span>新增记录</span>
                  </div>
                  <div>
                    <b>{preview.updated_rows}</b>
                    <span>内容变更</span>
                  </div>
                  <div>
                    <b>{preview.unchanged_rows}</b>
                    <span>保持不变</span>
                  </div>
                </div>
                {preview.valid ? (
                  <>
                    <p>覆盖月份：{preview.months.join('、')}</p>
                    {preview.future_rows > 0 && (
                      <p className="field-hint">
                        有 {preview.future_rows} 笔日期晚于今天，将按原日期归入对应年月。
                      </p>
                    )}
                    {preview.retained_tags > 0 && (
                      <p className="field-hint">
                        保留 {preview.retained_tags} 笔本地标签，来源中的空标签不会覆盖它们。
                      </p>
                    )}
                    <p className="field-hint">
                      {preview.matched_source
                        ? '这份来源已导入过。将保留当前账本及后续人工修改。'
                        : '确认后会按本次内容更新已有 ID。请核对变更明细。'}
                    </p>
                    {preview.duplicate_rows > 0 && (
                      <p className="field-hint">
                        文件内 {preview.duplicate_rows} 条重复 ID 已合并，取最后一行。
                      </p>
                    )}
                    {preview.changes.length > 0 && (
                      <details className="import-diff">
                        <summary>查看 {preview.updated_rows} 笔变更的前后差异</summary>
                        <div>
                          {preview.changes.map((change) => (
                            <section className="diff-record" key={change.id}>
                              <p>
                                记录 <code>{change.id}</code>
                              </p>
                              <dl>
                                {change.fields.map((field) => (
                                  <div key={field.field}>
                                    <dt>{field.field}</dt>
                                    <dd>
                                      <span className="diff-before">
                                        <span className="sr-only">原值：</span>
                                        {field.before || '空'}
                                      </span>
                                      <ArrowRight size={12} aria-hidden="true" />
                                      <span className="diff-after">
                                        <span className="sr-only">新值：</span>
                                        {field.after || '空'}
                                      </span>
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </section>
                          ))}
                        </div>
                        {preview.changes_truncated && (
                          <p className="field-hint">
                            为便于阅读，显示前 20 笔变更。其余变更也会应用。
                          </p>
                        )}
                      </details>
                    )}
                  </>
                ) : (
                  <ul className="import-issues">
                    {preview.issues.map((issue) => (
                      <li key={issue.row}>
                        第 {issue.row} 行：{issue.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                取消
              </Button>
              <Button
                disabled={
                  (!file && !source) ||
                  busy ||
                  !isAdmin ||
                  (authRequired && !token) ||
                  (preview !== null && !preview.valid)
                }
                onClick={() => submit(!!preview)}
              >
                {busy ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    正在{preview ? '导入' : '校验'}…
                  </>
                ) : preview ? (
                  '确认导入账单'
                ) : (
                  '预览并校验'
                )}
                {!busy && <ArrowRight size={15} />}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
