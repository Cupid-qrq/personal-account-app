import { ArrowUpRight, ArrowRight, Pencil, TrendingDown, TrendingUp } from 'lucide-react'
import { useIdentity } from '@/lib/auth'
import { dayLabel, money, percent } from '@/lib/format'
import type { OpenLedger, Summary, Transaction } from '@/lib/types'
import { CashChart, CategoryChart } from '@/components/flow-chart'
import { EntryList } from '@/components/entry-list'
import { Metric } from '@/components/metric'
import { BudgetProgress } from '@/components/budget'

type Props = {
  data: Summary
  onLedger: OpenLedger
  prepareLedger: () => void
  onDetail: (row: Transaction) => void
  onBudget: () => void
  onReview: () => void
  onAnalysis: () => void
  onAnnual: () => void
}

export default function Overview({
  data,
  onLedger,
  prepareLedger,
  onDetail,
  onBudget,
  onReview,
  onAnalysis,
  onAnnual,
}: Props) {
  const { isAdmin } = useIdentity()
  const { metrics: m, coverage, comparison } = data
  const change = m.expense_change
  const budget = data.budget || 0
  const used = budget > 0 ? (100 * m.expense) / budget : 0
  const left = Number((budget - m.expense).toFixed(2))
  const peak = data.daily.reduce((a, b) => (a.amount >= b.amount ? a : b), data.daily[0])
  const note = data.review?.note
  return (
    <div className="monthly-page">
      <div className="money-summary" key={data.month}>
        <Metric
          label="本月支出"
          tone="expense"
          value={m.expense}
          onClick={() => onLedger({ type: '支出' })}
        >
          {change === null ? (
            m.expense_count + ' 笔支出'
          ) : (
            <span
              title={
                '上月' +
                (comparison?.partial ? '同期' : '') +
                '支出 ' +
                money(comparison?.expense || 0)
              }
            >
              {change < 0 ? (
                <TrendingDown size={15} />
              ) : change > 0 ? (
                <TrendingUp size={15} />
              ) : null}
              较上月{coverage?.is_partial ? '同期' : ''}
              {change === 0 ? '持平' : (change > 0 ? '增加 ' : '减少 ') + percent(Math.abs(change))}
            </span>
          )}
        </Metric>
        <Metric
          label="本月收入"
          tone="income"
          value={m.income}
          onClick={() => onLedger({ type: '收入' })}
        >
          {m.income_count} 笔收入
        </Metric>
        <Metric label="本月结余" value={m.balance} onClick={() => onLedger()}>
          {m.income ? '结余率 ' + percent(m.saving_rate) : '本月暂无收入'}
        </Metric>
        <Metric
          label={left < 0 ? '超出预算' : '预算剩余'}
          value={Math.abs(left)}
          tone={left < 0 ? 'expense' : undefined}
          onClick={isAdmin ? onBudget : undefined}
          icon={isAdmin ? <Pencil size={14} /> : null}
          accessible={isAdmin ? '调整预算' : undefined}
        >
          <span className="meter">
            <i style={{ width: Math.max(0, Math.min(100, used)) + '%' }} />
          </span>
          <span>
            已用 {percent(used)}
            <span className="budget-base"> / {money(budget)}</span>
          </span>
        </Metric>
      </div>
      <div
        className="overview-charts"
        onPointerEnter={prepareLedger}
        onFocusCapture={prepareLedger}
      >
        <CashChart data={data} onLedger={onLedger} />
        <CategoryChart data={data} onAnalysis={onAnalysis} onLedger={onLedger} />
      </div>
      <section className="recent-block">
        <div className="figure-heading">
          <h2>近期账单</h2>
          <button className="atlas-link" onClick={() => onLedger()}>
            查看全部
            <ArrowUpRight size={15} />
          </button>
        </div>
        <EntryList rows={data.recent.slice(0, 6)} onDetail={onDetail} />
      </section>
      <BudgetProgress data={data} onEdit={isAdmin ? onBudget : undefined} onLedger={onLedger} />
      <div className="monthly-leaves">
        <section>
          <div className="figure-heading">
            <h2>本月小结</h2>
            <button className="atlas-link" onClick={onAnnual}>
              年度回顾
              <ArrowRight size={15} />
            </button>
          </div>
          <dl className="short-facts">
            <div>
              <dt>日均支出</dt>
              <dd>{money(m.daily_average)}</dd>
            </div>
            <div>
              <dt>单笔支出中位数</dt>
              <dd>{m.median == null ? '—' : money(m.median)}</dd>
            </div>
            <div>
              <dt>有支出的天数</dt>
              <dd>
                {m.expense_days} / {coverage?.observed_days} 天
              </dd>
            </div>
            {peak?.amount > 0 && (
              <div>
                <dt>支出最高的一天</dt>
                <dd>
                  <button onClick={() => onLedger({ date: peak.date, type: '支出' })}>
                    {dayLabel(peak.date)} · {money(peak.amount)}
                    <ArrowUpRight size={14} />
                  </button>
                </dd>
              </div>
            )}
          </dl>
        </section>
        <section className="month-note-panel">
          <div className="figure-heading">
            <h2>月度手记</h2>
            <button className="atlas-link" onClick={onReview}>
              {isAdmin ? '编辑手记' : '查看手记'}
              <ArrowUpRight size={15} />
            </button>
          </div>
          {note ? (
            <p className="note-body">{note}</p>
          ) : (
            <p className="note-blank">
              {isAdmin ? '这个月有什么值得记下的？' : '本月还没有手记。'}
            </p>
          )}
          <small>
            {data.review?.status === 'closed'
              ? '已完成月结'
              : coverage?.is_partial
                ? '仍在记录'
                : '整月统计'}{' '}
            · {m.records} 笔账单
          </small>
        </section>
      </div>
    </div>
  )
}
