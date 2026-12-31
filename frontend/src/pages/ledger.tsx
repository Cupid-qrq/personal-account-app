import { useEffect, useRef, useMemo, useState, lazy, Suspense } from 'react'
import { useIdentity } from '@/lib/auth'
import { useQuery } from '@tanstack/react-query'
import {
  Search,
  Download,
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  X,
  ArrowUpRight,
  CalendarRange,
  RotateCcw,
  ChevronDown,
  Rows3,
  CalendarDays,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Choice, CategoryIcon, Empty, Loading, ErrorState } from '@/components/shared'
import { EntryList } from '@/components/entry-list'
const ClassifyExpenses = lazy(() => import('@/components/classify-expenses'))
import { request, monthQuery } from '@/lib/api'
import { money, dayLabel, exportCsv, hasNote, categoryPath, monthLabel } from '@/lib/format'
import type { Summary, Transaction, OpenDetail } from '@/lib/types'
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const weekdayOf = (d: string) => weekdays[new Date(d.slice(0, 10) + 'T12:00:00').getDay()]
type Props = {
  data: Summary
  authRequired: boolean
  params: URLSearchParams
  update: (p: Record<string, string | null>, replace?: boolean) => void
  onDetail: OpenDetail
  searchRequest: number
  returnLabel?: string
  onReturn: () => void
}
export default function Ledger({
  data,
  authRequired,
  params,
  update,
  onDetail,
  searchRequest,
  returnLabel,
  onReturn,
}: Props) {
  const { isAdmin } = useIdentity()
  const [batchRows, setBatchRows] = useState<Transaction[] | null>(null)
  const scope =
    params.get('scope') === 'year' ? 'year' : params.get('scope') === 'all' ? 'all' : 'month'
  const year = data.month!.slice(0, 4)
  const rangeTitle =
    scope === 'year' ? year + ' 年' : scope === 'all' ? '全部年份' : monthLabel(data.month!)
  const min = params.get('min') || '',
    max = params.get('max') || ''
  const invalidRange = !!(min && max && Number(min) > Number(max))
  const query = useQuery({
    queryKey: ['transactions', data.month, scope],
    queryFn: ({ signal }) =>
      request<{ rows: Transaction[] }>(
        `/transactions${monthQuery(data.month || '')}&scope=${scope}`,
        { signal },
      ),
  })
  const subcategory = params.get('subcategory') || ''
  const weekday = weekdays.find((day) => day === params.get('weekday')) || ''
  const byDay = params.get('byDay') === '1'
  const tagged = params.get('tagged') === '1'
  const start = params.get('start') || '',
    end = params.get('end') || ''
  const input = useRef<HTMLInputElement>(null)
  const [advancedOpen, setAdvancedOpen] = useState(
    !!(
      params.get('start') ||
      params.get('end') ||
      params.get('subcategory') ||
      min ||
      max ||
      weekday
    ) && !returnLabel,
  )
  useEffect(() => {
    if (!returnLabel && (start || end || subcategory || min || max || weekday))
      setAdvancedOpen(true)
  }, [start, end, subcategory, min, max, returnLabel, weekday])
  const focusedRequest = useRef(0)
  useEffect(() => {
    if (query.data && searchRequest > focusedRequest.current) {
      input.current?.focus()
      input.current?.scrollIntoView({ block: 'nearest' })
      focusedRequest.current = searchRequest
    }
  }, [query.data, searchRequest])
  const search = params.get('q') || '',
    category = params.get('category') || 'all',
    type = params.get('type') || 'all',
    date = params.get('date') || '',
    sort = params.get('sort') || 'date-desc'
  const setFilter = (key: string, value: string) =>
    update(
      {
        [key]: key !== 'q' && value === 'all' ? null : value,
        ...(key === 'category' ? { subcategory: null } : {}),
        ...(key === 'type' && value === '收入' ? { subcategory: null } : {}),
        page: null,
      },
      ['q', 'min', 'max'].includes(key),
    )
  const rows = query.data?.rows || []
  const categories = [
    ...new Set([...rows.map((row) => row.category), ...(category === 'all' ? [] : [category])]),
  ]
  const filtered = useMemo(() => {
    const terms = search.toLowerCase().trim().split(/\s+/).filter(Boolean)
    return rows
      .filter(
        (row) =>
          (category === 'all' || row.category === category) &&
          (!subcategory || row.subcategory === subcategory) &&
          (type === 'all' || row.type === type) &&
          (!date || row.date.startsWith(date)) &&
          (!weekday || weekdayOf(row.date) === weekday) &&
          (!tagged || !!row.tags?.trim()) &&
          (!start || row.date.slice(0, 10) >= start) &&
          (!end || row.date.slice(0, 10) <= end) &&
          (!min || row.amount >= Number(min)) &&
          (!max || row.amount <= Number(max)) &&
          (!terms.length || matches(row, terms)),
      )
      .sort((a, b) =>
        sort === 'amount-desc'
          ? b.amount - a.amount
          : sort === 'amount-asc'
            ? a.amount - b.amount
            : sort === 'date-asc'
              ? a.date.localeCompare(b.date)
              : b.date.localeCompare(a.date),
      )
  }, [rows, category, subcategory, type, date, start, end, search, sort, min, max, weekday, tagged])
  const groups = useMemo(() => {
    if (!byDay) return []
    const daily = new Map<string, Transaction[]>()
    for (const row of filtered) {
      const date = row.date.slice(0, 10)
      if (!daily.has(date)) daily.set(date, [])
      daily.get(date)!.push(row)
    }
    return Array.from(daily)
  }, [filtered, byDay])
  if (query.isPending) return <Loading />
  if (query.isError) return <ErrorState error={query.error} retry={() => query.refetch()} />
  const batch = byDay ? 7 : 15,
    total = byDay ? groups.length : filtered.length
  const pages = Math.max(1, Math.ceil(total / batch)),
    page = Math.min(pages, Math.max(1, Math.floor(Number(params.get('page'))) || 1))
  const shown = filtered.slice((page - 1) * 15, page * 15)
  function jump(value: number) {
    update({ page: String(value) })
    requestAnimationFrame(() => {
      const first = document.querySelector<HTMLElement>('.day-divider, .ledger-table .record-name')
      first?.focus({ preventScroll: true })
      document
        .querySelector('.ledger-summary')
        ?.scrollIntoView({ block: 'start', behavior: 'instant' })
    })
  }
  const reset = () =>
    update({
      q: null,
      type: null,
      category: null,
      subcategory: null,
      date: null,
      weekday: null,
      tagged: null,
      start: null,
      end: null,
      min: null,
      max: null,
      page: null,
    })
  const activeFilters = Object.entries({
    q: search,
    category: category === 'all' ? '' : category,
    type: type === 'all' ? '' : type,
    subcategory,
    date,
    weekday,
    tagged: tagged ? '有标签' : '',
    start,
    end,
    min,
    max,
  }).filter(([, value]) => value)
  const hasFilter = activeFilters.length > 0
  const totals = filtered.reduce(
    (total, row) => {
      total[row.type === '收入' ? 'income' : 'expense'] += Math.round(row.amount * 100)
      return total
    },
    { income: 0, expense: 0 },
  )
  const subcategories = [
    ...new Set(
      rows
        .filter((row) => category === 'all' || row.category === category)
        .filter((row) => row.type === '支出')
        .map((row) => row.subcategory)
        .concat(subcategory ? [subcategory] : []),
    ),
  ]
  return (
    <section className="ledger-content">
      <div className="ledger-range">
        {returnLabel && (
          <button className="text-link ledger-return" onClick={onReturn}>
            <ChevronLeft size={15} />
            返回{returnLabel}
          </button>
        )}
        <div className="range-control" role="group" aria-label="查账范围">
          {(
            [
              ['month', '本月'],
              ['year', '全年'],
              ['all', '全部年份'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              aria-pressed={scope === key}
              onClick={() =>
                update({
                  scope: key === 'month' ? null : key,
                  page: null,
                  date: null,
                  start: null,
                  end: null,
                })
              }
            >
              {label}
            </button>
          ))}
        </div>
        <span>
          {rangeTitle} · {rows.length} 笔
        </span>
      </div>
      <div className="ledger-filter-panel">
        <div className="ledger-toolbar">
          <div className="search-field">
            <Search size={17} />
            <Input
              ref={input}
              aria-label="搜索账单"
              name="search"
              autoComplete="off"
              value={search}
              onChange={(e) => setFilter('q', e.target.value)}
              placeholder="搜索备注、分类、标签…"
            />
            {search && (
              <button aria-label="清除搜索" onClick={() => setFilter('q', '')}>
                <X size={15} />
              </button>
            )}
          </div>
          <div className="ledger-filters">
            <Choice
              label="筛选分类"
              value={category}
              onChange={(v) => setFilter('category', v)}
              items={[
                { value: 'all', label: '全部分类' },
                ...categories.map((v) => ({ value: v, label: v })),
              ]}
            />
            <Choice
              label="筛选收支"
              value={type}
              onChange={(v) => setFilter('type', v)}
              items={[
                { value: 'all', label: '全部收支' },
                { value: '支出', label: '仅支出' },
                { value: '收入', label: '仅收入' },
              ]}
            />
            <Button
              variant="outline"
              aria-label="导出筛选结果"
              disabled={!filtered.length}
              onClick={() =>
                exportCsv(
                  filtered.map((row) => ({
                    ID: row.id,
                    时间: row.date,
                    账本: row.book,
                    分类: row.category,
                    二级分类: row.type === '收入' ? '' : row.subcategory,
                    类型: row.type,
                    金额: row.amount,
                    币种: row.currency,
                    账户1: row.account,
                    标签: row.tags,
                    备注: hasNote(row.note) ? row.note : '',
                  })),
                  'Ledger-Atlas-' +
                    (scope === 'all' ? 'all' : scope === 'year' ? year : data.month) +
                    '.csv',
                )
              }
            >
              <Download size={15} />
              <span>导出</span>
            </Button>
          </div>
        </div>
        <div className="advanced-filters">
          <button
            type="button"
            className="filter-disclosure"
            aria-expanded={advancedOpen}
            aria-controls="ledger-advanced-fields"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            <span>
              <CalendarRange size={16} />
              日期、金额与二级分类
            </span>
            <span className="filter-disclosure-end">
              {advancedOpen ? '收起' : '展开'}
              <ChevronDown size={15} />
            </span>
          </button>
          <div id="ledger-advanced-fields" hidden={!advancedOpen}>
            <div className="weekday-filter" role="group" aria-label="按星期筛选">
              {['不限', ...weekdays.slice(1), weekdays[0]].map((v, i) => (
                <button
                  type="button"
                  key={v}
                  aria-pressed={i === 0 ? !weekday : weekday === v}
                  onClick={() => setFilter('weekday', i === 0 || v === weekday ? '' : v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="filter-fields">
              <div className="filter-field">
                <label htmlFor="filter-start">开始日期</label>
                <div className="date-input-wrap">
                  <Input
                    id="filter-start"
                    type="date"
                    aria-label="开始日期"
                    value={start}
                    max={end || undefined}
                    aria-invalid={!!(start && end && start > end)}
                    aria-describedby={start && end && start > end ? 'date-range-error' : undefined}
                    onChange={(e) =>
                      update({ start: e.target.value || null, date: null, page: null })
                    }
                  />
                  {start && (
                    <button
                      type="button"
                      aria-label="清除开始日期"
                      onClick={() => update({ start: null, page: null })}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="filter-field">
                <label htmlFor="filter-end">结束日期</label>
                <div className="date-input-wrap">
                  <Input
                    id="filter-end"
                    type="date"
                    aria-label="结束日期"
                    value={end}
                    min={start || undefined}
                    aria-invalid={!!(start && end && start > end)}
                    onChange={(e) =>
                      update({ end: e.target.value || null, date: null, page: null })
                    }
                  />
                  {end && (
                    <button
                      type="button"
                      aria-label="清除结束日期"
                      onClick={() => update({ end: null, page: null })}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="filter-field">
                <label htmlFor="filter-subcategory">二级分类</label>
                <Choice
                  id="filter-subcategory"
                  label="筛选二级分类"
                  disabled={type === '收入'}
                  value={subcategory || 'all'}
                  items={[
                    { value: 'all', label: '全部二级分类' },
                    ...subcategories.map((value) => ({ value, label: value })),
                  ]}
                  onChange={(v) => setFilter('subcategory', v)}
                />
              </div>
              <div className="filter-field">
                <label htmlFor="filter-min">最低金额</label>
                <Input
                  id="filter-min"
                  type="number"
                  step="0.01"
                  min={0}
                  inputMode="decimal"
                  placeholder="不限"
                  value={min}
                  aria-invalid={invalidRange}
                  onChange={(e) => setFilter('min', e.target.value)}
                />
              </div>
              <div className="filter-field">
                <label htmlFor="filter-max">最高金额</label>
                <Input
                  id="filter-max"
                  type="number"
                  step="0.01"
                  min={0}
                  inputMode="decimal"
                  placeholder="不限"
                  value={max}
                  aria-invalid={invalidRange}
                  onChange={(e) => setFilter('max', e.target.value)}
                />
              </div>
            </div>
            {invalidRange && (
              <p className="form-error" role="alert">
                最低金额不能大于最高金额。
              </p>
            )}
            {start && end && start > end && (
              <p id="date-range-error" className="form-error" role="alert">
                开始日期不能晚于结束日期。
              </p>
            )}
          </div>
        </div>
        {hasFilter && (
          <div className="filter-applied">
            <div className="active-filters" aria-label="已选筛选条件">
              {activeFilters.map(([key, value]) => (
                <span className="filter-tag" key={key}>
                  {
                    (
                      {
                        q: '搜索',
                        category: '分类',
                        type: '收支',
                        subcategory: '二级分类',
                        date: '日期',
                        weekday: '星期',
                        tagged: '标签',
                        start: '开始',
                        end: '结束',
                        min: '最低金额',
                        max: '最高金额',
                      } as Record<string, string>
                    )[key]
                  }
                  ：{value}
                  <button aria-label={`移除${key}筛选`} onClick={() => setFilter(key, '')}>
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>
            <button type="button" className="filter-reset" onClick={reset}>
              <RotateCcw size={14} />
              重置筛选
            </button>
          </div>
        )}
      </div>
      <div className="ledger-summary" aria-live="polite" aria-atomic="true">
        <div className="result-count">
          <span>
            {hasFilter
              ? '筛选结果'
              : scope === 'month'
                ? '本月账单'
                : scope === 'year'
                  ? '全年账单'
                  : '全部账单'}
          </span>
          <p>
            <strong>{filtered.length}</strong> 笔记录
          </p>
        </div>
        <div className="filtered-totals">
          {type !== '支出' && (
            <span>
              收入 <b className="good">{money(totals.income / 100)}</b>
            </span>
          )}
          {type !== '收入' && (
            <span>
              支出 <b>{money(totals.expense / 100)}</b>
            </span>
          )}
          {type === 'all' && (
            <span>
              净额 <b>{money((totals.income - totals.expense) / 100)}</b>
            </span>
          )}
        </div>
      </div>
      {filtered.length ? (
        <>
          <div className="ledger-presentation">
            <div className="range-control" role="group" aria-label="明细视图">
              <button aria-pressed={!byDay} onClick={() => update({ byDay: null, page: null })}>
                <Rows3 size={14} />
                列表
              </button>
              <button
                aria-pressed={byDay}
                onClick={() =>
                  update({ byDay: '1', page: null, sort: sort.startsWith('amount') ? null : sort })
                }
              >
                <CalendarDays size={14} />
                按日
              </button>
            </div>
            {isAdmin && filtered.some((r) => r.type === '支出') && (
              <button
                className="bulk-trigger"
                onClick={() => setBatchRows(filtered.filter((r) => r.type === '支出'))}
              >
                批量分类
              </button>
            )}
            <div className="ledger-sort">
              <Choice
                value={sort}
                label="排序方式"
                onChange={(v) => setFilter('sort', v)}
                items={[
                  { value: 'date-desc', label: '时间：最新在前' },
                  { value: 'date-asc', label: '时间：最早在前' },
                  ...(!byDay
                    ? [
                        { value: 'amount-desc', label: '金额：从高到低' },
                        { value: 'amount-asc', label: '金额：从低到高' },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>
          {byDay ? (
            <div className="ledger-days" key={page}>
              {groups.slice((page - 1) * batch, page * batch).map(([date, entries]) => (
                <DailyEntries
                  key={date}
                  date={date}
                  rows={entries}
                  onDetail={onDetail}
                  scope={scope}
                />
              ))}
            </div>
          ) : (
            <div className="ledger-table-wrap" key={page}>
              <table className="ledger-table">
                <caption className="sr-only">{rangeTitle}筛选后的账单，每页 15 条</caption>
                <thead>
                  <tr>
                    <th scope="col">账单</th>
                    <th
                      scope="col"
                      aria-sort={
                        sort === 'date-asc'
                          ? 'ascending'
                          : sort === 'date-desc'
                            ? 'descending'
                            : 'none'
                      }
                    >
                      <button
                        onClick={() =>
                          setFilter('sort', sort === 'date-desc' ? 'date-asc' : 'date-desc')
                        }
                      >
                        日期 <ArrowDownUp size={13} />
                      </button>
                    </th>
                    <th scope="col">分类</th>
                    <th scope="col">账本 / 账户</th>
                    <th
                      scope="col"
                      className="amount-cell"
                      aria-sort={
                        sort === 'amount-asc'
                          ? 'ascending'
                          : sort === 'amount-desc'
                            ? 'descending'
                            : 'none'
                      }
                    >
                      <button
                        onClick={() =>
                          setFilter('sort', sort === 'amount-desc' ? 'amount-asc' : 'amount-desc')
                        }
                      >
                        金额 <ArrowDownUp size={13} />
                      </button>
                    </th>
                    <th scope="col">
                      <span className="sr-only">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr
                      key={row.id}
                      onClick={(e) => {
                        if (
                          (e.target as HTMLElement).closest('button') ||
                          window.getSelection()?.toString()
                        )
                          return
                        e.currentTarget
                          .querySelector<HTMLButtonElement>('.record-name')
                          ?.focus({ preventScroll: true })
                        onDetail(row, filtered)
                      }}
                    >
                      <td>
                        <button className="record-name" onClick={() => onDetail(row, filtered)}>
                          <CategoryIcon
                            name={row.category}
                            subcategory={row.subcategory}
                            income={row.type === '收入'}
                          />
                          <span>
                            <strong>
                              {hasNote(row.note)
                                ? row.note
                                : row.type === '支出' && row.subcategory !== '未分类'
                                  ? row.subcategory
                                  : row.category}
                            </strong>
                            {row.tags && <span className="record-note"># {row.tags}</span>}
                            <small className="mobile-record-meta">
                              {scope === 'all' && row.date.slice(0, 4) + '年'}
                              {dayLabel(row.date)} · {row.date.slice(11, 16)}
                              {hasNote(row.note) ? ' · ' + categoryPath(row) : ''}
                            </small>
                          </span>
                        </button>
                      </td>
                      <td className="date-cell">
                        <span>
                          {row.date.slice(scope === 'all' ? 0 : 5, 10).replaceAll('-', '.')}
                        </span>
                        <small>{row.date.slice(11, 16)}</small>
                      </td>
                      <td className="category-cell">
                        <span className="category-tag">{row.category}</span>
                        {row.type === '支出' && row.subcategory !== '未分类' && (
                          <small>{row.subcategory}</small>
                        )}
                      </td>
                      <td className="type-cell">
                        <span>{row.book || '—'}</span>
                        {row.account && <small>{row.account}</small>}
                      </td>
                      <td className={`amount-cell ${row.type === '收入' ? 'good' : 'expense'}`}>
                        {row.type === '收入' ? '+' : '−'}
                        {money(row.amount)}
                      </td>
                      <td className="detail-cell">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`查看${row.note !== '无备注' ? row.note : row.category}账单详情`}
                          onClick={() => onDetail(row, filtered)}
                        >
                          <ArrowUpRight size={15} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="pagination">
            <span>
              第 {(page - 1) * batch + 1}–{Math.min(page * batch, total)} {byDay ? '天' : '条'}，共{' '}
              {total} {byDay ? '天' : '条'}
            </span>
            <div>
              <Button
                variant="outline"
                size="icon"
                disabled={page === 1}
                onClick={() => jump(page - 1)}
                aria-label="上一页"
              >
                <ChevronLeft size={16} />
              </Button>
              <span>
                {page} / {pages}
              </span>
              <Button
                variant="outline"
                size="icon"
                disabled={page === pages}
                onClick={() => jump(page + 1)}
                aria-label="下一页"
              >
                <ChevronRight size={16} />
              </Button>
            </div>
          </div>
        </>
      ) : (
        <Empty
          title="没有找到匹配的账单"
          body="试试其他关键词，或清除筛选条件。"
          action={
            <Button variant="outline" onClick={reset}>
              清除筛选
            </Button>
          }
        />
      )}
      {batchRows && (
        <Suspense fallback={null}>
          <ClassifyExpenses
            rows={batchRows}
            authRequired={authRequired}
            close={() => setBatchRows(null)}
          />
        </Suspense>
      )}
    </section>
  )
}

function DailyEntries({
  rows,
  date,
  scope,
  onDetail,
}: {
  rows: Transaction[]
  date: string
  scope: string
  onDetail: OpenDetail
}) {
  const [open, setOpen] = useState(true)
  const income =
    rows.reduce((s, r) => s + (r.type === '收入' ? Math.round(r.amount * 100) : 0), 0) / 100
  const expense =
    rows.reduce((s, r) => s + (r.type === '支出' ? Math.round(r.amount * 100) : 0), 0) / 100
  return (
    <section className="ledger-day">
      <button className="day-divider" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <ChevronDown size={15} />
          <strong>
            {scope === 'all' ? date.slice(0, 4) + '年' : ''}
            {dayLabel(date)}
          </strong>
          {weekdayOf(date)} · {rows.length} 笔
        </span>
        <span>
          {income > 0 && <b className="income">收入 {money(income)}</b>}
          {expense > 0 && <b>支出 {money(expense)}</b>}
        </span>
      </button>
      <div className="day-contents" inert={!open}>
        <div>
          <EntryList rows={rows} onDetail={onDetail} byDay />
        </div>
      </div>
    </section>
  )
}

function matches(row: Transaction, terms: string[]) {
  const text = [
    hasNote(row.note) ? row.note : '',
    row.category,
    row.type === '支出' ? row.subcategory : '',
    row.type,
    row.date,
    row.amount.toFixed(2),
    row.id,
    row.tags,
    row.account,
    row.book,
    row.subcategory === '咖啡' ? 'coffee' : '',
  ]
    .join(' ')
    .toLowerCase()
  return terms.every((q) => text.includes(q))
}
