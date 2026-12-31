import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, ChevronRight } from 'lucide-react'
import {
  Bar,
  CartesianGrid,
  Line,
  ReferenceLine,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { annualQuery } from '@/lib/report'
import { useViewSetting, useViewFlag } from '@/lib/location'
import { categoryColor, chartAmount, dayLabel, money, pad, percent } from '@/lib/format'
import type { OpenLedger, Transaction, YearReview, RecordedMonth } from '@/lib/types'
import { Breakdown, Segments, axis, PlotTip } from '@/components/flow-chart'
import { Metric } from '@/components/metric'
import { ChartActivation } from '@/components/chart-activation'
import { EntryList } from '@/components/entry-list'
import { Loading, ErrorState } from '@/components/shared'
import '../styles/annual.css'

type Actions = {
  onMonth: (month: string) => void
  onLedger: OpenLedger
  onDetail: (row: Transaction) => void
}
type Props = Actions & { review: YearReview }
type DrillDown = Pick<Props, 'review' | 'onLedger'>

function YearFigures({ review, onLedger }: DrillDown) {
  const { metrics: m } = review
  return (
    <div className="money-summary">
      <Metric
        label="年度支出"
        value={m.expense}
        tone="expense"
        onClick={() => onLedger({ scope: 'year', type: '支出' })}
      >
        {m.expense_count} 笔支出
      </Metric>
      <Metric
        label="年度收入"
        value={m.income}
        tone="income"
        onClick={() => onLedger({ scope: 'year', type: '收入' })}
      >
        {m.income_count} 笔收入
      </Metric>
      <Metric label="年度结余" value={m.balance} onClick={() => onLedger({ scope: 'year' })}>
        {m.saving_rate === null ? '暂无收入' : '结余率 ' + percent(m.saving_rate)}
      </Metric>
      {m.recorded_months === 1 ? (
        <Metric
          label={m.expense > m.budget ? '超出预算' : '预算剩余'}
          value={Math.abs(m.budget - m.expense)}
        >
          已记月份预算 {money(m.budget)}
        </Metric>
      ) : (
        <Metric label="月均支出" value={m.monthly_average}>
          按 {m.recorded_months} 个有记录月份
        </Metric>
      )}
    </div>
  )
}

function YearCharts({ review, onLedger, onMonth }: Omit<Props, 'onDetail'>) {
  const [scale, setScale] = useViewSetting('scale', 'month', ['month', 'quarter', 'balance']),
    [kind, setKind] = useViewSetting('kind', 'expense', ['expense', 'income'])
  const target = useId(),
    second = useId()
  const isIncome = kind === 'income'
  const balance = scale === 'balance'
  let net = 0
  const rows =
    scale !== 'quarter'
      ? review.months.map((m, i) => {
          if (!m.missing) net += Math.round(m.balance * 100)
          return {
            label: i + 1 + '月',
            expense: m.missing ? null : m.expense,
            income: m.missing ? null : m.income,
            net: m.missing ? null : net / 100,
            partial: !m.missing && m.partial,
          }
        })
      : review.quarters.map((q) => ({
          label: '第' + q.quarter + '季度',
          expense: q.months ? q.expense : null,
          income: q.months ? q.income : null,
          partial: q.months > 0 && q.complete !== 3,
        }))
  function drill(index: number) {
    if (rows[index]?.expense == null) return
    if (balance) {
      const m = review.months[index]
      if (!m.missing) onLedger({ scope: 'year', end: m.month + '-' + pad(m.days) })
      return
    }
    if (scale === 'month') onMonth(review.months[index].month)
    else {
      const q = review.quarters[index]
      onLedger({ scope: 'year', start: q.start, end: q.end })
    }
  }
  return (
    <div className="overview-charts">
      <section className="flow-figure">
        <div className="figure-heading">
          <h2>{balance ? '累计结余' : '收支走势'}</h2>
          <Segments
            label="汇总周期"
            target={target}
            mode={scale}
            setMode={setScale}
            options={{ month: '按月', quarter: '按季', balance: '结余' }}
          />
        </div>
        <div
          className="flow-body"
          role="tabpanel"
          aria-labelledby={target + '-' + scale}
          id={target}
        >
          <div className="flow-canvas year-canvas">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart
                key={scale}
                data={rows}
                barGap={3}
                margin={{ top: 15, left: 0, bottom: 3, right: 1 }}
                accessibilityLayer
              >
                <ChartActivation
                  bars={!balance}
                  jump={drill}
                  rows={rows.map((row) => ({
                    label: row.label,
                    values:
                      balance && 'net' in row
                        ? [row.net as number | null]
                        : [row.income, row.expense],
                  }))}
                />
                <CartesianGrid stroke="#dedbd5" strokeDasharray="3 4" vertical={false} />
                <XAxis
                  dataKey="label"
                  axisLine={{ stroke: '#ccc7bc' }}
                  tickLine={false}
                  minTickGap={4}
                  tickMargin={10}
                  tick={axis}
                />
                <YAxis
                  tick={axis}
                  axisLine={false}
                  tickLine={false}
                  width="auto"
                  tickFormatter={chartAmount}
                  tickCount={5}
                  tickMargin={10}
                />
                <Tooltip
                  content={<PlotTip />}
                  isAnimationActive={false}
                  cursor={{ fill: '#8d7b5510' }}
                />
                {balance ? (
                  <>
                    <ReferenceLine y={0} stroke="#a9a293" strokeDasharray="4 4" />
                    <Line
                      dataKey="net"
                      name="年内累计结余"
                      stroke="#487363"
                      strokeWidth={2.5}
                      dot={{ r: 3.8, fill: 'var(--background)', strokeWidth: 2 }}
                      activeDot={{ r: 5 }}
                      isAnimationActive={false}
                      type="linear"
                    />
                  </>
                ) : (
                  <>
                    <Bar
                      dataKey="income"
                      name="收入"
                      fill="#698c7d"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={30}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="expense"
                      name="支出"
                      fill="#c46a4b"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={30}
                      isAnimationActive={false}
                    />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {balance ? (
            <div className="plot-key net-key">
              <i />
              按已记月份累计 · 选择节点查看截至当月的账单
            </div>
          ) : (
            <div className="plot-key bar-key">
              <span>
                <i />
                收入
              </span>
              <span>
                <i />
                支出
              </span>
            </div>
          )}
        </div>
      </section>
      <section className="category-figure">
        <div className="figure-heading">
          <h2>{isIncome ? '收入来源' : '支出分类'}</h2>
          <Segments
            target={second}
            label="分类收支"
            mode={kind}
            setMode={setKind}
            options={{ expense: '支出', income: '收入' }}
          />
        </div>
        <div
          className="annual-ring"
          id={second}
          role="tabpanel"
          aria-labelledby={second + '-' + kind}
        >
          <Breakdown
            key={kind}
            total={review.metrics[kind as 'income' | 'expense']}
            categories={isIncome ? review.income_categories : review.categories}
            caption={isIncome ? '年度收入' : '年度支出'}
            onSelect={(category) =>
              onLedger({ scope: 'year', type: isIncome ? '收入' : '支出', category })
            }
          />
        </div>
      </section>
      {scale === 'quarter' && (
        <div className="quarter-buttons">
          {review.quarters.map((q, i) => (
            <button key={i} disabled={!q.months} onClick={() => drill(i)}>
              <span>
                第{q.quarter}季度{q.months > 0 && q.complete !== 3 ? ' · 部分记录' : ''}
              </span>
              <b>{q.months ? '结余 ' + money(q.balance) : '无记录'}</b>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function YearCalendar({ review, onLedger }: DrillDown) {
  const cells = useMemo(() => {
    const days = new Map(review.daily.map((r) => [r.date, r]))
    const slots = review.months.flatMap((m) => {
      if (m.missing) return []
      return Array.from({ length: m.days }, (_, i) => {
        const date = m.month + '-' + pad(i + 1)
        return days.get(date) ?? { date, amount: 0, records: 0 }
      })
    })
    return slots
  }, [review])
  const indexes = new Map(cells.map((r, i) => [r.date, i]))
  const peak = Math.max(...cells.map((r) => r.amount))
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      cells.findIndex((r) => r.amount === peak),
    ),
  )
  const selected = cells[active] || cells[0]
  const [pointed, setPointed] = useState<number | null>(null)
  const mark = (pointed !== null ? cells[pointed] : null) || selected
  const levels = ['#efede7', '#f0d8c8', '#e3af91', '#d28562', '#b55535', '#85422d']
  const step = (amount: number) =>
    amount === 0 ? 0 : Math.min(5, Math.ceil(5 * Math.sqrt(amount / peak)))
  function keypress(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const day = cells[i].date
    const offsets: Record<string, number> = {
      ArrowLeft: i - 1,
      ArrowRight: i + 1,
      Home: 0,
      End: cells.length - 1,
    }
    let target = offsets[e.key]
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const dirs = e.key === 'ArrowUp' ? -1 : 1
      let next = Number(day.slice(5, 7)) + dirs
      while (next >= 1 && next <= 12) {
        const month = review.months[next - 1]
        if (!month.missing) {
          target = indexes.get(
            month.month + '-' + pad(Math.min(month.days, Number(day.slice(-2)))),
          )!
          break
        }
        next += dirs
      }
    }
    if (target == null) return
    e.preventDefault()
    const next = Math.min(cells.length - 1, Math.max(0, target))
    setActive(next)
    e.currentTarget
      .closest('.spend-map')
      ?.querySelector<HTMLButtonElement>('[data-index="' + next + '"]')
      ?.focus()
  }
  return (
    <section className="annual-section year-calendar">
      <div className="figure-heading">
        <h2>全年支出日历</h2>
        <button
          className="atlas-link"
          onClick={() => onLedger({ scope: 'year', date: mark.date, type: '支出' })}
        >
          {dayLabel(mark.date)} · {mark.records} 笔 · {money(mark.amount)}{' '}
          <ArrowUpRight size={14} />
        </button>
      </div>
      <div
        className="map-scroll"
        role="group"
        aria-label="全年每日支出，使用方向键移动，回车查看账单"
      >
        <div className="spend-map" onPointerLeave={() => setPointed(null)}>
          <div className="map-row map-header">
            <span>日</span>
            {Array.from({ length: 31 }, (_, i) => (
              <span key={i}>{i + 1}</span>
            ))}
          </div>
          {review.months.map((m, i) =>
            m.missing && review.metrics.recorded_months === 1 ? null : (
              <div className="map-row" key={m.month}>
                <span>{i + 1}月</span>
                {Array.from({ length: new Date(review.year, i + 1, 0).getDate() }, (_, j) => {
                  const date = m.month + '-' + pad(j + 1),
                    index = indexes.get(date)
                  if (index === undefined) return <i key={date} aria-hidden="true" />
                  const row = cells[index]
                  return (
                    <button
                      key={date}
                      data-current={index === (pointed ?? active)}
                      data-index={index}
                      tabIndex={selected.date === date ? 0 : -1}
                      aria-label={
                        dayLabel(date) + '，支出 ' + money(row.amount) + '，' + row.records + ' 笔'
                      }
                      style={{ '--shade': levels[step(row.amount)] } as CSSProperties}
                      onFocus={() => {
                        setActive(index)
                        setPointed(null)
                      }}
                      onPointerEnter={() => setPointed(index)}
                      onKeyDown={(e) => keypress(e, index)}
                      onClick={() => onLedger({ scope: 'year', date, type: '支出' })}
                    />
                  )
                })}
              </div>
            ),
          )}
        </div>
      </div>
      <div className="map-foot">
        <p>
          {review.metrics.expense_days} 个支出日 · 日均 {money(review.metrics.daily_average)} ·
          单笔中位数 {review.metrics.median === null ? '—' : money(review.metrics.median)}
        </p>
        <span>
          少
          {levels.map((color) => (
            <i key={color} style={{ background: color }} />
          ))}
          多
        </span>
      </div>
      {review.metrics.complete_months !== 12 && (
        <small>
          空心格表示日期尚未收录。日均按已收录的 {review.metrics.observed_days} 天计算。
        </small>
      )}
    </section>
  )
}

function HabitList({ review, onLedger }: DrillDown) {
  const [mode, setMode] = useViewSetting('ranks', 'amount', ['amount', 'records'])
  const [full, setFull] = useViewFlag('showAll')
  const target = useId()
  const key = mode as 'amount' | 'records'
  const sorted = [...review.breakdown].sort((a, b) => b[key] - a[key])
  const peak = sorted[0]?.[key] || 1
  return (
    <section className="annual-section">
      <div className="figure-heading">
        <h2>细分类排行</h2>
        <Segments
          target={target}
          label="细分类排序"
          mode={mode}
          setMode={setMode}
          options={{ amount: '金额', records: '笔数' }}
        />
      </div>
      <div
        role="tabpanel"
        id={target}
        aria-labelledby={target + '-' + mode}
        className="habit-items"
      >
        {(full ? sorted : sorted.slice(0, 5)).map((item) => (
          <button
            key={JSON.stringify([item.category, item.subcategory])}
            onClick={() =>
              onLedger({
                scope: 'year',
                type: '支出',
                category: item.category,
                subcategory: item.subcategory,
              })
            }
          >
            <span>
              <b>{item.subcategory}</b>
              <small>
                {item.category} · {item.records} 笔 · {item.months} 个月
              </small>
            </span>
            <span className="habit-bar">
              <i
                style={{
                  width: (100 * item[key]) / peak + '%',
                  background: categoryColor(item.category),
                }}
              />
            </span>
            <span>
              <b>{money(item.amount)}</b>
              <small>笔均 {money(item.average)}</small>
            </span>
          </button>
        ))}
        {sorted.length > 5 && (
          <button className="atlas-link" aria-expanded={full} onClick={() => setFull(!full)}>
            {full ? '收起' : '查看全部 ' + sorted.length + ' 项'}
            <ChevronDown size={15} />
          </button>
        )}
      </div>
    </section>
  )
}

function BudgetHistory({ review, onMonth, onLedger }: Omit<Props, 'onDetail'>) {
  const m = review.metrics
  return (
    <section className="annual-section year-table-section">
      <div className="figure-heading">
        <h2>月度收支与预算</h2>
        <button className="atlas-link" onClick={() => onLedger({ scope: 'year' })}>
          全部 {m.records} 笔<ArrowRight size={15} />
        </button>
      </div>
      <p>
        {m.complete_months > 0
          ? m.complete_months + ' 个整月中有 ' + m.within_budget + ' 个月未超预算'
          : '暂无整月记录'}{' '}
        · 有记录月份的预算合计 {money(m.budget)}
      </p>
      <div className="year-table-wrap" role="region" tabIndex={0} aria-label="年度逐月记录">
        <table className="year-table">
          <thead>
            <tr>
              {['月份', '笔数', '收入', '支出', '结余', '月预算', '预算剩余'].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {review.months.map((row, i) => (
              <tr key={row.month} className={row.missing ? 'missing' : ''}>
                <th scope="row">
                  {row.missing ? (
                    i + 1 + ' 月'
                  ) : (
                    <button onClick={() => onMonth(row.month)}>
                      {i + 1} 月{row.partial ? ' · ' + row.days + ' 天' : ''}
                      <ChevronRight size={13} />
                    </button>
                  )}
                </th>
                {row.missing ? (
                  <td colSpan={6}>无记录</td>
                ) : (
                  <>
                    <td data-label="笔数">
                      <button onClick={() => onLedger({ month: row.month })}>{row.records}</button>
                    </td>
                    <td data-label="收入" className="income">
                      {money(row.income)}
                    </td>
                    <td data-label="支出" className="expense">
                      {money(row.expense)}
                    </td>
                    <td data-label="结余">{money(row.balance)}</td>
                    <td data-label="月预算">{money(row.budget)}</td>
                    <td data-label="预算剩余" className={row.remaining < 0 ? 'expense' : ''}>
                      {money(row.remaining)}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>合计</th>
              <td data-label="笔数">{m.records}</td>
              <td data-label="收入">{money(m.income)}</td>
              <td data-label="支出">{money(m.expense)}</td>
              <td data-label="结余">{money(m.balance)}</td>
              <td data-label="月预算">{money(m.budget)}</td>
              <td data-label="预算剩余">{money(m.budget - m.expense)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}

function YearOpening({ review, onMonth, onLedger }: Omit<Props, 'onDetail'>) {
  const month = review.months.find((row): row is RecordedMonth => !row.missing)!
  const kind = month.expense ? '支出' : '收入'
  const categories = month.expense ? review.categories : review.income_categories
  const yearLength = new Date(review.year, 1, 29).getDate() === 29 ? 366 : 365
  return (
    <div className="opening-year">
      <section>
        <div className="figure-heading">
          <h2>年度进度</h2>
          <button className="atlas-link" onClick={() => onMonth(month.month)}>
            查看 {Number(month.month.slice(-2))} 月<ArrowRight size={15} />
          </button>
        </div>
        <div className="opening-days">
          <b>{month.days}</b> / {yearLength} 天有统计覆盖
        </div>
        <div className="opening-calendar" aria-hidden="true">
          {review.months.map((part, i) => (
            <div key={part.month}>
              <span data-recorded={!part.missing}>
                <i
                  style={{
                    width: part.missing
                      ? '0'
                      : (100 * month.days) / new Date(review.year, i + 1, 0).getDate() + '%',
                  }}
                />
              </span>
              {i + 1}
            </div>
          ))}
        </div>
      </section>
      <section>
        <div className="figure-heading">
          <h2>年度{kind}构成</h2>
          <span>{categories.length} 个分类</span>
        </div>
        {categories.map((c) => (
          <button
            key={c.name}
            className="opening-category"
            onClick={() => onLedger({ scope: 'year', category: c.name, type: kind })}
          >
            <span>
              {c.name} · {c.records} 笔
            </span>
            <b>{money(c.amount)}</b>
            <ArrowUpRight size={15} />
            <i style={{ background: categoryColor(c.name), width: c.share + '%' }} />
          </button>
        ))}
      </section>
    </div>
  )
}

export default function Annual({
  year,
  onLedger,
  onDetail,
  onMonth,
  previous,
  onYear,
}: Actions & { year: string; previous?: string; onYear: (month: string) => void }) {
  const query = useQuery(annualQuery(year))
  if (query.isPending) return <Loading />
  if (query.isError) return <ErrorState error={query.error} retry={() => query.refetch()} />
  const review = query.data
  const props = { review, onLedger, onMonth }
  const notes = review.months.filter((m): m is RecordedMonth => !m.missing && !!m.note)
  return (
    <div className="year-page" key={year} data-single={review.metrics.recorded_months === 1}>
      <YearFigures {...props} />
      {review.metrics.complete_months < 12 && (
        <div className="year-warning">
          <CalendarDays size={16} />
          <span>
            截至 {review.last_date} 已记 {review.metrics.records} 笔，覆盖{' '}
            {review.metrics.recorded_months} 个月。
          </span>
          {previous && (
            <button className="atlas-link" onClick={() => onYear(previous)}>
              回顾 {previous.slice(0, 4)} 年<ArrowRight size={14} />
            </button>
          )}
        </div>
      )}
      {review.metrics.recorded_months === 1 ? (
        <YearOpening {...props} />
      ) : (
        <YearCharts {...props} />
      )}
      <YearCalendar {...props} />
      {review.largest.length > 0 && review.metrics.expense_count > 1 && (
        <div className="annual-duo">
          <HabitList {...props} />
          <section className="annual-section">
            <div className="figure-heading">
              <h2>大额支出</h2>
              <button
                className="atlas-link"
                onClick={() => onLedger({ scope: 'year', type: '支出', sort: 'amount-desc' })}
              >
                查看全部
                <ArrowUpRight size={15} />
              </button>
            </div>
            <EntryList rows={review.largest} onDetail={onDetail} />
          </section>
        </div>
      )}
      <BudgetHistory {...props} />
      {notes.length > 0 && (
        <section className="annual-section year-notes">
          <h2>这一年的手记</h2>
          {notes.map((m) => (
            <button key={m.month} onClick={() => onMonth(m.month)}>
              <b>{Number(m.month.slice(-2))} 月</b>
              <span>{m.note}</span>
              <ArrowUpRight size={16} />
            </button>
          ))}
        </section>
      )}
    </div>
  )
}
