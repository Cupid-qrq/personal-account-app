import { useId, useState } from 'react'
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ArrowRight, Table2 } from 'lucide-react'
import { ChartActivation } from './chart-activation'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { categoryColor, chartAmount, dayLabel, money, monthLabel, pad, percent } from '@/lib/format'
import { useViewFlag, useViewSetting } from '@/lib/location'
import type { Category, OpenLedger, Summary } from '@/lib/types'

export const axis = { fill: '#68645e', fontSize: 12, fontFamily: 'var(--font-sans)' }
const rust = '#c06140',
  muted = '#98948b'
export function PlotTip({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: readonly {
    name?: string | number
    value?: unknown
    dataKey?: unknown
    color?: string
    payload?: { date?: string; partial?: boolean }
  }[]
  label?: string | number
}) {
  if (!active || !payload?.length) return null
  const date = payload[0]?.payload?.date
  return (
    <div className="chart-tooltip">
      <strong>
        {date ? dayLabel(date) : label}
        {payload[0]?.payload?.partial ? ' · 部分记录' : ''}
      </strong>
      {payload
        .filter((item) => typeof item.value === 'number')
        .map((item) => (
          <div key={String(item.dataKey)}>
            <span>
              <i style={{ background: item.color }} />
              {item.name}
            </span>
            <b>{money(Number(item.value))}</b>
          </div>
        ))}
    </div>
  )
}

