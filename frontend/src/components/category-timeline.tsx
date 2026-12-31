import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ArrowUpRight, Download } from 'lucide-react'
import { annualQuery } from '@/lib/report'
import { categoryColor, chartAmount, exportCsv, money, percent } from '@/lib/format'
import type { OpenLedger, UpdateParams, YearReview } from '@/lib/types'
import { Choice, ErrorState, Loading } from './shared'

type Props = { params: URLSearchParams; update: UpdateParams; onLedger: OpenLedger }
export function CategoryTimeline({ year, ...props }: Props & { year: string }) {
  const query = useQuery(annualQuery(year))
  if (query.isPending) return <Loading />
  if (query.isError) return <ErrorState error={query.error} retry={() => query.refetch()} />
  return <Timeline review={query.data} {...props} />
}

function Timeline({ review, params, update, onLedger }: Props & { review: YearReview }) {
  const income = params.get('flow') === 'income'
  const type = income ? '收入' : '支出'
  const options = income ? review.income_categories : review.categories
  const selected = options.find((c) => c.name === params.get('series')) || options[0]
  const counting = params.get('measure') === 'count'
  const rows = review.series.filter((r) => r.type === type && r.category === selected?.name)
  const subs = review.breakdown.filter((r) => r.category === selected?.name)
  const child = income
    ? undefined
    : subs.find((r) => r.subcategory === params.get('child'))?.subcategory
  const group = child ? rows.filter((r) => r.subcategory === child) : rows
  const total = group.reduce((sum, r) => sum + Math.round(100 * r.amount), 0) / 100
  const count = group.reduce((sum, r) => sum + r.records, 0)
  const category = selected?.name
  const months = review.months.map((period, index) => {
    const parts = group.filter((row) => row.month === period.month)
    const amount = parts.reduce((sum, r) => sum + Math.round(100 * r.amount), 0) / 100
    const records = parts.reduce((sum, r) => sum + r.records, 0)
    return { period, index, amount, records, value: counting ? records : amount }
  })
  const present = months.filter((m) => m.records > 0)
  const peak = Math.max(0, ...months.map((m) => m.value))
  const color = categoryColor(category || '其它')
  const selection = { category, subcategory: child, type }
  const title = category + (child ? ' / ' + child : '')
  const yearTotal = income ? review.metrics.income : review.metrics.expense
  const exportSeries = () =>
    exportCsv(
      months.map(({ period, amount, records }) => ({
        月份: period.month,
        状态: period.missing ? '无记录' : period.partial ? '部分月份' : '整月',
        收支: type,
        分类: category,
        二级分类: child || '',
        金额: period.missing ? '' : amount,
        笔数: period.missing ? '' : records,
        笔均: records ? Number((amount / records).toFixed(2)) : '',
      })),
      review.year + '-分类趋势.csv',
    )
  return (
    <section className="timeline paper-panel">
      <div className="figure-heading">
        <h2>{review.year} 年分类趋势</h2>
        <div className="range-control" role="group" aria-label="趋势收支">
          {['支出', '收入'].map((label) => (
            <button
              key={label}
              aria-pressed={type === label}
              onClick={() =>
                update({ flow: label === '收入' ? 'income' : null, series: null, child: null })
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="timeline-choices">
        {options.map((c) => (
          <button
            key={c.name}
            aria-pressed={category === c.name}
            onClick={() => update({ series: c.name, child: null })}
          >
            <i style={{ background: categoryColor(c.name) }} />
            {c.name}
          </button>
        ))}
        {!income && subs.length > 0 && (
          <Choice
            label="选择趋势二级分类"
            value={child ? 'sub:' + child : 'all'}
            items={[
              { value: 'all', label: '全部二级分类' },
              ...subs.map((s) => ({ value: 'sub:' + s.subcategory, label: s.subcategory })),
            ]}
            onChange={(v) => update({ child: v === 'all' ? null : v.slice(4) })}
          />
        )}
      </div>
      {!selected ? (
        <p className="quiet-note">本年度暂无{type}记录。</p>
      ) : (
        <>
          <div className="timeline-title">
            <div>
              <button
                className="atlas-link"
                onClick={() => onLedger({ ...selection, scope: 'year' })}
              >
                {title} · {count} 笔 <ArrowUpRight size={15} />
              </button>
              <strong>{money(total)}</strong>
              <p>
                {present.length} 个月有记录
                {yearTotal > 0
                  ? '，占年度' + type + '的 ' + percent((100 * total) / yearTotal)
                  : ''}
                {count ? '，笔均 ' + money(total / count) : ''}
              </p>
            </div>
            <div className="range-control" role="group" aria-label="趋势指标">
              <button aria-pressed={!counting} onClick={() => update({ measure: null })}>
                金额
              </button>
              <button aria-pressed={counting} onClick={() => update({ measure: 'count' })}>
                笔数
              </button>
            </div>
          </div>
          <div className="timeline-plot" key={type + title + counting}>
            {months.map(({ period, index, amount, records, value }) => (
              <button
                disabled={!records}
                key={period.month}
                aria-label={
                  period.month +
                  (period.missing ? ' 无记录' : ' ' + money(amount) + '，' + records + ' 笔')
                }
                title={period.missing ? '未收录' : money(amount) + ' · ' + records + ' 笔'}
                onClick={() => onLedger({ ...selection, month: period.month })}
              >
                <span>
                  <b style={{ height: (100 * value) / (peak || 1) + '%', background: color }}>
                    <em>{period.missing ? '—' : counting ? records : chartAmount(value)}</em>
                  </b>
                </span>
                <small>
                  {index + 1} 月{!period.missing && period.partial ? '*' : ''}
                </small>
              </button>
            ))}
          </div>
          <div className="timeline-caption">
            <span>
              点击月份查看账单
              {review.metrics.complete_months < 12 ? '。* 表示部分月份，— 表示该月无记录。' : ''}
            </span>
            <button className="atlas-link" onClick={exportSeries}>
              <Download size={14} />
              导出趋势
            </button>
          </div>
          <div className="timeline-detail">
            {present.map(({ period, amount, records, index }) => (
              <button
                key={period.month}
                onClick={() => onLedger({ ...selection, month: period.month })}
              >
                <span>{index + 1} 月</span>
                <small>{records} 笔</small>
                <b>{money(amount)}</b>
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
