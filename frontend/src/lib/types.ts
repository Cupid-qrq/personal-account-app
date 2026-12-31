export type View = 'overview' | 'analysis' | 'ledger' | 'annual' | 'data'
export type LedgerFilter = Partial<
  Record<
    | 'date'
    | 'weekday'
    | 'tagged'
    | 'category'
    | 'subcategory'
    | 'type'
    | 'start'
    | 'end'
    | 'q'
    | 'sort'
    | 'min'
    | 'max'
    | 'month',
    string
  >
> & { scope?: 'year' | 'month' | 'all' }
export type OpenLedger = (filter?: LedgerFilter) => void
export type OpenDetail = (row: Transaction, sequence?: Transaction[]) => void
export type UpdateParams = (changes: Record<string, string | null>, replace?: boolean) => void
export type Transaction = {
  revision: string
  id: string
  date: string
  category: string
  subcategory: string
  type: string
  amount: number
  note: string
  account?: string
  book?: string
  currency?: string
  tags?: string
}
export type Category = { name: string; amount: number; share: number; records: number }
export type Daily = { date: string; amount: number; cumulative: number }
export type MonthReview = {
  note: string
  status: 'auto' | 'in_progress' | 'closed'
  updated_at?: string | null
}
export type Summary = {
  revision: string
  month: string | null
  months: string[]
  future_months?: string[]
  default_month?: string
  budget: number | null
  budget_limits: Record<string, number>
  budget_version: string
  previous_plan: { amount: number; limits: Record<string, number> } | null
  review?: MonthReview
  metrics: {
    income: number
    expense: number
    balance: number
    saving_rate: number
    records: number
    expense_change: number | null
    daily_average: number
    expense_count: number
    income_count: number
    expense_days: number
    median: number | null
  }
  coverage: {
    last_date: string
    is_partial: boolean
    observed_days: number
    month_days: number
  } | null
  comparison: { month: string; expense: number; partial: boolean; available: boolean } | null
  categories: Category[]
  income_categories: Category[]
  daily: Daily[]
  previous_daily: Daily[]
  recent: Transaction[]
  trend: {
    month: string
    income: number
    expense: number
    balance: number
    running_balance: number
  }[]
  weekday: { name: string; amount: number; records: number }[]
  insights: { tone: string; title: string; body: string }[]
}
export type Patterns = {
  subcategories: { category: string; subcategory: string; amount: number; records: number }[]
}
export type DataRoom = {
  pending_sources?: { name: string; bytes: number }[]
  storage?: { data_dir: string; backup_dir: string }
  duplicate_ids: number
  uncategorized: number
  tagged: number
  columns: string[]
  null_counts: Record<string, number>
  manifest: {
    rows?: number
    raw_rows?: number
    generated_at?: string
    date_min?: string
    date_max?: string
    master_sha256?: string
    months?: string[]
    source_files?: { name: string; display_name?: string; bytes: number; sha256: string }[]
    source_count?: number
    month_counts?: Record<string, number>
  }
}
export type ImportPreview = {
  future_rows: number
  retained_tags: number
  sha256: string
  matched_source?: string
  revision: string
  valid: boolean
  raw_rows: number
  unique_rows: number
  new_rows: number
  existing_rows: number
  updated_rows: number
  unchanged_rows: number
  changes: { id: string; fields: { field: string; before: string; after: string }[] }[]
  changes_truncated: boolean
  duplicate_rows: number
  issue_count: number
  issues: { row: number; reason: string }[]
  months: string[]
  sample: { date: string; category: string; type: string; amount: number }[]
}
type PeriodTotals = {
  records: number
  expense: number
  income: number
  balance: number
  saving_rate: number | null
  income_count: number
  expense_count: number
}
export type RecordedMonth = PeriodTotals & {
  month: string
  missing: false
  days: number
  partial: boolean
  budget: number
  remaining: number
  note: string
}
export type YearReview = {
  year: number
  revision: string
  metrics: PeriodTotals & {
    recorded_months: number
    complete_months: number
    monthly_average: number
    daily_average: number
    observed_days: number
    expense_days: number
    median: number | null
    budget: number
    within_budget: number
  }
  categories: Category[]
  income_categories: Category[]
  months: (RecordedMonth | { month: string; missing: true })[]
  quarters: (PeriodTotals & {
    quarter: number
    months: number
    complete: number
    start: string
    end: string
  })[]
  breakdown: (Patterns['subcategories'][number] & {
    share: number
    months: number
    average: number
  })[]
  daily: { date: string; amount: number; records: number }[]
  series: {
    month: string
    type: string
    category: string
    subcategory: string
    amount: number
    records: number
  }[]
  largest: Transaction[]
  first_date: string
  last_date: string
}