export function Segments({
  mode,
  setMode,
  options,
  label,
  target,
}: {
  mode: string
  setMode: (mode: string) => void
  options: Record<string, string>
  label: string
  target: string
}) {
  return (
    <Tabs className="atlas-toggle" value={mode} onValueChange={setMode}>
      <TabsList
        aria-label={label}
        className="segment-slide"
        style={
          {
            '--segments': Object.keys(options).length,
            '--chosen': Object.keys(options).indexOf(mode),
          } as React.CSSProperties
        }
      >
        {Object.entries(options).map(([key, value]) => (
          <TabsTrigger key={key} id={target + '-' + key} aria-controls={target} value={key}>
            {value}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

function recentPeriods(data: Summary) {
  const [year, month] = data.month!.split('-').map(Number)
  const indexed = new Map(data.trend.map((m) => [m.month, m]))
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(year, month - 6 + i, 1)
    const key = d.getFullYear() + '-' + pad(d.getMonth() + 1)
    return { key, row: indexed.get(key), label: d.getMonth() + 1 + '月' }
  })
}

type Periods = ReturnType<typeof recentPeriods>
function HalfYear({
  periods,
  onLedger,
  table,
  days,
}: {
  periods: Periods
  onLedger: OpenLedger
  table: boolean
  days?: number
}) {
  const [focus, setFocus] = useState(5)
  const peak = Math.max(1, ...periods.map((p) => p.row?.expense ?? 0))
  const pick = periods[focus]
  if (table)
    return (
      <div className="plot-data" role="region" tabIndex={0} aria-label="近半年支出数据">
        <table>
          <thead>
            <tr>
              <th>月份</th>
              <th>收入</th>
              <th>支出</th>
              <th>结余</th>
            </tr>
          </thead>
          <tbody>
            {periods.map(({ key, row }) => (
              <tr key={key}>
                <td>
                  <button disabled={!row} onClick={() => onLedger({ month: key })}>
                    {key}
                  </button>
                </td>
                {row ? (
                  <>
                    <td>{money(row.income)}</td>
                    <td>{money(row.expense)}</td>
                    <td>{money(row.balance)}</td>
                  </>
                ) : (
                  <td colSpan={3}>无记录</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  return (
    <figure className="half-year">
      <div className="half-bars" onPointerLeave={() => setFocus(5)} onBlur={() => setFocus(5)}>
        {periods.map(({ key, row, label }, i) => (
          <button
            key={key}
            disabled={!row}
            data-active={i === focus}
            aria-label={
              monthLabel(key) + (row ? '，支出 ' + money(row.expense) + '，查看明细' : '，无记录')
            }
            onPointerEnter={() => row && setFocus(i)}
            onFocus={() => setFocus(i)}
            onClick={() => onLedger({ month: key, type: '支出' })}
          >
            <span
              className="half-column"
              style={
                {
                  '--month-sum': (100 * (row?.expense || 0)) / peak + '%',
                  '--step': i,
                } as React.CSSProperties
              }
            >
              <span>{row ? chartAmount(row.expense) : '—'}</span>
              <i />
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <figcaption>
        {monthLabel(pick.key)}
        {focus === 5 && days ? ' · 截至 ' + days + ' 日' : ''}
        {pick.row && <span>支出 {money(pick.row.expense)}</span>}
      </figcaption>
    </figure>
  )
}

export function CashChart({ data, onLedger }: { data: Summary; onLedger: OpenLedger }) {
  const periods = recentPeriods(data)
  const history = periods.some((p, i) => i !== 5 && p.row)
  const oneDay = data.daily.length === 1
  const initial = oneDay ? (history ? 'six' : 'daily') : 'cumulative'
  const options: Record<string, string> = {}
  if (!oneDay) options.cumulative = '累计'
  options.daily = oneDay ? '当日' : '每日'
  if (history) options.six = '近半年'
  const [mode, setMode] = useViewSetting('plot', initial, Object.keys(options))
  const [table, setTable] = useViewFlag('table')
  const tabs = Object.keys(options).length > 1
  const isTotal = !oneDay && mode === 'cumulative'
  const key = isTotal ? 'cumulative' : 'amount'
  const target = useId()
  const rows = data.daily.map((day, i) => ({
    date: day.date,
    label: Number(day.date.slice(5, 7)) + '/' + Number(day.date.slice(8)),
    today: day[key],
    previous: data.previous_daily[i]?.[key] ?? null,
  }))
  const last = rows.at(-1)
  const previous = !!data.previous_daily.length
  const label = Number(data.month?.slice(-2)) + ' 月'
  const lastLabel = Number(data.comparison?.month.slice(-2)) + ' 月'
  return (
    <section className="flow-figure">
      <div className="figure-heading">
        <h2>{oneDay && mode !== 'six' ? '当日支出' : '支出走势'}</h2>
        <div className="figure-tools">
          <button
            title={table ? '查看图表' : '查看数据表'}
            aria-label={table ? '查看图表' : '查看数据表'}
            aria-pressed={table}
            onClick={() => setTable(!table)}
          >
            <Table2 size={15} />
          </button>
          {tabs && (
            <Segments
              mode={mode}
              setMode={setMode}
              target={target}
              label="支出走势"
              options={options}
            />
          )}
        </div>
      </div>
      <div
        className="flow-body"
        id={target}
        role={!tabs ? undefined : 'tabpanel'}
        aria-labelledby={!tabs ? undefined : target + '-' + mode}
      >
        {mode === 'six' ? (
          <HalfYear
            periods={periods}
            table={table}
            days={data.coverage?.is_partial ? data.coverage.observed_days : undefined}
            onLedger={onLedger}
          />
        ) : table ? (
          <div className="plot-data" tabIndex={0} role="region" aria-label="支出走势数据">
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>{label}</th>
                  {previous && <th>{lastLabel}同日</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.date}>
                    <td>
                      <button onClick={() => onLedger({ date: r.date, type: '支出' })}>
                        {dayLabel(r.date)}
                        <ArrowRight size={13} />
                      </button>
                    </td>
                    <td>{money(r.today)}</td>
                    {previous && <td>{r.previous === null ? '—' : money(r.previous)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : oneDay ? (
          <div className="single-day">
            <button onClick={() => onLedger({ date: rows[0].date, type: '支出' })}>
              <span>
                {dayLabel(rows[0].date)} · {data.metrics.expense_count} 笔支出
                <ArrowRight size={16} />
              </span>
              <strong>{money(rows[0].today)}</strong>
            </button>
            <p>已收录 1 天，更多日期有记录后将展示走势。</p>
          </div>
        ) : (
          <>
            <div key={data.month + ':' + mode} className="flow-canvas">
              <ResponsiveContainer height="100%" width="100%" minWidth={0}>
                <ComposedChart
                  data={rows}
                  margin={{ top: 14, right: 18, bottom: 4, left: 0 }}
                  accessibilityLayer
                >
                  <ChartActivation
                    rows={rows.map((row) => ({
                      label: row.label,
                      values: [row.today, row.previous],
                    }))}
                    bars={!isTotal}
                    jump={(index) => onLedger({ date: rows[index].date, type: '支出' })}
                  />
                  <defs>
                    <linearGradient id="cash-fill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={rust} stopOpacity={0.15} />
                      <stop offset="100%" stopColor={rust} stopOpacity={0.018} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#dedbd5" />
                  <XAxis
                    dataKey="label"
                    axisLine={{ stroke: '#c8c4bc' }}
                    tickLine={false}
                    tickMargin={10}
                    minTickGap={21}
                    tick={axis}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={axis}
                    axisLine={false}
                    tickLine={false}
                    width="auto"
                    tickCount={6}
                    tickMargin={10}
                    tickFormatter={chartAmount}
                  />
                  <Tooltip
                    content={<PlotTip />}
                    isAnimationActive={false}
                    cursor={{
                      stroke: '#c6b6a6',
                      strokeDasharray: '3 3',
                      fill: 'rgba(170,123,85,.06)',
                    }}
                  />
                  {previous && (
                    <Line
                      name={isTotal ? '上月累计' : '上月当日'}
                      dataKey="previous"
                      stroke={muted}
                      strokeWidth={1.7}
                      strokeDasharray="5 5"
                      type="monotone"
                      dot={rows.length === 1 ? { r: 3 } : false}
                      activeDot={{ r: 4 }}
                      isAnimationActive={false}
                    />
                  )}
                  {isTotal ? (
                    <Area
                      dataKey="today"
                      name="本月累计"
                      stroke={rust}
                      strokeWidth={2.4}
                      fill="url(#cash-fill)"
                      type="monotone"
                      isAnimationActive={false}
                      activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--background)' }}
                      dot={(p: { cx?: number; cy?: number; index?: number }) =>
                        p.index === rows.length - 1 ? (
                          <circle
                            key={p.index}
                            cx={p.cx}
                            cy={p.cy}
                            r={4.5}
                            fill={rust}
                            stroke="white"
                            strokeWidth={1.4}
                          />
                        ) : (
                          <g key={p.index} />
                        )
                      }
                    />
                  ) : (
                    <Bar
                      name="本月当日"
                      dataKey="today"
                      fill={rust}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="plot-key">
              <span>
                <i />
                本月
              </span>
              {previous && (
                <span>
                  <i className="past" />
                  上月
                </span>
              )}
            </div>
            <p className="sr-only">
              {last && dayLabel(last.date)}
              {isTotal ? '累计' : '当日'}支出 {money(last?.today || 0)}。可切换数据表按日查看账单。
            </p>
          </>
        )}
      </div>
    </section>
  )
}

export function Breakdown({
  categories,
  total,
  onSelect,
  caption = '本月支出',
}: {
  categories: Category[]
  total: number
  caption?: string
  onSelect: (name: string) => void
}) {
  const [hover, setHover] = useState<string | null>(null)
  const focus = categories.find((c) => c.name === hover)
  const active = focus?.amount ?? total
  let at = 0
  const sections = categories.map((c) => {
    const start = at,
      size = total === 0 ? 0 : (100 * c.amount) / total
    at += size
    return { ...c, start, size }
  })
  if (!categories.length || !total) return <div className="absent-chart">暂无{caption}记录</div>
  return (
    <div className="ring-and-key">
      <div className="donut-graphic">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          {sections.map((c) => {
            const length = c.size - (sections.length > 1 ? Math.min(c.size * 0.18, 0.46) : 0)
            return (
              <circle
                key={c.name}
                cx="60"
                cy="60"
                r="48"
                pathLength="100"
                transform="rotate(-90 60 60)"
                strokeDasharray={length + ' ' + (100 - length)}
                strokeDashoffset={-c.start}
                stroke={categoryColor(c.name)}
                strokeWidth={c.name === hover ? 23 : 20}
                fill="none"
                opacity={!focus || c.name === hover ? 1 : 0.52}
                onMouseEnter={() => setHover(c.name)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSelect(c.name)}
              />
            )
          })}
        </svg>
        <div className="ring-label">
          <b
            key={active}
            style={{ '--digits': Math.max(9, money(active).length) } as React.CSSProperties}
          >
            {money(active)}
          </b>
          <span>{focus ? focus.name + ' · ' + focus.records + ' 笔' : caption}</span>
        </div>
      </div>
      <div className="ring-key">
        {sections.map((c) => (
          <button
            key={c.name}
            onMouseEnter={() => setHover(c.name)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(c.name)}
            onBlur={() => setHover(null)}
            onClick={() => onSelect(c.name)}
            title={c.name + ' · ' + c.records + ' 笔 · ' + money(c.amount)}
            aria-label={
              '查看' +
              c.name +
              '明细，' +
              c.records +
              ' 笔，' +
              money(c.amount) +
              '，占 ' +
              c.share +
              '%'
            }
          >
            <i style={{ backgroundColor: categoryColor(c.name) }} />
            <span>{c.name}</span>
            <small>{c.share.toFixed(1)}%</small>
            <b>{money(c.amount)}</b>
          </button>
        ))}
      </div>
    </div>
  )
}

export function CategoryChart({
  data,
  onAnalysis,
  onLedger,
}: {
  data: Summary
  onAnalysis: () => void
  onLedger: OpenLedger
}) {
  const only =
    data.categories.length === 1 &&
    data.metrics.expense > 0 &&
    data.budget &&
    data.budget > data.metrics.expense
      ? data.categories[0]
      : null
  const ratio = only ? (100 * only.amount) / data.budget! : 0
  return (
    <section className="category-figure">
      <div className="figure-heading">
        <h2>{only ? '分类与预算' : '支出分类'}</h2>
        <button className="atlas-link" onClick={onAnalysis}>
          查看分析
          <ArrowRight size={15} />
        </button>
      </div>
      {only ? (
        <div className="ring-and-key single-breakdown">
          <button
            className="donut-graphic"
            aria-label={only.name + '支出 ' + money(only.amount) + '，占预算 ' + percent(ratio)}
            onClick={() => onLedger({ category: only.name, type: '支出' })}
          >
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="48" fill="none" stroke="#eae6dc" strokeWidth="17" />
              <circle
                cx="60"
                cy="60"
                r="48"
                fill="none"
                stroke={categoryColor(only.name)}
                strokeWidth="17"
                pathLength="100"
                strokeDasharray={ratio + ' 100'}
                transform="rotate(-90 60 60)"
              />
            </svg>
            <span className="ring-label">
              <b>{percent(ratio)}</b>
              <span>预算已用</span>
            </span>
          </button>
          <div className="plan-key">
            <button onClick={() => onLedger({ category: only.name, type: '支出' })}>
              <i style={{ background: categoryColor(only.name) }} />
              <span>
                {only.name} · {only.records} 笔
              </span>
              <b>{money(only.amount)}</b>
            </button>
            <span>
              <i />
              预算剩余<b>{money(data.budget! - only.amount)}</b>
            </span>
            <small>月预算 {money(data.budget!)}</small>
          </div>
        </div>
      ) : (
        <Breakdown
          categories={data.categories}
          total={data.metrics.expense}
          onSelect={(category) => onLedger({ type: '支出', category })}
        />
      )}
    </section>
  )
}
