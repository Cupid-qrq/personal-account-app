import { useQuery } from '@tanstack/react-query'
import {
  FileSpreadsheet,
  ShieldCheck,
  Upload,
  Copy,
  Check,
  Database,
  CalendarRange,
  Files,
  ArrowUpRight,
  Tags,
  ListFilter,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ErrorState, Loading } from '@/components/shared'
import { request } from '@/lib/api'
import type { DataRoom, OpenLedger } from '@/lib/types'
import { LedgerHistory } from '@/components/ledger-history'
import { useIdentity } from '@/lib/auth'
export default function DataPage({
  onImport,
  authRequired,
  onLedger,
  onYear,
}: {
  onLedger: OpenLedger
  onYear: (key: string) => void
  onImport: (file?: File, source?: string) => void
  authRequired: boolean
}) {
  const { isAdmin, identity } = useIdentity()
  const query = useQuery({
    queryKey: ['data-room', identity.role],
    queryFn: ({ signal }) => request<DataRoom>('/data-room', { signal }),
  })
  const [copied, setCopied] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [backupPath, setBackupPath] = useState('')
  async function saveBackup() {
    setBackingUp(true)
    try {
      const result = await request<{ path: string }>('/desktop/backup', { method: 'POST' })
      setBackupPath(result.path)
      toast.success('备份已保存并通过校验')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '备份失败，请重试。')
    } finally {
      setBackingUp(false)
    }
  }
  if (query.isPending) return <Loading />
  if (query.isError) return <ErrorState error={query.error} retry={() => query.refetch()} />
  const data = query.data,
    m = data.manifest
  const peak = Math.max(1, ...Object.values(m.month_counts ?? {}))
  return (
    <div className="data-content">
      <section
        className={'import-callout' + (dragging ? ' dragging' : '')}
        onDragOver={(event) => {
          event.preventDefault()
          if (event.dataTransfer.types.includes('Files')) {
            event.dataTransfer.dropEffect = 'copy'
            setDragging(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          if (event.dataTransfer.files.length === 1) onImport(event.dataTransfer.files[0])
          else toast.error('请一次拖入一份账单。')
        }}
      >
        <div className="file-illustration" aria-hidden="true">
          <FileSpreadsheet size={30} strokeWidth={1.3} />
          <span>CSV / XLSX</span>
        </div>
        <div>
          <h2>{dragging ? '松开文件，预览账单' : '导入钱迹账单'}</h2>
          <p>
            {isAdmin
              ? '拖入 CSV 或 Excel，核对新增和变更后按 ID 合并。'
              : '家人可以查看账本与导出报表，导入文件需要登录 Cupid。'}
          </p>
        </div>
        <Button onClick={() => onImport()}>
          <Upload size={16} />
          {isAdmin ? '导入新账单' : '登录 Cupid 并导入'}
        </Button>
      </section>
      <div className="data-metrics">
        {[
          [Database, '账单总数', m.rows || 0],
          [Files, '来源文件', m.source_count ?? m.source_files?.length ?? 0],
          [CalendarRange, '覆盖月份', m.months?.length || 0],
          [ShieldCheck, '重复 ID', data.duplicate_ids],
        ].map(([Icon, label, value]) => {
          const I = Icon as typeof Database
          return (
            <div key={String(label)}>
              <I size={17} />
              <span>{String(label)}</span>
              <strong>{String(value)}</strong>
            </div>
          )
        })}
      </div>
      {!!m.months?.length && (
        <section className="paper-panel archive-index">
          <div className="figure-heading">
            <h2>月度归档</h2>
            <span>
              {m.date_min?.slice(0, 10)} 至 {m.date_max?.slice(0, 10)}
            </span>
          </div>
          {[...new Set(m.months.map((k) => k.slice(0, 4)))].reverse().map((year) => (
            <div className="archive-year" key={year}>
              <button
                className="archive-heading"
                onClick={() => onYear(m.months!.filter((k) => k.startsWith(year)).at(-1)!)}
                aria-label={'查看' + year + '年度回顾'}
              >
                <span>
                  {year}
                  <ArrowUpRight size={14} />
                </span>
                <small>
                  {m
                    .months!.filter((k) => k.startsWith(year))
                    .reduce((sum, key) => sum + (m.month_counts?.[key] ?? 0), 0)}{' '}
                  笔
                </small>
              </button>
              <div>
                {m
                  .months!.filter((k) => k.startsWith(year))
                  .map((month) => (
                    <button key={month} onClick={() => onLedger({ month })}>
                      <b>{Number(month.slice(-2))} 月</b>
                      <small>{m.month_counts?.[month] ?? '—'} 笔</small>
                      <span className="archive-track">
                        <i style={{ width: ((m.month_counts?.[month] ?? 0) / peak) * 100 + '%' }} />
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          ))}
          <div className="archive-review">
            <button
              disabled={!data.uncategorized}
              onClick={() => onLedger({ scope: 'all', type: '支出', subcategory: '未分类' })}
            >
              <ListFilter size={16} />
              未设二级分类的支出 <b>{data.uncategorized} 笔</b>
              <ArrowUpRight size={14} />
            </button>
            <button disabled={!data.tagged} onClick={() => onLedger({ scope: 'all', tagged: '1' })}>
              <Tags size={16} />
              带标签的账单 <b>{data.tagged} 笔</b>
              <ArrowUpRight size={14} />
            </button>
          </div>
        </section>
      )}
      {isAdmin && (
        <>
          {!!data.pending_sources?.length && (
            <section className="paper-panel source-panel">
              <div className="panel-heading">
                <div>
                  <h2>待整理的来源文件</h2>
                  <p>这些文件已放入来源目录。逐份预览并确认后，记录会合并到账本。</p>
                </div>
              </div>
              <div className="source-list">
                {data.pending_sources.map((source) => (
                  <div className="source-file" key={source.name}>
                    <FileSpreadsheet size={21} />
                    <strong>{source.name}</strong>
                    <Button variant="outline" onClick={() => onImport(undefined, source.name)}>
                      预览并整理
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}
          <LedgerHistory authRequired={authRequired} />
          <section className="backup-panel paper-panel">
            <div>
              <h2>完整备份</h2>
              <p>包含账单、原始文件、修改历史、预算和月度手记。</p>
              {data.storage && (
                <div className="storage-paths">
                  <p>
                    当前账本 <code>{data.storage.data_dir}</code>
                  </p>
                  <p aria-live="polite">
                    {backupPath ? '已保存' : '备份目录'}{' '}
                    <code>{backupPath || data.storage.backup_dir}</code>
                  </p>
                </div>
              )}
            </div>
            {data.storage ? (
              <Button
                variant="outline"
                onClick={saveBackup}
                disabled={backingUp}
                aria-busy={backingUp}
              >
                {backingUp ? '正在备份…' : '保存完整备份'}
              </Button>
            ) : (
              <Button asChild variant="outline">
                <a href="/api/export/backup.zip" download>
                  下载完整备份 ZIP
                </a>
              </Button>
            )}
          </section>
          <section className="paper-panel source-panel">
            <div className="panel-heading">
              <div>
                <h2>账本的来源</h2>
                <p>
                  {m.date_min && m.date_max
                    ? `${m.date_min.slice(0, 10)} 至 ${m.date_max.slice(0, 10)}`
                    : '尚未导入账单'}
                </p>
              </div>
              <span className="status-tag">
                <ShieldCheck size={13} />
                {data.duplicate_ids === 0 ? '主表无重复 ID' : '存在重复 ID'}
              </span>
            </div>
            <div className="source-list">
              {m.source_files?.map((file) => (
                <div className="source-file" key={file.name}>
                  <span className="source-file-icon">
                    <FileSpreadsheet size={21} />
                  </span>
                  <div>
                    <strong>{file.display_name || file.name}</strong>
                    <small>
                      {(file.bytes / 1024).toFixed(1)} KB ·{' '}
                      {file.name.split('.').pop()?.toUpperCase()}
                    </small>
                  </div>
                  <details>
                    <summary>查看校验值</summary>
                    <code>{file.sha256}</code>
                  </details>
                </div>
              ))}
            </div>
          </section>
          <div className="data-bottom">
            <section className="paper-panel">
              <div className="panel-heading">
                <div>
                  <h2>完整性校验</h2>
                  <p>用于核对当前主表快照</p>
                </div>
              </div>
              <dl className="integrity-list">
                <div>
                  <dt>输入记录总数</dt>
                  <dd>{m.raw_rows || 0} 条</dd>
                </div>
                <div>
                  <dt>合并后记录</dt>
                  <dd>{m.rows || 0} 条</dd>
                </div>
                <div>
                  <dt>快照更新</dt>
                  <dd>
                    {m.generated_at
                      ? new Intl.DateTimeFormat('zh-CN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                          timeZone: 'Asia/Shanghai',
                        }).format(new Date(m.generated_at))
                      : '—'}
                  </dd>
                </div>
              </dl>
              <div className="hash-box">
                <span>SHA-256</span>
                <code>{m.master_sha256 || '无快照'}</code>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="复制主表校验值"
                  disabled={!m.master_sha256}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(m.master_sha256 || '')
                      setCopied(true)
                      toast.success('校验值已复制')
                      setTimeout(() => setCopied(false), 2000)
                    } catch {
                      setCopied(false)
                      toast.error('浏览器未允许复制，请手动选中校验值复制。')
                    }
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </Button>
              </div>
            </section>
            <section className="paper-panel data-explainer">
              <h2>数据如何成为账本</h2>
              <ol>
                <li>
                  <span>01</span>
                  <div>
                    <strong>读取与校验</strong>
                    <p>识别 CSV / Excel，检查 ID、日期、收支类型与金额。</p>
                  </div>
                </li>
                <li>
                  <span>02</span>
                  <div>
                    <strong>合并与整理</strong>
                    <p>按 ID 合并累计导出，统一分类；原始来源文件保留。</p>
                  </div>
                </li>
                <li>
                  <span>03</span>
                  <div>
                    <strong>保存与分析</strong>
                    <p>账单与历史快照一起保存；可导出完整账单，或重建 CSV 与月度归档。</p>
                  </div>
                </li>
              </ol>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
