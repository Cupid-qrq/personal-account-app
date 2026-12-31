const currency = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  minimumFractionDigits: 2,
})
export const hasNote = (note: string | undefined) => !!note?.trim() && note.trim() !== '无备注'
export const categoryPath = (row: { category: string; subcategory: string; type: string }) =>
  row.type === '收入'
    ? row.category || '其它'
    : `${row.category || '其它'} / ${row.subcategory || '未分类'}`
export const money = (value: number) => currency.format(value)
export const number = (value: number) =>
  new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
const compactNumber = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumFractionDigits: 2,
})
export const chartAmount = (value: number) =>
  Math.abs(value) >= 10000 ? compactNumber.format(value) : number(value)
export function monthLabel(value: string) {
  const [year, month] = value.split('-')
  return `${year} 年 ${Number(month)} 月`
}
export const dayLabel = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' }).format(
    new Date(`${value.slice(0, 10)}T12:00:00`),
  )
export const categoryColors: Record<string, string> = {
  日常: '#c66d4c',
  餐饮: '#d3ab67',
  购物: '#729486',
  其它: '#939aa4',
  生活费: '#537f70',
  红包: '#c66d4c',
  工资: '#bc904b',
}
const extraColors = ['#b38976', '#687e91', '#9b8265', '#988199', '#628a83', '#848f60']
export const categoryColor = (name: string) =>
  Object.hasOwn(categoryColors, name)
    ? categoryColors[name]
    : extraColors[
        Array.from(name).reduce((v, s) => (v * 31 + s.charCodeAt(0)) >>> 0, 0) % extraColors.length
      ]
export const monthsCN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
export const pad = (n: number) => String(n).padStart(2, '0')
export const localDate = (now = new Date()) =>
  [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-')
export const percent = (n: number) => Number(n.toFixed(1)) + '%'
export function exportCsv(rows: Record<string, unknown>[], filename: string) {
  if (!rows.length) return
  const cell = (v: unknown) =>
    typeof v === 'number'
      ? String(v)
      : `"${String(v ?? '')
          .replace(/^[=+@\-\t\r]/, "'$&")
          .replace(/"/g, '""')}"`
  const data = [Object.keys(rows[0]), ...rows.map(Object.values)]
    .map((r) => r.map(cell).join(','))
    .join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff' + data], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
