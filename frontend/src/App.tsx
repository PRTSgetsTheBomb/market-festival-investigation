import { useEffect, useState } from 'react'
import {
  api,
  type ApiResult,
  type BaselineRow,
  type ComparisonRow,
  type TopProductRow,
  type TrendRow,
  type YoyRow,
} from './api'
import TopBar from './components/TopBar'
import TrendChart from './components/TrendChart'
import ComparisonChart from './components/ComparisonChart'
import ProductTable from './components/ProductTable'
import RestockPlan from './components/RestockPlan'
import YearFallback from './components/YearFallback'
import './styles/App.css'

// 数据快照截止 2026-10-22，这两个节日在 2026 年的窗口在截止日之后
const HOLIDAY_NOTES: Record<string, string> = {
  'Melbourne Cup':
    '2026 not covered yet: the window starts on 2026-10-20 but the data snapshot ends on 2026-10-22, so only 3 of 29 days exist.',
  'Christmas & New Year':
    '2026 not covered yet: the holiday falls after the data snapshot ends on 2026-10-22, so there is no 2026 data.',
}

interface Query<T> {
  data: T[]
  loading: boolean
  error: string | null
}

function useApiData<T>(load: () => Promise<ApiResult<T>>, deps: unknown[]): Query<T> {
  const [state, setState] = useState<Query<T>>({ data: [], loading: true, error: null })

  useEffect(() => {
    let cancelled = false
    setState((prev) => ({ ...prev, loading: true, error: null }))

    load()
      .then((res) => {
        if (!cancelled) setState({ data: res.data, loading: false, error: null })
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setState({ data: [], loading: false, error: e instanceof Error ? e.message : 'Unknown error' })
      })

    return () => {
      cancelled = true
    }
  }, deps)

  return state
}

function HolidayNote({ holiday }: { holiday: string }) {
  const note = HOLIDAY_NOTES[holiday]
  if (!note) return null
  return <p className='holiday-note'>{note}</p>
}

/**
 * 节日的 yr 是事件所在年，而窗口会跨年（Christmas 2024 = 2024-11-26 … 2025-01-22），
 * 所以不能用日历日期的年份过滤。c_calendar 里 d − day_offset 恒等于事件起始日，
 * 取它的年份即得节日的 yr。
 */
function holidayYear(d: string, dayOffset: number): number {
  const start = new Date(`${d}T00:00:00`)
  start.setDate(start.getDate() - dayOffset)
  return start.getFullYear()
}

// 页签定义；顺序即方向键的移动顺序
const TABS = [
  { id: 'analysis', label: 'Analysis' },
  { id: 'restock', label: 'Restock plan' },
] as const

type TabId = (typeof TABS)[number]['id']

const TAB_KEY = 'app.tab'

// 刷新后回到原来那个页签（否则一刷新就跳回 Analysis，看起来就像"回到顶部"）
function readTab(): TabId {
  try {
    const saved = sessionStorage.getItem(TAB_KEY)
    return TABS.some((t) => t.id === saved) ? (saved as TabId) : 'analysis'
  } catch {
    return 'analysis'
  }
}

