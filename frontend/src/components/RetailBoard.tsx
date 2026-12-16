import { useEffect, useMemo, useRef, useState } from 'react'
import { api, HOLIDAYS, type ComparisonRow, type SummaryRow, type TrendRow } from '../api'
import { money, num } from '../format'
import BoardPhasePanel from './BoardPhasePanel'
import BoardCategoryPanel from './BoardCategoryPanel'
import BoardTopProductsPanel from './BoardTopProductsPanel'
import CategoryFocus from './CategoryFocus'
import RestockPlan from './RestockPlan'
import BacktestPanel from './BacktestPanel'
import '../styles/RetailBoard.css'

interface BoardTab {
    id: 'revenue' | 'future' | 'backtest'
    label: string
}

/** 两个分区：营收看板 + 来年备货计划（复用 RestockPlan 组件）。*/
const BOARD_TABS: BoardTab[] = [
    { id: 'revenue', label: 'Revenue & Profit/Loss Performance' },
    { id: 'future', label: 'Future Restock Plan' },
    { id: 'backtest', label: 'Backtest 2026' },
]

/** 默认节日：COO 指定先按今年圣诞和新年做样例 */
const DEFAULT_HOLIDAY = 'Christmas & New Year'

/** 含首尾的天数。KPI 卡和商品表用的口径不同，两张都得把天数写出来才不会被当成同一段时间 */
function dayCount(a: string, b: string): number | null {
    const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)
    return Number.isFinite(ms) ? Math.round(ms / 86_400_000) + 1 : null
}

const PANELS = [
    { id: 'phase', title: 'Before / during / after the holiday', wide: false },
    { id: 'category', title: 'Revenue by category', wide: false },
    // 表格要 9 列，塞进半格会把商品名挤成一串省略号，所以占满整行
    { id: 'products', title: 'Top products', wide: true },
]

