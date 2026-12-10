import { useEffect, useState } from 'react'
import {
    api,
    BIZ_GROUPS,
    HOLIDAYS,
    type ForecastMeta,
    type ForecastRow,
} from '../api'
import { money, num } from '../format'
import ForecastVsActualChart from './ForecastVsActualChart'
import RestockCards from './RestockCards'
import '../styles/RestockPlan.css'

// 只给"未来"备货：当前是 2026 年，可选 2027 / 2028
const TARGET_YEARS = [2027, 2028] as const
const LIMITS = [50, 100, 200, 500] as const

// Growth % 和 Min amount 输入框已从界面移除，接口仍要这两个参数，用固定口径
const FIXED_GROWTH = 0
const FIXED_MIN_AMOUNT = 100

/** 短保品类（P50 备货）与耐储品类（P75）用不同颜色区分，与说明文字的口径一致。 */
const isChilled = (bizGroup: string) =>
    bizGroup === 'Fresh & Frozen' || bizGroup === 'Bakery & Festive'

/** 小占比不要显示成 0%，否则看起来像没有备货。 */

// 卡片排序下拉的文案；与表格表头共用同一个 sort 状态
const CARD_SORT_LABELS: Record<string, string> = {
    cost: 'biggest spend',
    order_qty: 'most units',
    gross_profit: 'most profit',
    margin: 'best margin',
    name: 'name A–Z',
}

interface Params {
    holiday: string
    targetYr: number
    /** 'all' 或一个 biz_group 名 */
    category: string
    limit: number
}

interface State {
    rows: ForecastRow[]
    meta: ForecastMeta | null
    loading: boolean
    error: string | null
}