export default function App() {
  // 全页共用一套上下文：
  //   holiday  → 四张图共用（页面在讲同一个节日）
  //   bizGroup → 两张趋势图共用（同一个量，两种画法）
  //   yr       → 三个按年份取数的区块共用
  // 区块内的下拉绑定的是同一份 state，在哪儿改都行。
  const [holiday, setHoliday] = useState('Easter')
  const [bizGroup, setBizGroup] = useState('') // Store total
  const [yr, setYr] = useState(2024)
  const [tab, setTab] = useState<TabId>(readTab)

  useEffect(() => {
    try {
      sessionStorage.setItem(TAB_KEY, tab)
    } catch {
      // 隐私模式下可能不可写，忽略
    }
  }, [tab])

  // ARIA tabs：左右方向键（Home / End）在页签间移动，并把焦点带过去
  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>, id: TabId) => {
    const i = TABS.findIndex((t) => t.id === id)
    let next: number | null = null
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = TABS.length - 1
    if (next == null) return
    e.preventDefault()
    const target = TABS[next]
    setTab(target.id)
    document.getElementById(`tab-${target.id}`)?.focus()
  }

  const yoy = useApiData<YoyRow>(
    () => api.yoy(holiday, bizGroup || undefined),
    [holiday, bizGroup],
  )
  const trend = useApiData<TrendRow>(
    () => api.trend(holiday, bizGroup || undefined),
    [holiday, bizGroup],
  )
  const baselines = useApiData<BaselineRow>(
    () => api.baseline(holiday, bizGroup || undefined),
    [holiday, bizGroup],
  )
  const comparison = useApiData<ComparisonRow>(
    () => api.comparison(holiday, yr),
    [holiday, yr],
  )
  const products = useApiData<TopProductRow>(
    () => api.topProducts(holiday, yr, 20),
    [holiday, yr],
  )

  const loading =
    yoy.loading || trend.loading || baselines.loading || comparison.loading || products.loading
  const error = yoy.error ?? trend.error ?? baselines.error ?? comparison.error ?? products.error

  // 日序列按所选节日年份取真实日期，避免多年数据挤在同一个 day_offset 上
  const windowRows = trend.data.filter((r) => holidayYear(r.d, r.day_offset) === yr)
  // 该节日在快照里实际有数据的年份，空状态直接拿它做「切到某年」的按钮
  const availableYears = Array.from(
    new Set(trend.data.map((r) => holidayYear(r.d, r.day_offset))),
  ).sort()
  // 该节日的完整 day_offset 轴（跨年份取并集），两张趋势图共用它才能逐点对齐
  const offsets = Array.from(new Set(trend.data.map((r) => r.day_offset))).sort((a, b) => a - b)
  // 节期高亮区间同样共用，两张图的高亮带位置一致
  const duringOffsets = Array.from(
    new Set(trend.data.filter((r) => r.holiday_phase === 'during').map((r) => r.day_offset)),
  ).sort((a, b) => a - b)

  return (
    <main className="app">
      <h1 className='title'>Holiday Sales Inspect</h1>
      <p className='description'>
        snapshot: 2022-12-01 - 2026-10-22 · index 1.00 = a normal day of that weekday
      </p>

      <div className='tabs' role='tablist' aria-label='Views'>
        {TABS.map((t) => (
          <button
            key={t.id}
            type='button'
            role='tab'
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            // 只有当前 tab 在 Tab 序列里，切换靠方向键 —— 这是 ARIA tabs 的标准模式
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? 'tab tab-active' : 'tab'}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onTabKey(e, t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'restock' ? (
        <div role='tabpanel' id='panel-restock' aria-labelledby='tab-restock'>
          <RestockPlan />
        </div>
      ) : (
        <div role='tabpanel' id='panel-analysis' aria-labelledby='tab-analysis'>
          <TopBar
            holiday={holiday}
            bizGroup={bizGroup}
            yr={yr}
            onHoliday={setHoliday}
            onBizGroup={setBizGroup}
            onYear={setYr}
          />

          {/* 图上点一下会改这些筛选，给一条可撤销的痕迹，免得不知道自己点歪了 */}
          {(holiday !== 'Easter' || bizGroup !== '' || yr !== 2024) && (
            <div className='filter-chips' aria-label='Active filters'>
              {holiday !== 'Easter' && (
                <span className='chip'>
                  Holiday: {holiday}
                  <button type='button' onClick={() => setHoliday('Easter')} aria-label='Clear the holiday filter'>
                    ×
                  </button>
                </span>
              )}
              {bizGroup !== '' && (
                <span className='chip'>
                  Category: {bizGroup}
                  <button type='button' onClick={() => setBizGroup('')} aria-label='Clear the category filter'>
                    ×
                  </button>
                </span>
              )}
              {yr !== 2024 && (
                <span className='chip'>
                  Year: {yr}
                  <button type='button' onClick={() => setYr(2024)} aria-label='Clear the year filter'>
                    ×
                  </button>
                </span>
              )}
            </div>
          )}

          <HolidayNote holiday={holiday} />

          {error && (
            <div className='error-message'>
              {error}
            </div>
          )}

          <div className='board'>
            {loading && (
              <div className='board-loading' role='status' aria-live='polite'>
                <span>loading…</span>
              </div>
            )}

            <section className='section'>
              <div className='section-header'>
                <h2>Year over year - {holiday}</h2>
              </div>
              <p className='section-hint'>
                one line per year, aligned on the holiday · dashed = a normal day outside the window · click a line to show that year below
              </p>
              <TrendChart
                rows={yoy.data}
                offsets={offsets}
                duringOffsets={duringOffsets}
                baselines={baselines.data}
                years={availableYears}
                onPickYear={setYr}
              />
            </section>

            <section className='section'>
              <div className='section-header'>
                <h2>Daily Series - {holiday} {yr}</h2>
              </div>
              <p className='section-hint'>
                every day of the {yr} window · {bizGroup || 'store total'}
              </p>
              {!loading && (
                windowRows.length === 0
                  ? (
                    <YearFallback
                      text={`No ${yr} data for ${holiday}: the window falls outside the snapshot (2022-12-01 – 2026-10-22).`}
                      years={availableYears}
                      current={yr}
                      onPick={setYr}
                    />
                  )
                  : (
                    <TrendChart
                      rows={windowRows}
                      mode="window"
                      yr={yr}
                      offsets={offsets}
                      duringOffsets={duringOffsets}
                      baselines={baselines.data}
                      years={availableYears}
                    />
                  )
              )}
            </section>

            <section className='section'>
              <div className='section-header'>
                <h2>Category index - {holiday} {yr}</h2>
              </div>
              <p className='section-hint'>
                holiday sales ÷ normal day of the same weekday, per category · click a bar to switch the charts above to that category
              </p>
              {!loading && (
                comparison.data.length === 0
                  ? (
                    <YearFallback
                      text={`No ${yr} category data for ${holiday}.`}
                      years={availableYears}
                      current={yr}
                      onPick={setYr}
                    />
                  )
                  : <ComparisonChart rows={comparison.data} onPick={setBizGroup} />
              )}
            </section>

            <section className='section'>
              <div className='section-header'>
                <h2>Top products - {holiday} {yr}</h2>
              </div>
              <p className='section-hint'>ranked by extra sales against the normal weekdays</p>
              {!loading && (
                products.data.length === 0
                  ? (
                    <YearFallback
                      text={`No ${yr} product list for ${holiday}.`}
                      years={availableYears}
                      current={yr}
                      onPick={setYr}
                    />
                  )
                  : <ProductTable rows={products.data} />
              )}
            </section>
          </div>
        </div>
      )}
    </main>
  )
}