export default function RetailBoard() {
    // 汇总值必须记住它属于哪个「节日｜年份｜品类」：否则换年份时，
    // 新数据回来之前会继续显示上一个选择的数字（甚至全期数字），看起来像算错了
    const [summary, setSummary] = useState<{ key: string; row: SummaryRow | null } | null>(null)
    const [holiday, setHoliday] = useState<string>(DEFAULT_HOLIDAY)
    // null = 跟随该节日最新的年份；用户点过年份才固定下来
    const [pickedYear, setPickedYear] = useState<number | null>(null)
    const [view, setView] = useState<'revenue' | 'future' | 'backtest'>(() =>
        new URLSearchParams(window.location.search).get('view') === 'restock' ? 'future' : 'revenue',
    )
    // 备货页首次点开才挂载，之后一直留在 DOM 里只切换显隐：
    // 卸载会丢掉表格排序、卡片展开和滚动位置，回来还要把 forecast 重算一遍（2–5 s）
    const [restockMounted, setRestockMounted] = useState(view === 'future')
    // 分类下钻：记住打开时的节日与年份，换掉之后自动失效
    const [focus, setFocus] = useState<{ holiday: string; yr: number; row: ComparisonRow; storeTotal: number } | null>(null)
    const focusRef = useRef<HTMLDivElement>(null)

    // 一次把该节日所有年份的日序列取回来：既供面板 1 画图，也用来算「这个节日到底有哪几年」
    const [trend, setTrend] = useState<TrendRow[]>([])
    const [trendLoading, setTrendLoading] = useState(true)
    const [trendError, setTrendError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setTrendLoading(true)
        setTrendError(null)
        api.trend(holiday)
            .then((res) => {
                if (!cancelled) setTrend(res.data)
            })
            .catch((e: unknown) => {
                if (!cancelled) {
                    setTrend([])
                    setTrendError(e instanceof Error ? e.message : 'Could not load the trend')
                }
            })
            .finally(() => {
                if (!cancelled) setTrendLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [holiday])

    // 只认「节日当天有销售」的年份，而不是有任意一行日期的年份：
    // Christmas 2026 整段在快照之外（0 行），Melbourne Cup 2026 只有节前 3 天，
    // 两者列出来都只会得到一张残缺的图，而品类与商品两个面板完全没有数据。
    // 用这个口径后，11 个节日的可选年份与 c_index_dow / c_sku_lift 完全一致。
    const years = useMemo(() => {
        const during = new Set(trend.filter((r) => r.holiday_phase === 'during').map((r) => r.yr))
        return Array.from(during).sort((a, b) => a - b)
    }, [trend])
    const yr =
        pickedYear != null && years.includes(pickedYear)
            ? pickedYear
            : years.length > 0
                ? years[years.length - 1]
                : null

    const yearRows = useMemo(() => trend.filter((r) => r.yr === yr), [trend, yr])

    // 商品表的增量只算「节中」那几天（c_sku_lift 的口径），而 KPI 卡算的是整段窗口
    // （节前备货 + 节日 + 节后余波）。两者天数差很多（圣诞 2025 是 9 天 vs 58 天），
    // 所以要把天数分别写在两处，否则会被读成「商品增量只是 KPI 的一个切片」。
    const duringDays = useMemo(
        () => yearRows.filter((r) => r.holiday_phase === 'during').length,
        [yearRows],
    )

    // KPI 卡跟随控制条：节日/年份固定取窗口汇总；品类选中时 revenue/units 也过滤到该品类
    const summaryCategory =
        focus != null && focus.holiday === holiday && focus.yr === yr ? focus.row.biz_group : undefined

    // 没有可用年份时不做请求：以前这里会退回「全期快照」接口，
    // 于是首屏和换节日的瞬间会先显示 $100,443,791（2022-12-01 → 2026-10-22），
    // 而窗口汇总冷启动要好几秒，Wrong 数字就那样挂在节日标题下面
    const summaryKey = yr == null ? null : `${holiday}|${yr}|${summaryCategory ?? ''}`

    useEffect(() => {
        if (summaryKey == null || yr == null) {
            setSummary(null)
            return
        }
        let cancelled = false
        const key = summaryKey
        api.summary(holiday, yr, summaryCategory)
            .then((res) => {
                if (!cancelled) setSummary({ key, row: res.data[0] ?? null })
            })
            .catch(() => {
                // 失败就显示 —，不保留上一个选择的数字
                if (!cancelled) setSummary(null)
            })
        return () => {
            cancelled = true
        }
    }, [summaryKey, holiday, yr, summaryCategory])

    // 只有 key 对得上的汇总才算就绪；其余一律当加载中
    const summaryRow = summary != null && summary.key === summaryKey ? summary.row : null
    const summaryLoading = summaryKey != null && summaryRow == null
    const windowDays = summaryRow ? dayCount(summaryRow.d_start, summaryRow.d_end) : null

    // 品类行由 Board 统一取：面板 2 要画表，吸顶条的品类下拉也要用它填选项
    const [catRows, setCatRows] = useState<ComparisonRow[]>([])
    const [catLoading, setCatLoading] = useState(true)
    const [catError, setCatError] = useState<string | null>(null)

    useEffect(() => {
        if (yr == null) {
            setCatRows([])
            setCatLoading(false)
            return
        }
        let cancelled = false
        setCatLoading(true)
        setCatError(null)
        api.comparison(holiday, yr)
            .then((res) => {
                if (!cancelled) setCatRows(res.data)
            })
            .catch((e: unknown) => {
                if (!cancelled) {
                    setCatRows([])
                    setCatError(e instanceof Error ? e.message : 'Could not load the category index')
                }
            })
            .finally(() => {
                if (!cancelled) setCatLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [holiday, yr])

    // 各品类窗口总额之和 = 全店窗口总额，下钻里的占比就是拿它做分母
    const storeTotal = useMemo(
        () => catRows.reduce((s, r) => s + r.sales_day * r.days, 0),
        [catRows],
    )

    // 换了节日或年份，之前打开的分类视图就失效了
    const activeFocus = focus && focus.holiday === holiday && focus.yr === yr ? focus : null

    const openCategory = (group: string) => {
        const row = catRows.find((r) => r.biz_group === group)
        if (row && yr != null) setFocus({ holiday, yr, row, storeTotal })
    }

    // 打开后滚过去，否则点击发生在页面中部、新内容在下方看不见
    useEffect(() => {
        if (!activeFocus) return
        focusRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, [activeFocus])

    // 品类过滤时 POS 发票没有品类维度：invoices/basket 只能给全店口径，
    // 混着品类 revenue 算出来的 basket 是假数字，所以直接显示破折号
    const scoped = summaryCategory != null
    const basket =
        !scoped && summaryRow && summaryRow.orders > 0 && summaryRow.revenue > 0
            ? `$${(summaryRow.revenue / summaryRow.orders).toFixed(2)}`
            : '—'

    const kpis = [
        {
            key: 'revenue',
            label: 'Total revenue',
            value: money(summaryRow?.revenue),
            hint: scoped
                ? `Net sales of ${summaryCategory} inside the holiday window, refunds already netted out.`
                : 'Net sales inside the holiday window, refunds already netted out.',
        },
        {
            key: 'profit',
            label: 'Gross margin',
            value: summaryRow?.margin_pct == null ? '—' : `${summaryRow.margin_pct.toFixed(1)}%`,
            // 成本只有 88% 的销售额能对上，外推到全店会是编数字，所以只报毛利率
            hint: summaryRow?.gross_profit == null
                ? 'No purchase price found for the sold SKUs.'
                : `Gross profit ${money(summaryRow.gross_profit)} on ${money(summaryRow.covered_sales)} of sales whose cost is known (${summaryRow.cost_coverage_pct}% of revenue). COGS = units × latest purchase price; MANKEUMI in-house meat has no purchase records, so this is not extrapolated to the whole store.`,
        },
        {
            key: 'orders',
            label: 'Total invoices',
            value: scoped ? '—' : num(summaryRow?.orders),
            hint: scoped
                ? 'POS does not track invoices per category — pick "All categories" for the whole-store count.'
                : 'One invoice per basket, not per line. Whole store inside the holiday window.',
        },
        {
            key: 'basket',
            label: 'Average basket',
            value: basket,
            hint: scoped
                ? 'Needs the whole-store invoice count; pick "All categories".'
                : 'Revenue ÷ invoices. Includes wholesale invoices, so it is not a typical shopper basket.',
        },
        {
            key: 'units',
            label: 'Total units',
            value: num(summaryRow?.units),
            hint: 'Units sold, not cartons.',
        },
    ]

    return (
        <>
        {view === 'backtest' ? <>
            <h1 className="title">Holiday Sales Inspect</h1>
            <p className="description">snapshot: 2022-12-01 - 2026-10-22 · index 1.00 = a normal day of that weekday</p>
        </> : <header className="workspace-mast">
            <div>
                <p className="workspace-kicker"><span className="workspace-brand-mark" aria-hidden="true">▥</span> Retail intelligence</p>
                <h1>Holiday Sales Inspect</h1>
            </div>
            <div className="workspace-dataset">
                <span>Sales snapshot</span><strong>01 Dec 2022 – 22 Oct 2026</strong>
                <small>Index 1.00 = a normal day of that weekday</small>
            </div>
        </header>}
        <div className={view === 'backtest' ? 'board' : 'board workspace-ui'}>
            <header className="board-head">
                {/* 节日/年份的说明行已移除：备货区有自己的参数副标题，
                    营收区的口径在控制条里也能看出来，这两行只剩重复信息 */}
                <nav className="board-nav" aria-label="Board sections">
                    {BOARD_TABS.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            className={view === t.id ? 'board-pill board-pill--on' : 'board-pill'}
                            aria-pressed={view === t.id}
                            onClick={() => {
                                setView(t.id)
                                if (t.id === 'future') setRestockMounted(true)
                            }}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>
            </header>
            {/* 营收区照旧按需挂载；备货区首次点开后就一直留着（切走时 hidden），
                否则每次切回来都要重算一遍 forecast（2–5 s） */}
            {view === 'revenue' && (
                <>
                    <header className="workspace-section-heading">
                        <div><p className="workspace-kicker">Sales performance</p><h2>{holiday}</h2></div>
                        <span className="workspace-scope">{summaryCategory ?? 'All categories'}{yr != null && ` · ${yr}`}</span>
                    </header>
                    {/* 控制条吸顶：页面很长，滚到分类或商品表时还得能换节日/年份 */}
                    <div className="board-controls">
                        <label className="board-select">
                            <span className="board-select-label">Holiday</span>
                            <select
                                className="board-holiday"
                                value={holiday}
                                aria-label="Holiday"
                                onChange={(e) => {
                                    setHoliday(e.target.value)
                                    // 换节日后年份要重新挑：多数节日有 2026，圣诞只到 2025
                                    setPickedYear(null)
                                }}
                            >
                                {HOLIDAYS.map((h) => (
                                    <option key={h} value={h}>{h}</option>
                                ))}
                            </select>
                        </label>
                        <span className="board-years" role="group" aria-label="Snapshot year">
                            {years.map((y) => (
                                <button
                                    key={y}
                                    type="button"
                                    className={y === yr ? 'board-year is-active' : 'board-year'}
                                    aria-pressed={y === yr}
                                    onClick={() => setPickedYear(y)}
                                >
                                    {y}
                                </button>
                            ))}
                        </span>
                        {/* 品类下拉：选中即打开下钻视图，"All categories" 收起 */}
                        <label className="board-select">
                            <span className="board-select-label">Category</span>
                            <select
                                className="board-holiday"
                                aria-label="Category"
                                value={activeFocus?.row.biz_group ?? ''}
                                disabled={catLoading || catRows.length === 0}
                                onChange={(e) => {
                                    if (e.target.value === '') setFocus(null)
                                    else openCategory(e.target.value)
                                }}
                            >
                                <option value="">All categories</option>
                                {catRows.map((r) => (
                                    <option key={r.biz_group} value={r.biz_group}>{r.biz_group}</option>
                                ))}
                            </select>
                        </label>
                        <span
                            className="board-range tip tip--end"
                            tabIndex={0}
                            data-tip={
                                windowDays != null
                                    ? `${windowDays} days: the lead-up, the holiday itself and the tail after it. The KPI cards below sum all of them; Top products only counts the holiday days.`
                                    : 'First → last day of the window behind the KPI cards below — the holiday window of the selected year.'
                            }
                        >
                            {summaryLoading && <span className="board-spin" aria-hidden="true" />}
                            {summaryRow ? (
                                <>
                                    {summaryRow.d_start} → {summaryRow.d_end}
                                    {windowDays != null && <span className="board-range-days"> · {windowDays}d</span>}
                                </>
                            ) : summaryLoading ? (
                                'summarising…'
                            ) : (
                                '—'
                            )}
                        </span>
                    </div>

                    <section
                        className="board-kpis"
                        aria-label="Headline figures"
                        aria-busy={summaryLoading}
                        data-loading={summaryLoading ? 'true' : 'false'}
                    >
                        {kpis.map((k) => (
                            <div key={k.key} className="board-kpi" title={k.hint}>
                                <div className="board-kpi-value">
                                    {/* 冷启动要 1.7–4.5 s（首次按窗口聚合 c_daily_sku），
                                        骨架条让「还在算」和「真的是 0」区分开 */}
                                    {summaryLoading ? <span className="board-kpi-skeleton" aria-hidden="true" /> : k.value}
                                </div>
                                <div className="board-kpi-label">{k.label}</div>
                            </div>
                        ))}
                    </section>

                    <section className="board-grid">
                        {PANELS.map((p) => (
                            <article key={p.id} className={p.wide ? 'board-panel board-panel--wide' : 'board-panel'}>
                                <h3 className="board-panel-title">{p.title}</h3>
                                {/* 没有可用年份时不渲染面板，免得三个空图各写一句"没有数据" */}
                                {yr == null ? (
                                    <p className={trendError ? 'board-phase-error' : 'board-phase-loading'} role="status">
                                        {trendError ?? (trendLoading ? 'Loading daily sales…' : 'No daily sales in the snapshot for this holiday.')}
                                    </p>
                                ) : p.id === 'phase' ? (
                                    <BoardPhasePanel
                                        holiday={holiday}
                                        yr={yr}
                                        rows={yearRows}
                                        loading={trendLoading}
                                        error={trendError}
                                    />
                                ) : p.id === 'category' ? (
                                    <BoardCategoryPanel
                                        holiday={holiday}
                                        yr={yr}
                                        rows={catRows}
                                        loading={catLoading}
                                        error={catError}
                                        onPick={(row, total) => setFocus({ holiday, yr, row, storeTotal: total })}
                                        activeGroup={activeFocus?.row.biz_group ?? null}
                                    />
                                ) : (
                                    <BoardTopProductsPanel holiday={holiday} yr={yr} duringDays={duringDays} />
                                )}
                            </article>
                        ))}
                    </section>

                    {/* 分类下钻：点上面的品类名就展开，页面自己滚过去 */}
                    {activeFocus && (
                        <div ref={focusRef} className="board-focus-anchor">
                            <CategoryFocus
                                holiday={holiday}
                                yr={activeFocus.yr}
                                row={activeFocus.row}
                                storeTotal={activeFocus.storeTotal}
                                onClose={() => setFocus(null)}
                            />
                        </div>
                    )}
                </>
            )}
            {restockMounted && (
                <div hidden={view !== 'future'}>
                    <RestockPlan />
                </div>
            )}
            {view === 'backtest' && <BacktestPanel />}
        </div>
        </>
    )
}
