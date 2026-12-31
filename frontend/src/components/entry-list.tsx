import { ArrowUpRight } from 'lucide-react'
import { dayLabel, hasNote, money } from '@/lib/format'
import type { Transaction, OpenDetail } from '@/lib/types'
import { CategoryIcon } from './shared'

export function EntryList({
  rows,
  onDetail,
  byDay = false,
}: {
  rows: Transaction[]
  onDetail: OpenDetail
  byDay?: boolean
}) {
  return (
    <div className="recent-transactions">
      {rows.map((row) => {
        const income = row.type === '收入'
        const sub = !income && row.subcategory !== '未分类' ? row.subcategory : ''
        const title = hasNote(row.note) ? row.note : sub || row.category
        const detail =
          sub && title !== sub
            ? sub
            : row.tags || row.account || (byDay ? '' : row.date.slice(11, 16))
        return (
          <button className="entry-line" key={row.id} onClick={() => onDetail(row, rows)}>
            <CategoryIcon name={row.category} subcategory={sub} income={income} />
            <span className="entry-name">
              <b>{title}</b>
              {detail && detail !== title && <small>{detail}</small>}
            </span>
            <span className="entry-class">
              {row.category === title ? (income ? '收入' : '支出') : row.category}
            </span>
            <time dateTime={row.date.replace(' ', 'T')}>
              {byDay ? row.date.slice(11, 16) : dayLabel(row.date)}
            </time>
            <strong className={income ? 'income' : 'expense'}>
              {income ? '+' : '−'} {money(row.amount)}
            </strong>
            <ArrowUpRight size={15} />
          </button>
        )
      })}
    </div>
  )
}
