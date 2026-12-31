import { useQuery } from '@tanstack/react-query'
import { Download, ArrowLeftRight, ArrowUpRight } from 'lucide-react'
import { Button } from './ui/button'
import { Choice, ErrorState, Loading } from './shared'
import { request } from '@/lib/api'
import { exportCsv, money, monthLabel, pad } from '@/lib/format'
import type { Summary, OpenLedger } from '@/lib/types'
import { useViewFlag } from '@/lib/location'

type Metrics = { income: number; expense: number; balance: number; records: number }
type Comparison = {
  month: string
  against: string
  mode: string
  changes: {
    category: string
    subcategory: string
    current: number
    previous: number
    delta: number
    current_count: number
    previous_count: number
  }[]
  current: Metrics
  previous: Metrics
  days: number
  comparable: boolean
  delta: { expense_percent: number | null; income: number; expense: number; balance: number }
  categories: { name: string; current: number; previous: number; delta: number }[]
  history: (
    | { month: string; missing: true }
    | ({
        month: string
        missing: false
        partial: boolean
        days: number
        budget: number
        budget_remaining: number
      } & Metrics)
  )[]
}
export function MonthComparison({
  data,
  section,
  params,
  update,
  onLedger,
}: {
  onLedger: OpenLedger
  data: Summary
  section: 'compare' | 'annual'
  params: URLSearchParams
  update: (patch: Record<string, string | null>) => void
}) {
  const choices = data.months.filter((m) => m !== data.month)
  const previous = choices.filter((m) => m < data.month!).at(-1) || choices.at(-1) || data.month!
  const picked = params.get('against') || previous
  const against = choices.includes(picked) ? picked : previous
  const mode = params.get('mode') === 'full' ? 'full' : 'same_days'
  const selectedYear = data.month!.slice(0, 4)
  const [overOnly, setOverOnly] = useViewFlag('overOnly')
  const order = params.get('compareSort') || 'current'
  const query = useQuery({
    queryKey: ['comparison', data.month, against, mode, section],
    queryFn: ({ signal }) =>
      request<Comparison>(
        `/comparison?${new URLSearchParams({ month: data.month!, against, mode, include_history: String(section === 'annual') })}`,
        { signal },
      ),
    enabled: !!data.month,
  })
  const periods = (query.data?.history ?? []).filter((row) => row.month.startsWith(selectedYear))
  const overspent = periods.filter((row) => !row.missing && row.budget_remaining < 0)
  const visible = overOnly ? overspent : periods
  const largest = Math.max(
    1,
    ...(query.data?.categories ?? []).flatMap((c) => [c.current, c.previous]),
  )
  function drill(month: string, category: string) {
    onLedger({
      month,
      category,
      type: '支出',
      ...(mode === 'same_days' && query.data ? { end: month + '-' + pad(query.data.days) } : {}),
    })
  }
  return (
    <section className="paper-panel month-comparison">
      <div className="panel-heading">
        <div>
          <h2>{section === 'annual' ? selectedYear + ' 年预算执行' : '月度收支对照'}</h2>
          <p>
            {section === 'annual'
              ? '选择月份核对收支或筛出超预算月份。'
              : '选择对比月份，点金额查看构成差额的账单。'}
          </p>
        </div>
      </div>
      {section === 'compare' && choices.length > 0 && (
        <div className="comparison-controls">
          <span>{monthLabel(data.month!)}</span>
          <button
            className="exchange-months"
            title="交换对比月份"
            aria-label="交换对比月份"
            onClick={() => update({ month: against, against: data.month! })}
          >
            <ArrowLeftRight size={16} />
          </button>
          <Choice
            label="对比月份"
            value={against}
            onChange={(value) => update({ against: value })}
            items={[...choices].reverse().map((value) => ({ value, label: monthLabel(value) }))}
          />
          <div className="comparison-modes" role="group" aria-label="比较口径">
            <button aria-pressed={mode === 'same_days'} onClick={() => update({ mode: null })}>
              相同天数
            </button>
            <button aria-pressed={mode === 'full'} onClick={() => update({ mode: 'full' })}>
              各月全部记录
            </button>
          </div>
        </div>
      )}
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <>
          {section === 'compare' &&
            (choices.length > 0 ? (
              <>
                <p className="comparison-scope">
                  {mode === 'same_days'
                    ? `两个月均按 1—${query.data.days} 日比较`
                    : query.data.comparable
                      ? '两个月均按整月记录比较'
                      : '包含尚未完成的月份，仅展示已有记录，不计算涨跌百分比'}
                </p>
                <div className="compare-metrics" key={against + mode + data.month}>
                  {(['expense', 'income', 'balance'] as const).map((key, i) => (
                    <div key={key}>
                      <span>{['支出', '收入', '结余'][i]}</span>
                      <strong>{money(query.data.current[key])}</strong>
                      <small>对比月 {money(query.data.previous[key])}</small>
                      <b
                        className={
                          query.data.delta[key] === 0
                            ? ''
                            : key === 'expense'
                              ? query.data.delta[key] < 0
                                ? 'good'
                                : 'warm'
                              : query.data.delta[key] > 0
                                ? 'good'
                                : 'warm'
                        }
                      >
                        {query.data.delta[key] > 0 ? '+' : ''}
                        {money(query.data.delta[key])}
                      </b>
                    </div>
                  ))}
                </div>
                {query.data.changes[0]?.delta !== 0 && query.data.changes[0] && (
                  <div className="change-story">
                    <strong>变化最大</strong>
                    <span>
                      {query.data.changes[0].category} / {query.data.changes[0].subcategory}
                    </span>
                    <b>
                      {query.data.changes[0].delta > 0 ? '增加' : '减少'}{' '}
                      {money(Math.abs(query.data.changes[0].delta))}
                    </b>
                  </div>
                )}
                <div className="comparison-sort">
                  <h3>一级分类</h3>
                  <Choice
                    label="分类对照排序"
                    value={order}
                    items={[
                      { value: 'current', label: '按当前金额' },
                      { value: 'delta', label: '按变化幅度' },
                    ]}
                    onChange={(value) => update({ compareSort: value })}
                  />
                </div>
                <div className="category-comparison">
                  {[...query.data.categories]
                    .sort((a, b) =>
                      order === 'delta'
                        ? Math.abs(b.delta) - Math.abs(a.delta)
                        : b.current - a.current,
                    )
                    .map((c) => (
                      <div key={c.name}>
                        <span>{c.name}</span>
                        <div
                          className="compare-bars"
                          role="img"
                          aria-label={`${c.name}，当前月 ${money(c.current)}，对比月 ${money(c.previous)}`}
                        >
                          <i
                            style={{
                              width: `${(100 * c.current) / largest}%`,
                            }}
                          />
                          <i
                            style={{
                              width: `${(100 * c.previous) / largest}%`,
                            }}
                          />
                        </div>
                        <span className="comparison-values">
                          <button
                            disabled={!c.current}
                            aria-label={data.month + ' ' + c.name + ' ' + money(c.current)}
                            onClick={() => drill(data.month!, c.name)}
                          >
                            {money(c.current)}
                          </button>
                          <button
                            disabled={!c.previous}
                            aria-label={against + ' ' + c.name + ' ' + money(c.previous)}
                            onClick={() => drill(against, c.name)}
                          >
                            对比 {money(c.previous)}
                          </button>
                        </span>
                        <b>
                          {c.delta > 0 ? '+' : ''}
                          {money(c.delta)}
                        </b>
                      </div>
                    ))}
                </div>
                <p className="quiet-note">
                  暖棕色为当前月，浅灰色为对比月。
                  {query.data.delta.expense_percent !== null
                    ? `支出变化 ${query.data.delta.expense_percent > 0 ? '+' : ''}${query.data.delta.expense_percent.toFixed(1)}%。`
                    : '没有可用的支出变化百分比。'}
                </p>
                <ChangesByCategory comparison={query.data} onLedger={onLedger} />
              </>
            ) : (
              <p className="quiet-note">导入第二个月的账单后，可比较月份。</p>
            ))}
          {section === 'annual' && (
            <>
              <div className="history-heading">
                <div className="range-control" role="group" aria-label="预算执行筛选">
                  <button aria-pressed={!overOnly} onClick={() => setOverOnly(false)}>
                    全部月份
                  </button>
                  <button aria-pressed={overOnly} onClick={() => setOverOnly(true)}>
                    超预算 · {overspent.length}
                  </button>
                </div>
                <Button
                  variant="ghost"
                  disabled={!visible.length}
                  aria-label="导出当前预算记录"
                  onClick={() =>
                    exportCsv(
                      visible.map((r) =>
                        r.missing
                          ? {
                              月份: r.month,
                              状态: '缺少账单',
                              收入: '',
                              支出: '',
                              结余: '',
                              预算: '',
                              剩余预算: '',
                            }
                          : {
                              月份: r.month,
                              状态: r.partial ? `记录至${r.days}日` : '整月',
                              收入: r.income,
                              支出: r.expense,
                              结余: r.balance,
                              预算: r.budget,
                              剩余预算: r.budget_remaining,
                            },
                      ),
                      selectedYear + (overOnly ? '-超预算月份' : '-年度收支与预算') + '.csv',
                    )
                  }
                >
                  <Download size={14} />
                  导出
                </Button>
              </div>
              {overOnly && !overspent.length && (
                <p className="quiet-note">这一年还没有超预算的月份。</p>
              )}
              <div
                className="history-table-wrap"
                tabIndex={0}
                role="region"
                aria-label="年度收支与预算表格"
              >
                <table className="history-table">
                  <caption className="sr-only">年度收支与预算</caption>
                  <thead>
                    <tr>
                      {['月份', '收入', '支出', '结余', '预算', '剩余额度'].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.month}>
                        <th scope="row">
                          {r.missing ? (
                            Number(r.month.slice(-2)) + ' 月'
                          ) : (
                            <button
                              className="history-month"
                              aria-label={'查看' + r.month + '的账单'}
                              onClick={() => onLedger({ month: r.month })}
                            >
                              {Number(r.month.slice(-2))} 月 <ArrowUpRight size={13} />
                            </button>
                          )}
                          <small>
                            {r.missing ? '缺少账单' : r.partial ? `截至 ${r.days} 日` : '整月'}
                          </small>
                        </th>
                        {r.missing ? (
                          <td colSpan={5}>—</td>
                        ) : (
                          [r.income, r.expense, r.balance, r.budget, r.budget_remaining].map(
                            (v, i) => (
                              <td
                                key={i}
                                data-label={['收入', '支出', '结余', '预算', '预算剩余'][i]}
                                className={i === 4 ? (v < 0 ? 'expense' : 'income') : ''}
                              >
                                {money(v)}
                                {i === 4 && (
                                  <span className="history-dose">
                                    <i
                                      style={{
                                        width: Math.min(100, (r.expense / r.budget) * 100) + '%',
                                      }}
                                    />
                                  </span>
                                )}
                              </td>
                            ),
                          )
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

function ChangesByCategory({
  comparison: c,
  onLedger,
}: {
  comparison: Comparison
  onLedger: OpenLedger
}) {
  const [expanded, setExpanded] = useViewFlag('compareAll')
  const shown = expanded ? c.changes : c.changes.slice(0, 6)
  if (!shown.length) return null
  const rises = c.changes
    .filter((r) => r.delta > 0)
    .reduce((total, r) => total + Math.round(r.delta * 100), 0)
  const drops = c.changes
    .filter((r) => r.delta < 0)
    .reduce((total, r) => total - Math.round(r.delta * 100), 0)
  const link = (month: string, row: Comparison['changes'][number]) =>
    onLedger({
      month,
      type: '支出',
      category: row.category,
      subcategory: row.subcategory,
      ...(c.mode === 'same_days' ? { end: month + '-' + pad(c.days) } : {}),
    })
  return (
    <section className="change-list">
      <div className="figure-heading">
        <h3>二级分类变动</h3>
        <button
          className="atlas-link"
          onClick={() =>
            exportCsv(
              c.changes.map((row) => ({
                分类: row.category,
                二级分类: row.subcategory,
                当前月份: c.month,
                对比月份: c.against,
                范围: c.mode === 'same_days' ? '前 ' + c.days + ' 天' : '各月全部记录',
                当前支出: row.current,
                当前笔数: row.current_count,
                对比支出: row.previous,
                对比笔数: row.previous_count,
                差额: row.delta,
              })),
              c.month + '-对比-' + c.against + '.csv',
            )
          }
        >
          <Download size={14} />
          导出对照
        </button>
      </div>
      <p>
        各项增加合计 {money(rises / 100)}，减少合计 {money(drops / 100)}。点击金额可查看对应账单。
      </p>
      <div className="change-row change-title">
        <span>分类</span>
        <span>{c.month}</span>
        <span>{c.against}</span>
        <span>差额</span>
      </div>
      {shown.map((row) => (
        <div key={JSON.stringify([row.category, row.subcategory])} className="change-row">
          <div>
            <b>{row.subcategory}</b>
            <small>{row.category}</small>
          </div>
          {(['current', 'previous'] as const).map((key) => {
            const month = key === 'current' ? c.month : c.against
            const count = key === 'current' ? row.current_count : row.previous_count
            return (
              <button
                key={key}
                disabled={!count}
                aria-label={
                  month +
                  ' ' +
                  row.category +
                  ' ' +
                  row.subcategory +
                  ' ' +
                  count +
                  ' 笔，' +
                  money(row[key])
                }
                onClick={() => link(month, row)}
              >
                <b>{money(row[key])}</b>
                <small>{count} 笔</small>
              </button>
            )
          })}
          <b className={row.delta < 0 ? 'good' : row.delta > 0 ? 'expense' : ''}>
            {row.delta > 0 ? '+' : ''}
            {money(row.delta)}
          </b>
        </div>
      ))}
      {c.changes.length > 6 && (
        <button
          className="atlas-link"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起明细' : '展开全部 ' + c.changes.length + ' 项'}
        </button>
      )}
    </section>
  )
}
