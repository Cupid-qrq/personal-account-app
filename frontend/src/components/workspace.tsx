import { useState } from 'react'
import {
  BookOpen,
  CalendarDays,
  ChartNoAxesColumn,
  ChartPie,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Menu,
  PencilLine,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Settings2,
} from 'lucide-react'
import { Button } from './ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { AccountMenu } from './account-menu'
import { MotionToggle } from './motion'
import { Landscape } from './chapter'
import { MagneticButton } from './pointer-motion'
import { Choice } from './shared'
import { monthLabel, monthsCN, pad } from '@/lib/format'
import { useIdentity } from '@/lib/auth'
import { reportUrl } from '@/lib/report'
import type { Summary, View } from '@/lib/types'

export const navigation = [
  { id: 'overview', label: '月度总览', icon: ChartNoAxesColumn },
  { id: 'ledger', label: '账单明细', icon: ReceiptText },
  { id: 'analysis', label: '消费分析', icon: ChartPie },
  { id: 'annual', label: '年度回顾', icon: CalendarDays },
  { id: 'data', label: '数据管理', icon: Database },
] as const

type NavigationProps = {
  view: View
  month: string
  navigate: (target: View) => void
  prepare: (target: View) => void
}

export function Navigation({
  view,
  month,
  navigate,
  prepare,
  mobile = false,
}: NavigationProps & { mobile?: boolean }) {
  return (
    <nav
      className={mobile ? 'atlas-bottom-nav' : 'atlas-nav'}
      aria-label={mobile ? '移动端导航' : '主导航'}
      style={
        { '--nav-position': navigation.findIndex((n) => n.id === view) } as React.CSSProperties
      }
    >
      {navigation.map(({ id, label, icon: Icon }) => (
        <a
          key={id}
          aria-current={id === view ? 'page' : undefined}
          onPointerEnter={() => prepare(id)}
          onFocus={() => prepare(id)}
          href={'?' + new URLSearchParams({ view: id, ...(month ? { month } : {}) })}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            e.preventDefault()
            navigate(id)
          }}
        >
          <Icon size={mobile ? 20 : 19} strokeWidth={id === view ? 2.2 : 1.7} />
          <span>{label}</span>
        </a>
      ))}
    </nav>
  )
}

