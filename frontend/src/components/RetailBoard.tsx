import { useEffect, useMemo, useRef, useState } from 'react'
import { api, HOLIDAYS, type ComparisonRow, type SummaryRow, type TrendRow } from '../api'
import { money, num } from '../format'
import BoardPhasePanel from './BoardPhasePanel'
import BoardCategoryPanel from './BoardCategoryPanel'
import BoardTopProductsPanel from './BoardTopProductsPanel'
import CategoryFocus from './CategoryFocus'
import '../styles/RetailBoard.css'

interface BoardTab {
    id: string
    label: string
    ready: boolean
}

/** 参照 COO / STC 给的参考版面：顶部标题 + 分区 tab，一行 KPI，面板区。
 *  三个面板已接真实数据；Restock 摘要原来占第四格，与 Restock 整页重复，已删除。 */
const BOARD_TABS: BoardTab[] = [
    { id: 'revenue', label: 'Revenue & Profit/Loss Performance', ready: true },
    { id: 'returns', label: 'Returns & Revenue Leakage', ready: false },
    { id: 'promotions', label: 'Promotions Effectiveness', ready: false },
    { id: 'delivery', label: 'Shipment & Delivery Analysis', ready: false },
]

/** 默认节日：COO 指定先按今年圣诞和新年做样例 */
const DEFAULT_HOLIDAY = 'Christmas & New Year'

const PANELS = [
    { id: 'phase', title: 'Before / during / after the holiday', wide: false },
    { id: 'category', title: 'Revenue by category', wide: false },
    // 表格要 9 列，塞进半格会把商品名挤成一串省略号，所以占满整行
    { id: 'products', title: 'Top products', wide: true },
]

export default function RetailBoard() {
    const [summary, setSummary] = useState<SummaryRow | null>(null)
    const [holiday, setHoliday] = useState<string>(DEFAULT_HOLIDAY)
    // null = 跟随该节日最新的年份；用户点过年份才固定下来
    const [pickedYear, setPickedYear] = useState<number | null>(null)
    // 分类下钻：记住打开时的节日与年份，换掉之后自动失效
    const [focus, setFocus] = useState<
        { holiday: string; yr: number; row: ComparisonRow; storeTotal: number } | null
    >(null)
    const focusRef = useRef<HTMLDivElement>(null)

    // 一次把该节日所有年份的日序列取回来：既供面板 1 画图，也用来算「这个节日到底有哪几年」
    const [trend, setTrend] = useState<TrendRow[]>([])
    const [trendLoading, setTrendLoading] = useState(true)
    const [trendError, setTrendError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        api.summary()
            .then((res) => {
                if (!cancelled) setSummary(res.data[0] ?? null)
            })
            .catch(() => {
                // 接口挂了就保持占位，不把整页打断
            })
        return () => {
            cancelled = true
        }
    }, [])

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

    const basket =
        summary && summary.orders > 0 && summary.revenue > 0
            ? `$${(summary.revenue / summary.orders).toFixed(2)}`
            : '—'

    const kpis = [
        { key: 'revenue', label: 'Total revenue', value: money(summary?.revenue), hint: 'Net sales in the snapshot, refunds already netted out.' },
        {
            key: 'profit',
            label: 'Gross margin',
            value: summary?.margin_pct == null ? '—' : `${summary.margin_pct.toFixed(1)}%`,
            // 成本只有 88% 的销售额能对上，外推到全店会是编数字，所以只报毛利率
            hint: summary?.gross_profit == null
                ? 'No purchase price found for the sold SKUs.'
                : `Gross profit ${money(summary.gross_profit)} on ${money(summary.covered_sales)} of sales whose cost is known (${summary.cost_coverage_pct}% of revenue). COGS = units × latest purchase price; MANKEUMI in-house meat has no purchase records, so this is not extrapolated to the whole store.`,
        },
        { key: 'orders', label: 'Total invoices', value: num(summary?.orders), hint: 'One invoice per basket, not per line.' },
        { key: 'basket', label: 'Average basket', value: basket, hint: 'Revenue ÷ invoices. Includes wholesale invoices, so it is not a typical shopper basket.' },
        { key: 'units', label: 'Total units', value: num(summary?.units), hint: 'Units sold, not cartons.' },
    ]

    return (
        <div className="board">
            <header className="board-head">
                <div className="board-headline">
                    <h2 className="board-title">{holiday} — retail sales &amp; marketing analysis</h2>
                    <p className="board-sub">
                        {yr == null
                            ? 'no daily sales in the snapshot for this holiday yet'
                            : `${holiday} ${yr} · every panel below is on this year`}
                    </p>
                </div>
                <nav className="board-nav" aria-label="Board sections">
                    {BOARD_TABS.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            className={t.ready ? 'board-pill board-pill--on' : 'board-pill'}
                            disabled={!t.ready}
                            title={t.ready ? undefined : 'Not built yet'}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>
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
                    data-tip="Range of the database snapshot — these are record dates in the database, not the spreadsheet / report time."
                >
                    {summary ? `${summary.d_start} → ${summary.d_end}` : '2022-12-01 → 2026-10-22'}
                </span>
            </div>

            <section className="board-kpis" aria-label="Headline figures">
                {kpis.map((k) => (
                    <div key={k.key} className="board-kpi" title={k.hint}>
                        <div className="board-kpi-value">{k.value}</div>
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
                            <p className="board-phase-loading">
                                {trendLoading ? 'loading…' : 'No daily sales in the snapshot for this holiday.'}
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
                            <BoardTopProductsPanel holiday={holiday} yr={yr} />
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
        </div>
    )
}
