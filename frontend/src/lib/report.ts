import { request } from './api'
import { exportCsv } from './format'
import type { YearReview, Summary } from './types'

export const reportUrl = (period: string, format: 'pdf' | 'png') =>
  '/api/export/' +
  (period.length === 4 ? 'annual' : 'monthly') +
  '/' +
  encodeURIComponent(period) +
  '.' +
  format
export const annualQuery = (year: string) => ({
  queryKey: ['annual', year],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    request<YearReview>('/annual?year=' + year, { signal }),
})

export function downloadSummary(data: Summary) {
  exportCsv(
    [
      {
        月份: data.month,
        收入: data.metrics.income,
        支出: data.metrics.expense,
        结余: data.metrics.balance,
        日均支出: data.metrics.daily_average,
        记录数: data.metrics.records,
        收录截至: data.coverage?.last_date,
        观察天数: data.coverage?.observed_days,
        预算: data.budget ?? '未设置',
      },
    ],
    data.month + '-月度摘要.csv',
  )
}
export function downloadYear(review: YearReview) {
  exportCsv(
    review.months.map((m) => ({
      月份: m.month,
      状态: m.missing ? '无记录' : m.partial ? '部分月份' : '整月',
      覆盖天数: m.missing ? '' : m.days,
      笔数: m.missing ? '' : m.records,
      收入: m.missing ? '' : m.income,
      支出: m.missing ? '' : m.expense,
      结余: m.missing ? '' : m.balance,
      预算: m.missing ? '' : m.budget,
      预算剩余: m.missing ? '' : m.remaining,
    })),
    review.year + '-年度收支.csv',
  )
}