function MonthGrid({ data, choose }: { data: Summary; choose: (m: string) => void }) {
  const years = [...new Set(data.months.map((m) => m.slice(0, 4)))]
  const [browsing, setBrowsing] = useState(data.month!.slice(0, 4))
  const year = years.includes(browsing) ? browsing : data.month!.slice(0, 4)
  const pos = years.indexOf(year)
  return (
    <section className="month-grid" aria-label="按月浏览">
      <div>
        <button aria-label="上一年" disabled={pos < 1} onClick={() => setBrowsing(years[pos - 1])}>
          <ChevronLeft size={16} />
        </button>
        <strong aria-live="polite">{year} 年</strong>
        <button
          aria-label="下一年"
          disabled={pos >= years.length - 1}
          onClick={() => setBrowsing(years[pos + 1])}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="month-buttons">
        {monthsCN.map((title, i) => {
          const key = year + '-' + pad(i + 1),
            present = data.months.includes(key)
          const future = data.future_months?.includes(key)
          const label = monthLabel(key) + (!present ? '，暂无记录' : future ? '，未来月份' : '')
          return (
            <button
              key={key}
              disabled={!present}
              title={label}
              aria-label={label}
              aria-pressed={data.month === key}
              onClick={() => choose(key)}
            >
              {title}月
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function Sidebar({
  data,
  choose,
  search,
  collapsed,
  ...props
}: NavigationProps & {
  data?: Summary
  choose: (m: string) => void
  search: () => void
  collapsed: boolean
}) {
  return (
    <aside id="workspace-rail" className="atlas-sidebar" inert={collapsed}>
      <a className="atlas-brand" href="/" aria-label="Ledger Atlas 首页">
        <BookOpen size={31} strokeWidth={1.5} />
        <span translate="no">Ledger Atlas</span>
      </a>
      <button
        className="open-search"
        aria-label="搜索账单"
        onClick={search}
        aria-keyshortcuts="Control+k Meta+k"
      >
        <Search size={16} />
        搜索账单<kbd>Ctrl K</kbd>
      </button>
      <Navigation {...props} />
      {data?.month && <MonthGrid key={data.month} data={data} choose={choose} />}
      <div className="atlas-account">
        <AccountMenu />
        <button aria-label="数据与设置" title="数据与设置" onClick={() => props.navigate('data')}>
          <Settings2 size={18} />
        </button>
      </div>
    </aside>
  )
}

function ExportMenu({
  month,
  annual,
  preview,
  download,
}: {
  month?: string | null
  annual: boolean
  preview: () => void
  download: () => void
}) {
  const label = annual ? '年报' : '月报'
  const period = annual ? month?.slice(0, 4) : month
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className="report-trigger"
          variant="outline"
          aria-label={'导出' + label}
          disabled={!period}
        >
          <Download size={16} />
          <span>导出{label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={preview}>
          <Download size={15} />
          预览与下载{label}图片
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={download}>
          <FileSpreadsheet size={15} />
          {annual ? '下载年度明细 CSV' : '下载月度摘要 CSV'}
        </DropdownMenuItem>
        {period && (
          <DropdownMenuItem asChild>
            <a href={reportUrl(period, 'pdf')} download>
              <FileText size={15} />
              下载{label} PDF
            </a>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Toolbar({
  view,
  annualReport,
  showReport,
  month,
  refresh,
  fetching,
  search,
  preview,
  download,
  create,
  collapsed,
  toggle,
}: {
  view: View
  month?: string | null
  annualReport: boolean
  showReport: boolean
  refresh: () => void
  fetching: boolean
  search: () => void
  preview: () => void
  download: () => void
  create: () => void
  collapsed: boolean
  toggle: () => void
}) {
  return (
    <header className="atlas-topbar">
      <div className="atlas-path">
        <button
          className="rail-toggle"
          onClick={toggle}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-expanded={!collapsed}
          aria-controls="workspace-rail"
        >
          <Menu size={19} />
        </button>
        <BookOpen size={19} strokeWidth={1.6} />
        <span>日常账本</span>
        <i>/</i>
        <strong>{navigation.find((item) => item.id === view)?.label}</strong>
      </div>
      <div className="atlas-tools">
        <div className="tool-icons">
          <MotionToggle />
          <Button
            variant="ghost"
            size="icon"
            aria-label="刷新账本"
            title="刷新账本"
            onClick={refresh}
            disabled={fetching}
          >
            <RefreshCw size={16} className={fetching ? 'animate-spin' : ''} />
          </Button>
        </div>
        <Button
          className="find-compact"
          variant="ghost"
          size="icon"
          aria-label="搜索账单"
          onClick={search}
        >
          <Search size={17} />
        </Button>
        {showReport && (
          <ExportMenu month={month} annual={annualReport} preview={preview} download={download} />
        )}
        <MagneticButton
          className="new-entry"
          onClick={create}
          title="记一笔 · N"
          aria-keyshortcuts="n"
        >
          <Plus size={17} />
          记一笔
        </MagneticButton>
        <AccountMenu compact />
      </div>
    </header>
  )
}

export function PageHeading({
  data,
  view,
  choose,
  review,
  scope,
  annualScope,
  prior,
  next,
  openArt,
}: {
  data?: Summary
  view: View
  choose: (month: string) => void
  review: () => void
  scope: string | null
  annualScope: boolean
  prior?: string
  next?: string
  openArt: (value: string, annual: boolean) => void
}) {
  const { isAdmin } = useIdentity()
  const month = data?.month,
    year = month?.slice(0, 4)
  const isAnnual = view === 'annual',
    overview = view === 'overview'
  const acrossYears = view === 'ledger' && scope === 'all'
  const illustrated = !!month && (overview || isAnnual)
  const label = navigation.find((n) => n.id === view)!.label
  const title =
    overview && month
      ? monthsCN[Number(month.slice(-2)) - 1] + '月的生活账本'
      : isAnnual && year
        ? year + ' 年度回顾'
        : label
  const years = [...new Set(data?.months.map((m) => m.slice(0, 4)))].reverse()
  return (
    <div className={'atlas-heading ' + (illustrated ? 'illustrated' : 'compact-heading')}>
      <div className="heading-text">
        <h1 tabIndex={-1} id="page-title">
          {title}
        </h1>
        {month && data && view !== 'data' && !acrossYears && (
          <div className="context-line">
            <div className="period-picker">
              <button
                type="button"
                disabled={!prior}
                title={annualScope ? '上一个有记录的年份 · [' : '上一个有记录的月份 · ['}
                aria-label={annualScope ? '上个记录年' : '上个记录月'}
                aria-keyshortcuts="["
                onClick={() => prior && choose(prior)}
              >
                <ChevronLeft size={16} />
              </button>
              <div className="atlas-period">
                <CalendarDays size={17} strokeWidth={1.7} />
                {annualScope ? (
                  <Choice
                    label="选择年份"
                    value={year!}
                    items={years.map((y) => ({ label: y + ' 年', value: y }))}
                    onChange={(y) => choose(data.months.filter((m) => m.startsWith(y)).at(-1)!)}
                  />
                ) : (
                  <Choice
                    label="选择月份"
                    value={month}
                    onChange={choose}
                    items={[...data.months]
                      .reverse()
                      .map((value) => ({ value, label: monthLabel(value) }))}
                  />
                )}
              </div>
              <button
                type="button"
                disabled={!next}
                title={annualScope ? '下一个有记录的年份 · ]' : '下一个有记录的月份 · ]'}
                aria-label={annualScope ? '下个记录年' : '下个记录月'}
                aria-keyshortcuts="]"
                onClick={() => next && choose(next)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
            {overview && (
              <button
                className="note-link"
                aria-label={isAdmin ? '编辑月度手记与月结状态' : '查看月度手记与月结状态'}
                onClick={review}
              >
                <PencilLine size={16} />
                <span>月度手记</span>
                {data.review?.note && <i />}
              </button>
            )}
            {isAnnual && (
              <span className="context-detail">
                {data.months.filter((m) => m.startsWith(year!)).length} 个月有记录
              </span>
            )}
          </div>
        )}
        {month &&
          !annualScope &&
          !acrossYears &&
          view !== 'data' &&
          (data?.future_months?.includes(month) || data?.coverage?.is_partial) && (
            <p className="period-state">
              {data?.future_months?.includes(month)
                ? '未来月份，按账单日期归档'
                : '仅统计至 ' + data?.coverage?.last_date}
            </p>
          )}
      </div>
      {month && data && (
        <Landscape
          data={data}
          annual={annualScope || view === 'data' || acrossYears}
          open={openArt}
        />
      )}
    </div>
  )
}
