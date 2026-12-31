import { lazy, Suspense, useEffect, useState, useEffectEvent, useRef } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Keyboard } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { FirstPage } from '@/components/chapter'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import { ErrorState, Loading } from '@/components/shared'
import { ImportDialog, TransactionDetail } from '@/components/dialogs'
import BudgetDialog from '@/components/budget'
import { MonthReviewDialog, MonthReviewPreview } from '@/components/month-review'
import { AccountDialog } from '@/components/account-menu'
import { Navigation, PageHeading, Sidebar, Toolbar, navigation } from '@/components/workspace'
import { useIdentity } from '@/lib/auth'
import { MotionScene, useReadingMotion } from '@/components/motion'
import { request, monthQuery } from '@/lib/api'
import { patternQuery, transactionQuery } from '@/lib/queries'
import { annualQuery, downloadSummary, downloadYear } from '@/lib/report'
import { useLocationState, ViewSettings } from '@/lib/location'
import { localDate, money, monthLabel } from '@/lib/format'
import type { Summary, Transaction, View, LedgerFilter } from '@/lib/types'
const pages = {
  overview: () => import('@/pages/overview'),
  analysis: () => import('@/pages/analysis'),
  ledger: () => import('@/pages/ledger'),
  annual: () => import('@/pages/annual'),
  data: () => import('@/pages/data'),
}
const Overview = lazy(pages.overview)
const Analysis = lazy(pages.analysis)
const Ledger = lazy(pages.ledger)
const Annual = lazy(pages.annual)
const DataPage = lazy(pages.data)
const ReportDialog = lazy(() => import('@/components/report-dialog'))
const NewEntry = lazy(() => import('@/components/new-entry'))

const clearFilters = {
  scale: null,
  kind: null,
  ranks: null,
  showAll: null,
  compareAll: null,
  plot: null,
  table: null,
  byWeek: null,
  byDay: null,
  incomeView: null,
  byFrequency: null,
  compareSort: null,
  overOnly: null,
  category: null,
  subcategory: null,
  type: null,
  q: null,
  date: null,
  weekday: null,
  tagged: null,
  start: null,
  end: null,
  min: null,
  max: null,
  sort: null,
  scope: null,
  page: null,
}
function topOfPage() {
  window.scrollTo({ top: 0, behavior: 'instant' })
  requestAnimationFrame(() => document.getElementById('page-title')?.focus({ preventScroll: true }))
}

