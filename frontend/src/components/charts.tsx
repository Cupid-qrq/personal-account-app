import { useState, type CSSProperties } from 'react'
import { money, chartAmount } from '@/lib/format'
import { useViewFlag } from '@/lib/location'
import type { Summary, OpenLedger } from '@/lib/types'

export function WeekdayChart({ data, onLedger }: { data: Summary; onLedger: OpenLedger }) {
  const [average, setAverage] = useViewFlag('byWeek')
  const [active, setActive] = useState<number | null>(null)
  const counts = Array(7).fill(0)
  for (const row of data.daily) counts[(new Date(row.date + 'T12:00:00').getDay() + 6) % 7]++
  const days = data.weekday.map((d, i) => ({
    ...d,
    observed: counts[i],
    value: average ? d.amount / (counts[i] || 1) : d.amount,
  }))
  const peak = Math.max(0, ...days.map((d) => d.value))
  const busiest = days.filter((d) => d.value === peak)
  const selected = active === null ? undefined : days[active]
  return (
    <figure className="weekday-chart">
      <div className="weekday-summary">
        <div className="range-control" role="group" aria-label="星期统计">
          <button aria-pressed={!average} onClick={() => setAverage(false)}>
            合计
          </button>
          <button aria-pressed={average} onClick={() => setAverage(true)}>
            日均
          </button>
        </div>
        {selected ? (
          <strong>
            {selected.name}
            <b>{money(selected.value)}</b>
          </strong>
        ) : peak > 0 ? (
          <strong>
            {busiest.map((d) => d.name).join('、')} 最高<b>{money(peak)}</b>
          </strong>
        ) : (
          <span>本月尚无支出</span>
        )}
      </div>
      <ol className="weekday-plot" aria-label={average ? '按星期计算日均支出' : '按星期累计支出'}>
        {days.map((day, i) => (
          <li
            key={day.name}
            className={peak > 0 && day.value === peak ? 'is-peak' : ''}
            style={
              {
                '--day-height': (100 * day.value) / (peak || 1) + '%',
                '--step': i,
              } as CSSProperties
            }
          >
            <button
              disabled={!day.observed}
              onClick={() => onLedger({ type: '支出', weekday: day.name })}
              onPointerEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              onPointerLeave={() => setActive(null)}
              aria-label={
                day.name +
                '，' +
                (day.observed
                  ? (average ? '日均' : '支出') +
                    money(day.value) +
                    '，' +
                    day.records +
                    ' 笔，查看明细'
                  : '未收录')
              }
            >
              <span className="weekday-stem-space" aria-hidden="true">
                <span className="weekday-stem">
                  <i />
                  <b>{day.observed ? chartAmount(day.value) : '—'}</b>
                </span>
              </span>
              <span className="weekday-name">{day.name}</span>
              <small>{day.observed ? day.records + ' 笔' : '—'}</small>
            </button>
          </li>
        ))}
      </ol>
      <figcaption>
        {selected
          ? selected.name +
            ' · 收录 ' +
            selected.observed +
            ' 天 · 支出合计 ' +
            money(selected.amount)
          : average
            ? '按该星期已收录的天数计算，包含无支出的日期。'
            : '选择星期查看对应支出，切换日均可比较不同天数的星期。'}
      </figcaption>
    </figure>
  )
}
