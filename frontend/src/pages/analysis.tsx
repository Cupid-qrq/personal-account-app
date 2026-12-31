import { useQuery } from '@tanstack/react-query'
import { useViewFlag } from '@/lib/location'
import { ArrowUpRight } from 'lucide-react'
import { WeekdayChart } from '@/components/charts'
import { Loading, ErrorState } from '@/components/shared'
import { categoryColor, chartAmount, dayLabel, money } from '@/lib/format'
import { request, monthQuery } from '@/lib/api'
import type { Patterns, Summary, OpenLedger } from '@/lib/types'
import { MonthComparison } from '@/components/month-comparison'
import { CategoryTimeline } from '@/components/category-timeline'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
export default function Analysis({
  data,
  onLedger,
  params,
  update,
}: {
  data: Summary
  onLedger: OpenLedger
  params: URLSearchParams
  update: (patch: Record<string, string | null>) => void
}) {
  const panel = ['compare', 'annual', 'timeline'].includes(params.get('panel') || '')
    ? params.get('panel')!
    : 'month'
  const pattern = useQuery({
    queryKey: ['patterns', data.month],
    queryFn: ({ signal }) =>
      request<Patterns>(`/patterns${monthQuery(data.month || '')}`, { signal }),
    enabled: panel === 'month',
  })
  const peak = [...data.daily].sort((a, b) => b.amount - a.amount)[0]
  const [income, setIncome] = useViewFlag('incomeView')
  const [frequency, setFrequency] = useViewFlag('byFrequency')
  const categories = income ? data.income_categories : data.categories
  const metrics = data.metrics
  const firstWeekday = data.month ? (new Date(`${data.month}-01T12:00:00`).getDay() + 6) % 7 : 0
  return (
    <Tabs
      className="analysis-content"
      value={panel}
      onValueChange={(value) => update({ panel: value === 'month' ? null : value })}
    >
      <TabsList
        aria-label="分析视图"
        className="analysis-tabs segment-slide"
        style={
          {
            '--segments': 4,
            '--chosen': ['month', 'timeline', 'compare', 'annual'].indexOf(panel),
          } as React.CSSProperties
        }
      >
        <TabsTrigger value="month">本月分析</TabsTrigger>
        <TabsTrigger value="timeline">分类趋势</TabsTrigger>
        <TabsTrigger value="compare">月份对照</TabsTrigger>
        <TabsTrigger value="annual">年度记录</TabsTrigger>
      </TabsList>
      <TabsContent value="timeline">
        <CategoryTimeline
          year={data.month!.slice(0, 4)}
          params={params}
          update={update}
          onLedger={onLedger}
        />
      </TabsContent>
      <TabsContent value="compare">
        <MonthComparison
          data={data}
          section="compare"
          params={params}
          update={update}
          onLedger={onLedger}
        />
      </TabsContent>
      <TabsContent value="annual">
        <MonthComparison
          data={data}
          section="annual"
          params={params}
          update={update}
          onLedger={onLedger}
        />
      </TabsContent>
      <TabsContent value="month">
        <div className="analysis-stats">
          {[
            ['有支出的天数', metrics.expense_days + ' / ' + data.coverage?.observed_days + ' 天'],
            ['日均支出', money(metrics.daily_average)],
            ['单笔支出中位数', metrics.median == null ? '—' : money(metrics.median)],
            [
              '平均每笔支出',
              metrics.expense_count ? money(metrics.expense / metrics.expense_count) : '—',
            ],
          ].map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <div className="analysis-top">
          <section className="paper-panel category-ranking-panel">
            <div className="panel-heading">
              <div>
                <h2>{income ? '收入来源' : '分类支出'}</h2>
                <p>按金额排序 · 点击查看账单</p>
              </div>
              <div className="range-control" role="group" aria-label="查看收入或支出">
                <button aria-pressed={!income} onClick={() => setIncome(false)}>
                  支出
                </button>
                <button aria-pressed={income} onClick={() => setIncome(true)}>
                  收入
                </button>
              </div>
            </div>
            <div className="category-ranking">
              {!categories.length && (
                <p className="quiet-note">本月暂无{income ? '收入' : '支出'}记录。</p>
              )}
              {categories.map((c, i) => (
                <button
                  key={c.name}
                  onClick={() => onLedger({ category: c.name, type: income ? '收入' : '支出' })}
                >
                  <span className="rank-index">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <div className="rank-label">
                      <strong>{c.name}</strong>
                      <span>
                        {money(c.amount)} <small>{c.share.toFixed(1)}%</small>
                      </span>
                    </div>
                    <div className="progress-track">
                      <i style={{ width: `${c.share}%`, background: categoryColor(c.name) }} />
                    </div>
                    <small>
                      {c.records} 笔 · 笔均 {money(c.amount / c.records)}
                    </small>
                  </div>
                  <ArrowUpRight size={16} />
                </button>
              ))}
            </div>
          </section>
          <section className="paper-panel weekday-panel">
            <div className="panel-heading">
              <div>
                <h2>一周的消费节奏</h2>
                <p>按星期汇总 · 人民币 / 元</p>
              </div>
            </div>
            <WeekdayChart data={data} onLedger={onLedger} />
          </section>
        </div>
        <div className="analysis-bottom">
          <section className="paper-panel calendar-panel">
            <div className="panel-heading">
              <div>
                <h2>消费日历</h2>
                <p>
                  {peak?.amount
                    ? `最高支出日 ${dayLabel(peak.date)} · ${money(peak.amount)}`
                    : '当月暂无支出'}
                </p>
              </div>
              <span className="calendar-hint">每日支出 · 元</span>
            </div>
            <div className="calendar-grid">
              {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
                <span className="calendar-weekday" key={d}>
                  {d}
                </span>
              ))}
              {Array.from({ length: firstWeekday }, (_, i) => (
                <span key={`blank-${i}`} />
              ))}
              {Array.from({ length: data.coverage?.month_days || 0 }, (_, i) => {
                const row = data.daily[i]
                return (
                  <button
                    key={i}
                    className={
                      row?.amount && row.amount === peak?.amount ? 'calendar-peak' : undefined
                    }
                    disabled={!row}
                    onClick={() => onLedger({ date: row.date, type: '支出' })}
                    aria-label={`${i + 1}日，${row ? money(row.amount) : '未收录'}，查看账单`}
                    title={`${i + 1}日 · ${row ? money(row.amount) : '未收录'}`}
                    style={{
                      background: row?.amount
                        ? `rgba(173,86,61,${0.06 + (row.amount / (peak?.amount || 1)) * 0.15})`
                        : undefined,
                    }}
                  >
                    <span className="calendar-date">
                      <b>{i + 1}</b>
                      {row?.amount && row.amount === peak?.amount ? <small>最高</small> : null}
                    </span>
                    <span className="calendar-amount">
                      {row ? (row.amount ? chartAmount(row.amount) : '—') : ''}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="calendar-footer">
              <p className="quiet-note">
                选择日期查看支出。短横线表示没有支出记录，灰色日期尚未收录。
              </p>
              <span className="calendar-key" aria-hidden="true">
                支出少 <i />
                <i />
                <i /> 多
              </span>
            </div>
          </section>
          <section className="paper-panel subcategory-panel">
            <div className="panel-heading">
              <div>
                <h2>二级分类明细</h2>
                <p>全部支出分类 · 点击查看账单</p>
              </div>
              <div className="range-control" role="group" aria-label="明细排序">
                <button aria-pressed={!frequency} onClick={() => setFrequency(false)}>
                  金额
                </button>
                <button aria-pressed={frequency} onClick={() => setFrequency(true)}>
                  笔数
                </button>
              </div>
            </div>
            {pattern.isPending ? (
              <Loading />
            ) : pattern.isError ? (
              <ErrorState error={pattern.error} retry={() => pattern.refetch()} />
            ) : (
              <div className="subcategories">
                {pattern.data.subcategories.length === 0 && (
                  <p className="quiet-note">本月暂无支出记录。</p>
                )}
                {[...pattern.data.subcategories]
                  .sort((a, b) => (frequency ? b.records - a.records : b.amount - a.amount))
                  .map((row, i) => (
                    <button
                      key={`${row.category}-${row.subcategory}`}
                      onClick={() =>
                        onLedger({
                          category: row.category,
                          subcategory: row.subcategory,
                          type: '支出',
                        })
                      }
                    >
                      <span className="rank-index">{String(i + 1).padStart(2, '0')}</span>
                      <span>
                        <strong>{row.subcategory}</strong>
                        <small>
                          {row.category} · {row.records} 笔 · 笔均 {money(row.amount / row.records)}
                        </small>
                      </span>
                      <b>{money(row.amount)}</b>
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                  ))}
              </div>
            )}
          </section>
        </div>
      </TabsContent>
    </Tabs>
  )
}