export function App() {
  const { isAdmin } = useIdentity()
  const location = useLocationState(),
    qc = useQueryClient()
  const { view, month, params, update } = location
  const [searchRequest, setSearchRequest] = useState(0)
  const [origin, setOrigin] = useState<{ query: string; top: number; label: string } | null>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('atlas:sidebar') === 'closed'
    } catch {
      return false
    }
  })
  const [pending, setPending] = useState<{
    mode: 'import' | 'create'
    template?: Transaction
    login: boolean
    file?: File
    source?: string
  } | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [reviewMode, setReviewMode] = useState<'edit' | 'read' | null>(null)
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [detail, setDetail] = useState<Transaction | null>(null)
  const sequence = useRef<Transaction[]>([])
  function openDetail(row: Transaction, rows: Transaction[] = [row]) {
    sequence.current = rows
    setDetail(row)
  }
  const summary = useQuery({
    queryKey: ['summary', month],
    queryFn: ({ signal }) => request<Summary>('/summary' + monthQuery(month), { signal }),
    placeholderData: keepPreviousData,
  })
  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) =>
      request<{ rows: number; auth_required: boolean; version: string }>('/health', { signal }),
  })
  const data = summary.data
  const selected = data?.month || month
  const label = navigation.find((item) => item.id === view)!.label
  const annualScope =
    view === 'annual' ||
    (view === 'ledger' && params.get('scope') === 'year') ||
    (view === 'analysis' && ['annual', 'timeline'].includes(params.get('panel') || ''))
  const annualReport = annualScope
  const changing = summary.isPlaceholderData
  const periods = data?.months || []
  const periodIndex = periods.indexOf(selected)
  const prior = annualScope
    ? periods.filter((m) => m.slice(0, 4) < selected.slice(0, 4)).at(-1)
    : periods[periodIndex - 1]
  const nextYear = periods.find((m) => m.slice(0, 4) > selected.slice(0, 4))?.slice(0, 4)
  const next = annualScope
    ? periods.filter((m) => m.slice(0, 4) === nextYear).at(-1)
    : periods[periodIndex + 1]
  function selectPeriod(value: string) {
    if (view === 'ledger' && params.get('scope') === 'year') {
      update({ month: value, page: null, date: null, start: null, end: null })
      topOfPage()
    } else choose(value)
  }
  const authRequired = health.data?.auth_required ?? false
  useReadingMotion(view)
  useEffect(() => {
    document.title = label + ' · Ledger Atlas'
  }, [label])
  // Prepare the route and its read-only query together. A failed speculative
  // load must never prevent a normal navigation or its retry UI.
  function prepare(target: View) {
    if (target === view || changing || !data?.month) return
    void pages[target]().catch(() => undefined)
    if (target === 'ledger') void qc.prefetchQuery(transactionQuery(selected, 'month'))
    if (target === 'annual') void qc.prefetchQuery(annualQuery(selected.slice(0, 4)))
    if (target === 'analysis' && !params.has('panel')) void qc.prefetchQuery(patternQuery(selected))
  }
  function toggleRail() {
    setCollapsed(!collapsed)
    try {
      localStorage.setItem('atlas:sidebar', collapsed ? 'open' : 'closed')
    } catch {
      /* Session only. */
    }
  }
  function navigate(next: View) {
    setOrigin(null)
    update({
      ...clearFilters,
      month: selected || null,
      view: next === 'overview' ? null : next,
      ...(next === 'overview' || next === 'analysis'
        ? {}
        : {
            panel: null,
            against: null,
            mode: null,
            year: null,
            series: null,
            child: null,
            measure: null,
            flow: null,
          }),
    })
    topOfPage()
  }
  function choose(value: string, next = view) {
    setOrigin(null)
    if (view === 'ledger' && next === 'ledger') {
      update({ month: value, scope: null, page: null, date: null, start: null, end: null })
      topOfPage()
      return
    }
    update({
      ...clearFilters,
      month: value,
      view: next === 'overview' ? null : next,
      ...(next === 'analysis' ? {} : { panel: null }),
      year: null,
    })
    topOfPage()
  }
  function openLedger(filter: LedgerFilter = {}) {
    if (view !== 'ledger') setOrigin({ query: window.location.search, top: window.scrollY, label })
    update({
      ...clearFilters,
      view: 'ledger',
      month: selected || null,
      panel: null,
      year: null,
      against: null,
      mode: null,
      flow: null,
      child: null,
      series: null,
      measure: null,
      ...filter,
    })
    topOfPage()
  }
  function search(global = false) {
    if (view !== 'ledger' || global) openLedger({ scope: 'all' })
    else window.scrollTo({ top: 0, behavior: 'instant' })
    setSearchRequest((value) => value + 1)
  }
  const onShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.repeat ||
      // Radix keeps a closed surface in the DOM until its exit animation ends.
      document.querySelector(
        ':is([role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]):not([data-state="closed"])',
      )
    )
      return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      search(true)
      return
    }
    if (
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      (e.shiftKey && e.key !== '?') ||
      (e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input,textarea,select,[role=combobox]')))
    )
      return
    if (e.key === '?') {
      e.preventDefault()
      setHelpOpen(true)
      return
    }
    if (e.key === '/' || e.key.toLowerCase() === 'n') {
      e.preventDefault()
      if (e.key === '/') search()
      else setPending({ mode: 'create', login: !isAdmin })
    }
    if (view !== 'data' && !(view === 'ledger' && params.get('scope') === 'all')) {
      const move = e.key === '[' ? prior : e.key === ']' ? next : null
      if (move) {
        e.preventDefault()
        selectPeriod(move)
      }
    }
  })
  useEffect(() => {
    const handler = (event: KeyboardEvent) => onShortcut(event)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  const openImport = (file?: File, source?: string) =>
    setPending({ mode: 'import', login: !isAdmin, file, source })
  const openEntry = () => setPending({ mode: 'create', login: !isAdmin })
  const editor = () => setReviewMode(isAdmin ? 'edit' : 'read')
  async function refresh() {
    try {
      await qc.invalidateQueries({}, { throwOnError: true })
      toast.success('已重新读取账本数据')
    } catch {
      toast.error('连接失败，请检查服务后重试')
    }
  }
  async function download() {
    if (!data?.month) return
    try {
      if (annualReport) downloadYear(await qc.fetchQuery(annualQuery(data.month.slice(0, 4))))
      else downloadSummary(data)
    } catch (error) {
      toast.error((error as Error).message)
    }
  }
  const nav = { view, month: changing ? month : selected, navigate, prepare }
  const scene = view + ':' + selected
  return (
    <TooltipProvider>
      <a className="skip-link" href="#main-content">
        跳到主要内容
      </a>
      <div className="atlas-shell" data-folded={collapsed}>
        <div className="reading-progress" aria-hidden="true">
          <i />
        </div>
        <Sidebar
          {...nav}
          data={data}
          collapsed={collapsed}
          search={() => search()}
          choose={(value) =>
            choose(value, view === 'data' || view === 'annual' ? 'overview' : view)
          }
        />
        <div className="atlas-body">
          <Toolbar
            view={view}
            annualReport={annualReport}
            month={changing ? null : data?.month}
            showReport={
              !!data?.month &&
              view !== 'data' &&
              !(view === 'ledger' && params.get('scope') === 'all')
            }
            refresh={refresh}
            fetching={summary.isFetching}
            search={() => search()}
            preview={() => setReportOpen(true)}
            download={download}
            create={openEntry}
            toggle={toggleRail}
            collapsed={collapsed}
          />
          {changing && (
            <div className="period-loading" role="status">
              {month ? '正在切换至 ' + monthLabel(month) : '正在加载账本'}
            </div>
          )}
          <main id="main-content" className="atlas-main" aria-busy={changing} inert={changing}>
            {(data?.month || view === 'data') && (
              <PageHeading
                view={view}
                data={data}
                scope={params.get('scope')}
                annualScope={annualScope}
                prior={prior}
                next={next}
                choose={selectPeriod}
                openArt={(value, year) => choose(value, year ? 'annual' : 'overview')}
                review={editor}
              />
            )}
            {summary.isPending ? (
              <Loading />
            ) : summary.isError ? (
              <ErrorState error={summary.error} retry={() => summary.refetch()} />
            ) : !data?.month && view !== 'data' ? (
              <FirstPage create={openEntry} importFile={() => openImport()} />
            ) : (
              <ViewSettings value={location}>
                <MotionScene sceneKey={scene}>
                  <Suspense fallback={<Loading />}>
                    {view === 'overview' && data && (
                      <Overview
                        data={data}
                        onLedger={openLedger}
                        prepareLedger={() => prepare('ledger')}
                        onDetail={openDetail}
                        onBudget={() => setBudgetOpen(true)}
                        onReview={editor}
                        onAnalysis={() => navigate('analysis')}
                        onAnnual={() => navigate('annual')}
                      />
                    )}
                    {view === 'analysis' && data && (
                      <Analysis data={data} onLedger={openLedger} params={params} update={update} />
                    )}
                    {view === 'annual' && data && (
                      <Annual
                        year={selected.slice(0, 4)}
                        previous={prior}
                        onYear={selectPeriod}
                        onLedger={openLedger}
                        onDetail={openDetail}
                        onMonth={(value) => choose(value, 'overview')}
                      />
                    )}
                    {view === 'ledger' && data && (
                      <Ledger
                        data={data}
                        authRequired={authRequired}
                        params={params}
                        update={update}
                        onDetail={openDetail}
                        searchRequest={searchRequest}
                        returnLabel={origin?.label}
                        onReturn={() => {
                          if (origin) location.restore(origin.query, origin.top)
                          setOrigin(null)
                        }}
                      />
                    )}
                    {view === 'data' && (
                      <DataPage
                        authRequired={authRequired}
                        onYear={(key) => choose(key, 'annual')}
                        onImport={openImport}
                        onLedger={openLedger}
                      />
                    )}
                  </Suspense>
                </MotionScene>
              </ViewSettings>
            )}
            <footer className="atlas-footer">
              <span translate="no">Ledger Atlas {health.data?.version}</span>
              <button
                className="shortcut-link"
                aria-keyshortcuts="?"
                onClick={() => setHelpOpen(true)}
              >
                <Keyboard size={15} />
                键盘快捷键
              </button>
              {!annualReport && view !== 'data' && data?.coverage && (
                <span>
                  {view === 'ledger' && params.has('scope')
                    ? '按账单日期统计'
                    : '所选月份最后一笔 · ' + data.coverage.last_date}
                </span>
              )}
            </footer>
            {data?.month && view === 'overview' && (
              <section className="print-report">
                <h1>{monthLabel(data.month)} · 生活账本</h1>
                <p>
                  统计截至 {data.coverage?.last_date} · {data.metrics.records} 笔记录
                </p>
                <dl>
                  {Object.entries({
                    收入: data.metrics.income,
                    支出: data.metrics.expense,
                    结余: data.metrics.balance,
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{money(v)}</dd>
                    </div>
                  ))}
                </dl>
                <h2>支出结构</h2>
                {data.categories.map((c) => (
                  <p key={c.name}>
                    {c.name}　{money(c.amount)}（{c.share}%）
                  </p>
                ))}
                <h2>本月观察</h2>
                {data.insights.map((item) => (
                  <p key={item.title}>
                    {item.title}。{item.body}
                  </p>
                ))}
                {data.review?.note && (
                  <>
                    <h2>本月手记</h2>
                    <p className="printed-note">{data.review.note}</p>
                  </>
                )}
              </section>
            )}
          </main>
        </div>
        <Navigation {...nav} mobile />
      </div>
      {helpOpen && (
        <Dialog open onOpenChange={setHelpOpen}>
          <DialogContent className="key-guide">
            <DialogTitle>键盘快捷键</DialogTitle>
            <DialogDescription>在输入框中正常打字，单键操作只在表单外生效。</DialogDescription>
            <dl>
              {[
                ['跨月搜索', 'Ctrl K'],
                ['搜索账单，保留当前筛选', '/'],
                ['记一笔', 'N'],
                ['上一个、下一个有记录的时期', '[ ]'],
                ['翻阅画册或切换账单', '← →'],
                ['选择图表数据点', '← →'],
                ['打开选中日期或数据点', 'Enter'],
                ['关闭浮层', 'Esc'],
                ['查看快捷键', '?'],
              ].map(([name, keys]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>
                    {keys.split(' ').map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </DialogContent>
        </Dialog>
      )}
      {pending &&
        (pending.login ? (
          <AccountDialog
            onClose={() => setPending(null)}
            onAuthenticated={() => setPending({ ...pending, login: false })}
          />
        ) : pending.mode === 'import' ? (
          <ImportDialog
            initialFile={pending.file}
            initialSource={pending.source}
            authRequired={authRequired}
            onClose={() => setPending(null)}
          />
        ) : (
          data && (
            <Suspense fallback={null}>
              <NewEntry
                data={data}
                today={localDate()}
                template={pending.template}
                authRequired={authRequired}
                onClose={() => setPending(null)}
                onSaved={(value) => {
                  setPending(null)
                  choose(value, 'overview')
                }}
              />
            </Suspense>
          )
        ))}
      {budgetOpen && data && (
        <BudgetDialog
          data={data}
          authRequired={authRequired}
          onClose={() => setBudgetOpen(false)}
        />
      )}
      <TransactionDetail
        key={detail ? 'reading' : 'none'}
        row={detail}
        sequence={sequence.current}
        onStep={setDetail}
        authRequired={authRequired}
        onClose={() => setDetail(null)}
        onRepeat={(row) => {
          setDetail(null)
          setPending({ mode: 'create', login: !isAdmin, template: row })
        }}
      />
      {reportOpen && data?.month && (
        <Suspense fallback={null}>
          <ReportDialog data={data} annual={annualReport} onClose={() => setReportOpen(false)} />
        </Suspense>
      )}
      {reviewMode === 'edit' && data && (
        <MonthReviewDialog
          data={data}
          authRequired={authRequired}
          onClose={() => setReviewMode(null)}
        />
      )}
      {reviewMode === 'read' && data && (
        <MonthReviewPreview data={data} onClose={() => setReviewMode(null)} />
      )}
      <Toaster
        theme="light"
        richColors
        closeButton
        position="bottom-right"
        offset={24}
        mobileOffset={{ bottom: 88, left: 16, right: 16 }}
      />
    </TooltipProvider>
  )
}
