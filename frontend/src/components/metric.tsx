import type { ReactNode } from 'react'
import { money } from '@/lib/format'
export function Metric({
  value,
  label,
  display,
  tone,
  children,
  onClick,
  icon,
  accessible,
}: {
  value: number
  label: string
  display?: string
  tone?: 'expense' | 'income'
  children: ReactNode
  onClick?: () => void
  icon?: ReactNode
  accessible?: string
}) {
  const text = display ?? money(value)
  const content = (
    <>
      <span className="metric-label">
        {label}
        {icon}
      </span>
      <strong
        key={text}
        className={'metric-value ' + (tone || '')}
        style={{ '--chars': Math.max(text.length, 9) } as React.CSSProperties}
      >
        {text}
      </strong>
      <span className="metric-caption">{children}</span>
    </>
  )
  return onClick ? (
    <button className="atlas-metric" aria-label={accessible} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="atlas-metric">{content}</div>
  )
}