function toCsv(rows: ForecastRow[], meta: ForecastMeta): string {
    const years = meta.history_years ?? []
    const header = [
        'product_code', 'name', 'biz_group', 'category',
        ...years.map((y) => `qty_${y}`),
        'quantile', 'predicted_qty', 'order_qty',
        'unit_price', 'cost', 'retail_price', 'revenue', 'gross_profit', 'margin_pct',
        'confidence', 'outlier', 'actual_qty',
    ]
    const esc = (v: unknown) => {
        const s = v == null ? '' : String(v)
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [header.join(',')]
    for (const r of rows) {
        const histMap = new Map(r.hist.map((h) => [h.yr, h.qty]))
        lines.push([
            r.product_code, r.name ?? '', r.biz_group, r.category ?? '',
            ...years.map((y) => histMap.get(y) ?? 0),
            r.quantile, r.predicted_qty, r.order_qty,
            r.unit_price ?? '', r.cost ?? '', r.retail_price ?? '', r.revenue ?? '',
            r.gross_profit ?? '', r.margin == null ? '' : Math.round(r.margin * 1000) / 10,
            r.confidence, r.outlier ? 'outlier' : '', r.actual_qty ?? '',
        ].map(esc).join(','))
    }
    return lines.join('\n')
}

const DEFAULT_PARAMS: Params = {
    // 默认规划下一年：窗口自动按节日日历推
    holiday: 'Christmas & New Year',
    targetYr: 2027,
    category: 'all',
    limit: 100,
}

const PARAMS_KEY = 'restock.params'
const SCROLL_KEY = 'restock.scrollY'

/**
 * 刷新后回到原来的筛选条件。数据是异步来的，浏览器自己的滚动恢复会因为
 * "那一刻页面还没这么高"而失效，所以滚动位置也自己存一份。
 */
function loadParams(): Params {
    try {
        const raw = sessionStorage.getItem(PARAMS_KEY)
        if (!raw) return DEFAULT_PARAMS
        const p = JSON.parse(raw) as Partial<Record<keyof Params, unknown>>
        const holiday =
            typeof p.holiday === 'string' && (HOLIDAYS as readonly string[]).includes(p.holiday)
                ? p.holiday
                : DEFAULT_PARAMS.holiday
        const targetYr = (TARGET_YEARS as readonly number[]).includes(Number(p.targetYr))
            ? Number(p.targetYr)
            : DEFAULT_PARAMS.targetYr
        const limit = (LIMITS as readonly number[]).includes(Number(p.limit))
            ? Number(p.limit)
            : DEFAULT_PARAMS.limit
        const category =
            p.category === 'all' ||
            (typeof p.category === 'string' && (BIZ_GROUPS as readonly string[]).includes(p.category))
                ? p.category
                : DEFAULT_PARAMS.category
        return {
            holiday,
            targetYr,
            limit,
            category: typeof category === 'string' ? category : DEFAULT_PARAMS.category,
        }
    } catch {
        return DEFAULT_PARAMS
    }
}

// 只在真正的页面加载后恢复一次滚动；切 tab 再用同一个位置会显得很怪
let scrollRestored = false

export default function RestockPlan() {
    // draft 是界面上正在编辑的值；applied 是真正发起请求的值，点 Inspect 才同步
    const [applied, setApplied] = useState<Params>(loadParams)
    const [draft, setDraft] = useState<Params>(applied)
    const [nonce, setNonce] = useState(0)
    const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'cost', dir: 'desc' })
    const [state, setState] = useState<State>({ rows: [], meta: null, loading: true, error: null })
    const [overrides, setOverrides] = useState<Record<string, number>>({})
    const [packError, setPackError] = useState<string | null>(null)
    // 写入失败时用它强制重挂载输入框，把单元格恢复成数据库里的真实值
    const [packRevision, setPackRevision] = useState(0)
    // 默认卡片墙（店长看图看金额），要看单价/毛利明细时切表格
    const [view, setView] = useState<'cards' | 'table'>('cards')
    // 导出全量 CSV 时要补一次请求，期间按钮显示 Preparing…
    const [exporting, setExporting] = useState(false)

    // 人工箱规存在数据库 c_pack_override 里：供应商报价有 2.5% 的 SKU 拿不到箱规，
    // 而报价历史、采购行描述、单价÷成本三者互相矛盾（一致率 16–44%），不能自动推断，只能人工确认一次后复用。
    const loadPacks = () =>
        api.packOverrides
            .list()
            .then((res) => {
                const next: Record<string, number> = {}
                for (const row of res.data) next[row.product_code] = row.pack_unit
                setOverrides(next)
            })
            .catch(() => {
                // 读不到列表不影响预测：forecast 内部同样会应用数据库里的箱规
            })

    useEffect(() => {
        void loadPacks()
    }, [])

    // 记住筛选条件，刷新后还在同一个视图上
    useEffect(() => {
        try {
            sessionStorage.setItem(PARAMS_KEY, JSON.stringify(applied))
        } catch {
            // 隐私模式下 sessionStorage 可能不可写，静默忽略
        }
    }, [applied])

    // 滚动位置：边滚边存，等第一次结果渲染出来再落回去
    useEffect(() => {
        let raf = 0
        const onScroll = () => {
            cancelAnimationFrame(raf)
            raf = requestAnimationFrame(() => {
                try {
                    sessionStorage.setItem(SCROLL_KEY, String(Math.round(window.scrollY)))
                } catch {
                    // 同上
                }
            })
        }
        window.addEventListener('scroll', onScroll, { passive: true })
        return () => {
            cancelAnimationFrame(raf)
            window.removeEventListener('scroll', onScroll)
        }
    }, [])

    useEffect(() => {
        if (scrollRestored || state.loading || !state.meta) return
        scrollRestored = true
        let top = 0
        try {
            top = Number(sessionStorage.getItem(SCROLL_KEY) ?? '0')
        } catch {
            return
        }
        if (!Number.isFinite(top) || top <= 0) return
        // 等这一帧的布局完成，否则页面还没这么高，scrollTo 会被截断
        requestAnimationFrame(() => window.scrollTo({ top }))
    }, [state.loading, state.meta])

    const dirty =
        draft.holiday !== applied.holiday ||
        draft.targetYr !== applied.targetYr ||
        draft.category !== applied.category ||
        draft.limit !== applied.limit

    const inspect = () => {
        setApplied({ ...draft })
        setNonce((n) => n + 1)
    }

    useEffect(() => {
        let cancelled = false
        setState((prev) => ({ ...prev, loading: true, error: null }))
        api
            .forecast(
                applied.holiday,
                applied.targetYr,
                FIXED_GROWTH,
                FIXED_MIN_AMOUNT,
                applied.limit,
                sort.key,
                sort.dir,
                applied.category === 'all' ? undefined : applied.category,
            )
            .then((res) => {
                if (cancelled) return
                setState({ rows: res.data, meta: res.meta as unknown as ForecastMeta, loading: false, error: null })
            })
            .catch((e: unknown) => {
                if (cancelled) return
                setState({ rows: [], meta: null, loading: false, error: e instanceof Error ? e.message : 'Unknown error' })
            })
        return () => {
            cancelled = true
        }
    }, [applied, nonce, sort])

    const reportPackError = (e: unknown) => {
        setPackError(e instanceof Error ? e.message : 'Could not save the pack size')
        setPackRevision((v) => v + 1)
        void loadPacks()
        setNonce((n) => n + 1)
    }

    const resetPacks = () => {
        const codes = Object.keys(overrides)
        if (codes.length === 0) return
        setPackError(null)
        setOverrides({})
        Promise.all(codes.map((code) => api.packOverrides.remove(code)))
            .then(() => setNonce((n) => n + 1))
            .catch(reportPackError)
    }

    const setParams = (next: Params) => setDraft(next)
    const params = draft

    const meta = state.meta
    const totals = meta?.totals
    const windowInfo = meta?.window
    const backtest = meta?.backtest
    const groups = meta?.groups ?? []
    const years = meta?.history_years ?? []
    const growth = meta?.params?.growth ?? 0
    // 有没有可对账的实际销量（目标年窗口已完整结束）
    const hasActuals = state.rows.some((r) => r.actual_qty != null && r.actual_qty > 0)

    // ── 回测数据 ──
    // 备货目标是 2027/2028，窗口还没结束，目标年永远没有 actual_qty，
    // 于是 meta.backtest 恒为 null、Forecast vs Actual 永远不显示。
    // 改成用「最近一个完整周期」跑同一套模型：history_years 里的最大年一定窗口完整，
    // 以它为 target 再请求一次，就能拿到该周期的 actual_qty 做对照。
    const historyYears = meta?.history_years ?? []
    const btYear = historyYears.length > 0 ? Math.max(...historyYears) : null
    const btKey =
        meta && btYear != null ? `${applied.holiday}|${applied.category}|${btYear}` : null
    const [bt, setBt] = useState<{ key: string; yr: number; rows: ForecastRow[] } | null>(null)

    useEffect(() => {
        if (btKey == null || btYear == null || hasActuals) return
        if (bt?.key === btKey) return
        let cancelled = false
        // limit 500 足够：图表只取实际销量最高的 12 个
        api
            .forecast(
                applied.holiday,
                btYear,
                FIXED_GROWTH,
                FIXED_MIN_AMOUNT,
                500,
                'order_qty',
                'desc',
                applied.category === 'all' ? undefined : applied.category,
            )
            .then((res) => {
                if (!cancelled) setBt({ key: btKey, yr: btYear, rows: res.data })
            })
            .catch(() => {
                // 回测只是附加信息，失败就不显示这一块
                if (!cancelled) setBt(null)
            })
        return () => {
            cancelled = true
        }
        // bt 有意不进依赖：只按 key 判断是否已取过，避免自触发循环
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [btKey, btYear, hasActuals, applied.holiday, applied.category])

    const btReady = bt != null && bt.key === btKey
    const chartRows = hasActuals ? state.rows : btReady ? bt.rows : []
    const chartYear = hasActuals ? applied.targetYr : btReady ? bt.yr : null
    const showChart =
        chartYear != null && chartRows.some((r) => r.actual_qty != null && r.actual_qty > 0)

    // 点击表头排序：同一列再点切换升降序；数值列默认降序，文本列默认升序
    const toggleSort = (key: string, kind: 'text' | 'num') => {
        setSort((prev) =>
            prev.key === key
                ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
                : { key, dir: kind === 'num' ? 'desc' : 'asc' },
        )
    }

    const renderSortTh = (key: string, label: string, kind: 'text' | 'num') => {
        const active = sort.key === key
        const className = kind === 'num' ? 'num sort-th' : 'sort-th'
        return (
            <th
                key={key}
                className={active ? `${className} sort-th--active` : className}
                onClick={() => toggleSort(key, kind)}
                title={`Sort by ${label}`}
            >
                {label}
                <span className="sort-ind">{active ? (sort.dir === 'desc' ? '▼' : '▲') : '↕'}</span>
            </th>
        )
    }

    const download = async () => {
        if (!meta || state.rows.length === 0 || exporting) return
        setExporting(true)
        try {
            // 界面只显示 limit 行，但 CSV 必须是完整采购单：
            // 行数不够时按同一套参数再取一次全量（all=true，不截断）
            const complete = totals != null && state.rows.length >= totals.skus
            const rows = complete
                ? state.rows
                : (
                      await api.forecast(
                          applied.holiday,
                          applied.targetYr,
                          FIXED_GROWTH,
                          FIXED_MIN_AMOUNT,
                          applied.limit,
                          sort.key,
                          sort.dir,
                          applied.category === 'all' ? undefined : applied.category,
                          undefined,
                          true,
                      )
                  ).data
            // BOM 不能少：Excel 默认按本地代码页打开 CSV，没有 BOM 时
            // 韩文商品名会变成一串乱码（浏览器里看是好的，导到 Excel 才坏）
            const blob = new Blob(['\uFEFF', toCsv(rows, meta)], { type: 'text/csv;charset=utf-8' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `restock-${meta.holiday.replace(/\s+/g, '-')}-${meta.target_yr}.csv`
            // 必须挂到文档里再点：detached 的 <a> 在部分 Chromium 版本里不会触发下载
            document.body.appendChild(a)
            a.click()
            a.remove()
            // 立刻 revoke 会在浏览器读完 blob 之前把 URL 作废，十几万行的 CSV 会直接失败
            setTimeout(() => URL.revokeObjectURL(url), 10_000)
        } catch (e: unknown) {
            setState((prev) => ({
                ...prev,
                error: e instanceof Error ? `Could not build the CSV: ${e.message}` : 'Could not build the CSV',
            }))
        } finally {
            setExporting(false)
        }
    }

    return (
        <section className="restock restock-dash" aria-busy={state.loading}>
            {/* ══ 头部卡：标题 + 筛选（对应参考图的 Dashboard 标题区）══ */}
            <div className="dash-card dash-head">
                <h2 className="dash-title">Demand Forecast &amp; Replenishment Dashboard</h2>
                <p className="dash-sub">
                    {applied.holiday} · target {applied.targetYr}
                    {/* 选了单个品类时数字只覆盖那一个品类，副标题不写出来就会被当成全店 */}
                    {applied.category !== 'all' && <> · category <b>{applied.category}</b></>}
                    {windowInfo && (
                        <>
                            {' '}· window <b>{windowInfo.d_window_start}</b> → <b>{windowInfo.d_window_end}</b>
                            {' '}({windowInfo.lead_days}d lead + holiday + {windowInfo.trail_days}d trail)
                            {/* 没有官方日期规则的节日（AFL 决赛日）：窗口按往年规律推，说明白免得被当作正式赛程 */}
                            {windowInfo.estimated && (
                                <>
                                    {' · '}
                                    <span
                                        className="tip dash-est"
                                        tabIndex={0}
                                        data-tip={`${applied.holiday} has no published rule for ${applied.targetYr}. The window sits on the last Friday of September — the same position as every season in the data — and the forecast only uses relative days around it, so a one-week shift changes little. Check the league's fixture once it is out.`}
                                    >
                                        date estimated
                                    </span>
                                </>
                            )}
                        </>
                    )}
                    {years.length > 0 && <> · history {years.join(', ')}</>}
                </p>

                <div className="restock-params">
                    <label className="restock-field">
                        <span className="tip" data-tip="Choose the holiday you are ordering stock for." tabIndex={0}>
                            Holiday
                        </span>
                        <select aria-label="Holiday" value={params.holiday} onChange={(e) => setParams({ ...params, holiday: e.target.value })}>
                            {HOLIDAYS.map((h) => (
                                <option key={h} value={h}>{h}</option>
                            ))}
                        </select>
                    </label>
                    <label className="restock-field">
                        <span className="tip" data-tip="The year you are ordering for. The forecast uses the complete years before it." tabIndex={0}>
                            Target year
                        </span>
                        <select aria-label="Target year" value={params.targetYr} onChange={(e) => setParams({ ...params, targetYr: Number(e.target.value) })}>
                            {TARGET_YEARS.map((y) => (
                                <option key={y} value={y}>{y}</option>
                            ))}
                        </select>
                    </label>
                    <label className="restock-field">
                        <span className="tip" data-tip="Plan one category on its own, or keep every category together." tabIndex={0}>
                            Target Category
                        </span>
                        <select aria-label="Target category" value={params.category} onChange={(e) => setParams({ ...params, category: e.target.value })}>
                            <option value="all">All categories</option>
                            {BIZ_GROUPS.map((g) => (
                                <option key={g} value={g}>{g}</option>
                            ))}
                        </select>
                    </label>
                    <label className="restock-field">
                        <span className="tip" data-tip="How many products to show in the summary table. Totals cover every SKU, and the CSV export contains every SKU even when the table shows fewer." tabIndex={0}>
                            Products
                        </span>
                        <select aria-label="Products to show" value={params.limit} onChange={(e) => setParams({ ...params, limit: Number(e.target.value) })}>
                            {LIMITS.map((l) => (
                                <option key={l} value={l}>{l}</option>
                            ))}
                        </select>
                    </label>
                    <div className="restock-apply">
                        <button
                            type="button"
                            className={dirty ? 'restock-inspect restock-inspect--pending' : 'restock-inspect'}
                            onClick={inspect}
                            disabled={state.loading}
                            title="Apply these settings and re-run the forecast"
                        >
                            {state.loading ? 'Inspecting…' : 'Inspect'}
                        </button>
                        {dirty && !state.loading && <span className="restock-dirty">settings changed</span>}
                    </div>
                </div>

                {Object.keys(overrides).length > 0 && (
                    <p className="restock-packs">
                        {Object.keys(overrides).length} pack size
                        {Object.keys(overrides).length === 1 ? '' : 's'} saved to the database, applied to every holiday.{' '}
                        <button type="button" className="restock-link" onClick={resetPacks}>
                            Reset to the supplier quotes
                        </button>
                    </p>
                )}
                {packError && (
                    <p className="restock-packs restock-packs--error" role="alert">
                        {packError}
                    </p>
                )}
            </div>

            {state.error && <div className="error-message">{state.error}</div>}
            {/* 已经有上一次结果时不要整块卸载：页面高度一旦塌下来，浏览器会把滚动位置夹回顶部 */}
            {state.loading && !meta && <div className="loading">loading...</div>}
            {state.loading && meta && (
                <p className="restock-refreshing" role="status">
                    Refreshing the forecast…
                </p>
            )}
            {meta && !meta.supported && (
                <p className="restock-warn">{meta.reason ?? 'This holiday cannot be forecast automatically.'}</p>
            )}

            {/* ══ KPI 行：图标 + 数值 + 标签（对应参考图的四个统计卡）══ */}
            {totals && (
                <div className="dash-kpis" aria-label="Replenishment headline figures">
                    <div className="dash-kpi">
                        <span className="dash-kpi-icon dash-kpi-icon--blue" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 8l-9-5-9 5 9 5 9-5z" />
                                <path d="M3 8v8l9 5 9-5V8" />
                            </svg>
                        </span>
                        <span className="dash-kpi-text">
                            <span className="dash-kpi-value">{num(totals.order_qty)}</span>
                            <span className="dash-kpi-label">Forecast demand</span>
                            <span className="dash-kpi-sub">
                                {num(totals.skus)} {totals.skus === 1 ? 'SKU' : 'SKUs'} ·{' '}
                                {num(totals.groups)} {totals.groups === 1 ? 'category' : 'categories'}
                            </span>
                        </span>
                    </div>
                    <div className="dash-kpi">
                        <span className="dash-kpi-icon dash-kpi-icon--green" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M3 17l6-6 4 4 8-8" />
                                <path d="M15 7h6v6" />
                            </svg>
                        </span>
                        <span className="dash-kpi-text">
                            <span className="dash-kpi-value">{money(totals.revenue)}</span>
                            <span className="dash-kpi-label">Forecast window sales</span>
                            <span className="dash-kpi-sub">at retail prices</span>
                        </span>
                    </div>
                    <div className="dash-kpi">
                        <span className="dash-kpi-icon dash-kpi-icon--amber" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 2v20" />
                                <path d="M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6" />
                            </svg>
                        </span>
                        <span className="dash-kpi-text">
                            <span className="dash-kpi-value">{money(totals.cost)}</span>
                            <span className="dash-kpi-label">Suggested order cost</span>
                            <span className="dash-kpi-sub">
                                {totals.gross_profit == null
                                    ? 'cost partly unverified'
                                    : `${money(totals.gross_profit)} gross profit · ${(meta.params?.growth ?? 0) > 0 ? '+' : ''}${Math.round((meta.params?.growth ?? 0) * 1000) / 10}% growth`}
                            </span>
                        </span>
                    </div>
                    <div className="dash-kpi">
                        <span className="dash-kpi-icon dash-kpi-icon--violet" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="3" width="7" height="7" rx="1" />
                                <rect x="14" y="3" width="7" height="7" rx="1" />
                                <rect x="3" y="14" width="7" height="7" rx="1" />
                                <rect x="14" y="14" width="7" height="7" rx="1" />
                            </svg>
                        </span>
                        <span className="dash-kpi-text">
                            <span className="dash-kpi-value">{totals.groups}</span>
                            <span className="dash-kpi-label">Category covered</span>
                            <span className="dash-kpi-sub">
                                window {windowInfo?.d_window_start ?? '—'} → {windowInfo?.d_window_end ?? '—'}
                            </span>
                        </span>
                    </div>
                </div>
            )}

            {/* ══ 图表卡：Forecast vs. Actual。
                目标年窗口还没结束时用最近一个完整周期做回测，否则这块永远不显示 ══ */}
            {showChart && (
                <div className="dash-card dash-chart">
                    <div className="dash-card-head">
                        <h3 className="dash-card-title">Forecast vs. Actual</h3>
                        <span className="dash-card-note">
                            {hasActuals
                                ? `target ${chartYear} · top SKUs by actual demand`
                                : `backtest · ${chartYear} window · the plan rerun on the history before it`}
                        </span>
                    </div>
                    <ForecastVsActualChart rows={chartRows} />
                </div>
            )}

            {/* ══ Replenishment Summary：默认卡片墙，可切表格。
                右侧"Order value by category"面板按店主要求暂时隐藏 ══ */}
            {totals && (
                <div className="dash-card">
                    <div className="dash-card-head">
                        <h3 className="dash-card-title">Replenishment Summary</h3>
                        <span className="dash-card-note">
                            showing {state.rows.length} of {totals.skus}
                        </span>
                        {view === 'cards' && (
                            <label className="dash-sort">
                                <span>Sort</span>
                                <select
                                    aria-label="Sort the cards"
                                    value={sort.key}
                                    onChange={(e) => {
                                        const key = e.target.value
                                        const text = key === 'code' || key === 'name' || key === 'biz_group'
                                        setSort({ key, dir: text ? 'asc' : 'desc' })
                                    }}
                                >
                                    <option value="cost">biggest spend</option>
                                    <option value="order_qty">most units</option>
                                    <option value="gross_profit">most profit</option>
                                    <option value="margin">best margin</option>
                                    <option value="name">name A–Z</option>
                                </select>
                            </label>
                        )}
                        <span className="restock-viewtoggle" role="group" aria-label="Detail view">
                            <button
                                type="button"
                                className={view === 'cards' ? 'restock-viewbtn is-active' : 'restock-viewbtn'}
                                aria-pressed={view === 'cards'}
                                onClick={() => setView('cards')}
                            >
                                Cards
                            </button>
                            <button
                                type="button"
                                className={view === 'table' ? 'restock-viewbtn is-active' : 'restock-viewbtn'}
                                aria-pressed={view === 'table'}
                                onClick={() => setView('table')}
                            >
                                Table
                            </button>
                        </span>
                        <button className="restock-button dash-csv" onClick={() => void download()} disabled={state.rows.length === 0 || exporting}>
                            {exporting ? 'Preparing…' : 'Export CSV'}
                        </button>
                    </div>

                    {state.rows.length === 0 ? (
                        <p className="restock-empty">
                            No SKU to restock
                            {applied.category !== 'all' ? ` in ${applied.category}` : ''} — every line in this window was
                            filtered out. The counts under the table show why (not holiday-sensitive, not sold last year,
                            below threshold). Try another category or target year.
                        </p>
                    ) : view === 'cards' ? (
                        <RestockCards
                            rows={state.rows}
                            historyYears={years.length}
                            groups={groups}
                            sortLabel={CARD_SORT_LABELS[sort.key] ?? sort.key}
                            onSwitchToTable={() => setView('table')}
                        />
                    ) : (
                        <div className="restock-table-wrap">
                            <table className="restock-table restock-table--sku">
                                {/* colgroup 必须和 CSS 的固定列宽、冻结列偏移一致，
                                    否则 sticky 前 3 列会错位、后面的列被挤出视口 */}
                                <colgroup>
                                    <col className="col-rank" />
                                    <col className="col-code" />
                                    <col className="col-name" />
                                    <col className="col-category" />
                                    <col className="col-order" />
                                    <col className="col-unit" />
                                    <col className="col-cost" />
                                    <col className="col-profit" />
                                    <col className="col-flags" />
                                    {backtest && <col className="col-actual" />}
                                </colgroup>
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        {renderSortTh('code', 'code', 'text')}
                                        {renderSortTh('name', 'product', 'text')}
                                        {renderSortTh('biz_group', 'category', 'text')}
                                        {renderSortTh('order_qty', 'suggested', 'num')}
                                        {renderSortTh('unit_price', 'unit cost', 'num')}
                                        {renderSortTh('cost', 'cost', 'num')}
                                        {renderSortTh('gross_profit', 'profit', 'num')}
                                        <th>flags</th>
                                        {backtest && renderSortTh('actual_qty', 'actual', 'num')}
                                    </tr>
                                </thead>
                                <tbody>
                                    {state.rows.map((r, i) => (
                                        <tr key={`${r.product_code}-${packRevision}`}>
                                            <td>{i + 1}</td>
                                            <td>{r.product_code}</td>
                                            <td><span className="sku-name">{r.name ?? '—'}</span></td>
                                            <td>
                                                <span
                                                    className={`cat-dot ${isChilled(r.biz_group) ? 'cat-dot--chill' : 'cat-dot--ambient'}`}
                                                    aria-hidden="true"
                                                />
                                                {r.biz_group}
                                            </td>
                                            <td className="num"><b>{num(r.order_qty)}</b></td>
                                            <td className="num">{r.unit_price == null ? '—' : `$${r.unit_price.toFixed(2)}`}</td>
                                            <td className="num">{money(r.cost)}</td>
                                            <td className="num">{money(r.gross_profit)}</td>
                                            <td>
                                                {r.confidence === 'low' && <span className="restock-badge restock-badge-low">low sample</span>}
                                                {r.method === 'last_year' && <span className="restock-badge">last year basis</span>}
                                                {r.outlier && <span className="restock-badge restock-badge-outlier">outlier</span>}
                                                {r.price_check === 'unverified' && (
                                                    <span className="restock-badge restock-badge-price" title="Unit cost still exceeds the retail price after dividing by pack size; cost is left out of the total">
                                                        price?
                                                    </span>
                                                )}
                                                {r.price_check === 'fixed' && (
                                                    <span className="restock-badge restock-badge-price" title="Unit cost was divided by the pack size because the stored price looked like a carton price">
                                                        price adj.
                                                    </span>
                                                )}
                                            </td>
                                            {backtest && (
                                                <td className="num">{num(r.actual_qty)}</td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    <p className="restock-legend">
                        <span className="cat-dot cat-dot--chill" aria-hidden="true" /> short shelf life, ordered at the
                        median year (P50) · <span className="cat-dot cat-dot--ambient" aria-hidden="true" /> shelf-stable,
                        ordered at P75. Recommended = category quantile × (1 + growth), rounded up to whole cartons.
                        Current stock is not deducted because the <code>stock</code> table is unreliable.
                        {' '}excluded: {num(meta?.excluded?.not_significant)} not holiday-sensitive ·{' '}
                        {num(meta?.excluded?.not_sold_last_year)} not sold last year ·{' '}
                        {num(meta?.excluded?.below_min_amount)} below threshold.
                    </p>
                </div>
            )}
        </section>
    )
}