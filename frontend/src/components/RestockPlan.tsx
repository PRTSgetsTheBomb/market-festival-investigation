import { useEffect, useRef, useState } from 'react'
import {
    api,
    BIZ_GROUPS,
    HOLIDAYS,
    imageUrl,
    type ForecastMeta,
    type ForecastRow,
} from '../api'
import { money, num } from '../format'
import ForecastVsActualChart from './ForecastVsActualChart'
import RestockCards from './RestockCards'
import ThumbPreview from './ThumbPreview'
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
    /** 预计卖出百分比 1–100 */
    sellThrough: number
    /** 基线算法：auto = 跟随服务端默认（环境变量灰度），p75 = 历史年分位，recent = 节前 56 天按星期几的运行率 */
    baseline: 'auto' | 'p75' | 'recent'
}

interface State {
    rows: ForecastRow[]
    meta: ForecastMeta | null
    loading: boolean
    error: string | null
    /** 这份结果属于哪组参数；换节日/年份/品类后 key 就对不上，meta 视为过期 */
    key: string | null
}

function toCsv(rows: ForecastRow[], meta: ForecastMeta): string {
    const years = meta.history_years ?? []
    const header = [
        'product_code', 'name', 'biz_group', 'category',
        ...years.map((y) => `qty_${y}`),
        'quantile', 'predicted_qty', 'order_qty',
        'unit_price', 'cost', 'retail_price', 'revenue', 'gross_profit', 'margin_pct',
        'sold_qty', 'leftover_qty', 'leftover_cost', 'sell_through_pct',
        'confidence', 'outlier', 'actual_qty', 'method',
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
            r.method === 'recent' ? '' : r.quantile, r.predicted_qty, r.order_qty,
            r.unit_price ?? '', r.cost ?? '', r.retail_price ?? '', r.revenue ?? '',
            r.gross_profit ?? '', r.margin == null ? '' : Math.round(r.margin * 1000) / 10,
            r.sold_qty, r.leftover_qty, r.leftover_cost ?? '', Math.round(r.sell_through * 100),
            r.confidence, r.outlier ? 'outlier' : '', r.actual_qty ?? '', r.method,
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
    sellThrough: 70,
    baseline: 'auto',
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
        const st = Number(p.sellThrough)
        const sellThrough = Number.isFinite(st) && st >= 1 && st <= 100 ? Math.round(st) : DEFAULT_PARAMS.sellThrough
        const baseline = p.baseline === 'auto' || p.baseline === 'p75' || p.baseline === 'recent' ? p.baseline : DEFAULT_PARAMS.baseline
        return {
            holiday,
            targetYr,
            limit,
            sellThrough,
            baseline,
            category: typeof category === 'string' ? category : DEFAULT_PARAMS.category,
        }
    } catch {
        return DEFAULT_PARAMS
    }
}

// 只在真正的页面加载后恢复一次滚动；切 tab 再用同一个位置会显得很怪
let scrollRestored = false

/** Table 的 Product 列：24px 缩略图 + 名称，悬浮由 ThumbPreview 放大；无图时只显示名称 */
function ProductCell({ row }: { row: ForecastRow }) {
    const thumb = imageUrl(row.image)
    return (
        <span className="sku-name-cell">
            {thumb && <ThumbPreview src={thumb} alt={row.name ?? ''} />}
            <span className="sku-name">{row.name ?? '—'}</span>
        </span>
    )
}

export default function RestockPlan() {
    // draft 是界面上正在编辑的值；applied 是真正发起请求的值，点 Inspect 才同步
    const [applied, setApplied] = useState<Params>(loadParams)
    const [draft, setDraft] = useState<Params>(applied)
    // auto = 不传 baseline，跟随服务端默认（环境变量灰度）；显式选了 p75/recent 才发送
    const baselineParam = applied.baseline === 'auto' ? undefined : applied.baseline
    const [nonce, setNonce] = useState(0)
    const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'cost', dir: 'desc' })
    const [state, setState] = useState<State>({ rows: [], meta: null, loading: true, error: null, key: null })
    // 回测目标年只由「节日 + 历史年份」决定，与 category 无关。缓存一份，
    // 切品类时不必等主 forecast 回来就能算出 btKey，让两次请求并行发出。
    const historyCache = useRef(new Map<string, number[]>())
    // 默认卡片墙（店长看图看金额），要看单价/毛利明细时切表格
    const [view, setView] = useState<'cards' | 'table'>('cards')
    // 导出全量 CSV 时要补一次请求，期间按钮显示 Preparing…
    const [exporting, setExporting] = useState(false)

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
        draft.baseline !== applied.baseline ||
        draft.limit !== applied.limit

    /** 点柱子后跳到对应商品卡片，并高亮两下提醒位置 */
    const [flashMsg, setFlashMsg] = useState<string | null>(null)
    const revealSku = (code: string) => {
        setView('cards')
        // 等一帧让卡片视图挂载完成，再找元素
        window.setTimeout(() => {
            const el = document.getElementById(`sku-card-${code}`)
            if (!el) {
                setFlashMsg(
                    `${code} is not in the current list — raise Products, or clear the category filter, then click again.`,
                )
                window.setTimeout(() => setFlashMsg(null), 6000)
                return
            }
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
            el.classList.add('is-flash')
            window.setTimeout(() => el.classList.remove('is-flash'), 1800)
        }, 60)
    }

    const inspect = () => {
        setApplied({ ...draft })
        setNonce((n) => n + 1)
    }

    useEffect(() => {
        let cancelled = false
        // 只认影响 history_years 的三个参数：改排序/条数/售出率时 meta 依然有效，
        // 不该把回测图也一起打回加载态
        const key = `${applied.holiday}|${applied.targetYr}|${applied.category}|${applied.baseline}`
        const historyKey = `${applied.holiday}|${applied.targetYr}`
        setState((prev) => ({ ...prev, loading: true, error: null }))
        api
            .forecast(
                applied.holiday,
                applied.targetYr,
                FIXED_GROWTH,
                FIXED_MIN_AMOUNT,
                applied.sellThrough,
                applied.limit,
                sort.key,
                sort.dir,
                applied.category === 'all' ? undefined : applied.category,
                undefined,
                baselineParam,
            )
            .then((res) => {
                if (cancelled) return
                const meta = res.meta as unknown as ForecastMeta
                const years = meta?.history_years ?? []
                if (years.length > 0) historyCache.current.set(historyKey, years)
                setState({ rows: res.data, meta, loading: false, error: null, key })
            })
            .catch((e: unknown) => {
                if (cancelled) return
                setState({ rows: [], meta: null, loading: false, error: e instanceof Error ? e.message : 'Unknown error', key: null })
            })
        return () => {
            cancelled = true
        }
    }, [applied, nonce, sort])

    const setParams = (next: Params) => setDraft(next)
    const params = draft

    const meta = state.meta
    /** 重新计算中：容器保留，里面的数字换成骨架，避免拿着旧数据当新结果看 */
    const refreshing = state.loading && meta != null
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
    // metaFresh：meta 是否属于当前参数。换节日/年份/品类后 meta 还是上一次的，
    // 若拿它的 history_years 去跑回测，就会用「旧年份 + 新节日」发出一次白跑的请求，
    // 结果回来又立刻被下一次覆盖。所以旧 meta 期间不推 btYear，等新 meta 到齐再发。
    const metaFresh = state.meta != null && state.key === `${applied.holiday}|${applied.targetYr}|${applied.category}|${applied.baseline}`
    // 回测目标年只由节日 + targetYr 的历史年份决定，与 category 无关。
    // 切品类时 meta 还是旧的（metaFresh=false），此时从缓存取年份就能立刻算出 btKey，
    // 让回测请求和主 forecast 并行出发；只有换节日/目标年缓存未命中时才等主请求。
    const cachedHistory = historyCache.current.get(`${applied.holiday}|${applied.targetYr}`) ?? []
    const historyYears = metaFresh ? state.meta?.history_years ?? [] : cachedHistory
    const btYear = historyYears.length > 0 ? Math.max(...historyYears) : null
    const btKey = btYear != null ? `${applied.holiday}|${applied.category}|${btYear}|${applied.baseline}` : null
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
                applied.sellThrough,
                500,
                'order_qty',
                'desc',
                applied.category === 'all' ? undefined : applied.category,
                undefined,
                baselineParam
            )
            .then((res) => {
                if (!cancelled) setBt({ key: btKey, yr: btYear, rows: res.data })
            })
            .catch(() => {
                // 回测只是附加信息，失败就不显示这一块；写一个同 key 的空结果，避免一直停在骨架
                if (!cancelled) setBt({ key: btKey, yr: btYear, rows: [] })
            })
        return () => {
            cancelled = true
        }
        // bt 有意不进依赖：只按 key 判断是否已取过，避免自触发循环
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [btKey, btYear, hasActuals, applied.holiday, applied.category, applied.baseline])

    const btReady = bt != null && bt.key === btKey
    // 换品类/节日时，旧的回测结果先留在屏幕上，等新的回来再替换，
    // 否则图表会整块消失，页面高度也会跳一下
    const chartRows = hasActuals ? state.rows : btReady ? bt.rows : (bt?.rows ?? [])
    const chartStale = !hasActuals && bt != null && !btReady
    // btKey 变了（换品类/节日）时 btReady 立刻为 false，这里退回上一次的 bt.yr，
    // 否则 chartYear 变 null → showChart 变 false → 图表整块卸载
    const chartYear = hasActuals ? applied.targetYr : btReady ? bt.yr : (bt?.yr ?? null)
    const showChart =
        chartYear != null && chartRows.some((r) => r.actual_qty != null && r.actual_qty > 0)
    // 冷启动（meta 还没回来）或回测请求在飞时也要先把卡片占住显示骨架，
    // 不能等数据齐了才整块出现；主请求在飞、回测结果属于旧参数时同样显示骨架。
    const initialLoading = state.loading && meta == null
    const awaitingBt = !hasActuals && btKey != null && !btReady
    const chartBusy = refreshing || chartStale || initialLoading || awaitingBt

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
                scope="col"
                aria-sort={active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}
            >
                <button type="button" className="workspace-sort-button" onClick={() => toggleSort(key, kind)} aria-label={`Sort by ${label}`}>
                    {label}<span className="sort-ind" aria-hidden="true">{active ? (sort.dir === 'desc' ? '▼' : '▲') : '↕'}</span>
                </button>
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
                        applied.sellThrough,
                        applied.limit,
                        sort.key,
                        sort.dir,
                        applied.category === 'all' ? undefined : applied.category,
                        true,
                        baselineParam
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
                <p className="workspace-kicker">Inventory planning</p>
                <h2 className="dash-title">Demand forecast &amp; replenishment</h2>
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
                    {meta?.params?.baseline && <> · baseline <b>{meta.params.baseline}</b></>}
                    {meta?.baseline?.method === 'recent' && (
                        <> ({meta.baseline.observed_days}d · {meta.baseline.recent_start} → {meta.baseline.recent_end}) </>
                    )}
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
                        <span className="tip" data-tip="How the base quantity is estimated. History quantile uses the P75/P50 of past holiday windows; recent uses the weekday run-rate of the 56 days before the order date." tabIndex={0}>
                            Baseline
                        </span>
                        <select aria-label="Baseline" value={params.baseline} onChange={(e) => setParams({ ...params, baseline: e.target.value as Params['baseline'] })}>
                            <option value="auto">Server default</option>
                            <option value="recent">Recent 56 days</option>
                            <option value="p75">History quantile</option>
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
                    <label className="restock-field">
                        <span
                            className="tip"
                            data-tip="Share of the ordered units expected to sell inside the window. Revenue counts only those units, but the cost of the whole order is charged, so the units that do not sell come straight off the profit."
                            tabIndex={0}
                        >
                            Sell-through %
                        </span>
                        <input
                            type="number"
                            min={1}
                            max={100}
                            step={1}
                            aria-label="Sell-through percentage"
                            value={params.sellThrough}
                            onChange={(e) =>
                                setParams({
                                    ...params,
                                    sellThrough: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1))),
                                })
                            }
                        />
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

            </div>

            {state.error && <div className="error-message">{state.error}</div>}
            {flashMsg && (
                <p className="restock-flash-msg" role="status">
                    {flashMsg}
                </p>
            )}
            {/* 已经有上一次结果时不要整块卸载：页面高度一旦塌下来，浏览器会把滚动位置夹回顶部 */}
            {state.loading && !meta && (
                <div className="dash-loading" role="status" aria-live="polite">
                    <div className="dash-loading-head">
                        <span className="dash-spinner" aria-hidden="true" />
                        <span>Inspecting...</span>
                    </div>
                    <div className="dash-skeleton-kpis" aria-hidden="true">
                        {[0, 1, 2, 3, 4].map((i) => (
                            <div key={i} className="dash-skeleton dash-skeleton--kpi" />
                        ))}
                    </div>
                </div>
            )}
            {state.loading && meta && (
                <p className="restock-refreshing" role="status">
                    <span className="dash-spinner" aria-hidden="true" /> Inspecting...
                </p>
            )}
            {meta && !meta.supported && (
                <p className="restock-warn">{meta.reason ?? 'This holiday cannot be forecast automatically.'}</p>
            )}
            {meta?.baseline?.fallback && (
                <p className='restock-warn'>Recent baseline fell back to the history quantile: {meta.baseline.fallback}</p>
            )}

            {/* ══ KPI 行：图标 + 数值 + 标签（对应参考图的四个统计卡）══ */}
            {totals && (
                <div className="dash-kpis" aria-label="Replenishment headline figures" data-loading={refreshing || undefined}>
                    <div className="dash-kpi">
                        <span className="dash-kpi-icon dash-kpi-icon--blue" aria-hidden="true">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 8l-9-5-9 5 9 5 9-5z" />
                                <path d="M3 8v8l9 5 9-5V8" />
                            </svg>
                        </span>
                        <span className="dash-kpi-text">
                            <span className="dash-kpi-value">{refreshing ? <span className="dash-skel-inline" /> : num(totals.order_qty)}</span>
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
                            <span className="dash-kpi-value">{refreshing ? <span className="dash-skel-inline" /> : money(totals.revenue)}</span>
                            <span className="dash-kpi-label">Expected sales</span>
                            <span className="dash-kpi-sub">
                                {Math.round((totals.sell_through ?? 0) * 100)}% sell-through · sold out:{' '}
                                {money(totals.revenue_if_sold_out)}
                            </span>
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
                            <span className="dash-kpi-value">{refreshing ? <span className="dash-skel-inline" /> : money(totals.cost)}</span>
                            <span className="dash-kpi-label">Suggested order cost</span>
                            <span className="dash-kpi-sub">
                                {totals.gross_profit == null
                                    ? 'cost partly unverified'
                                    : `${money(totals.gross_profit)} profit after the whole order`}
                                {' · '}
                                {money(totals.leftover_cost)} leftover at cost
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
                            <span className="dash-kpi-value">{refreshing ? <span className="dash-skel-inline" /> : totals.groups}</span>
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
            {(showChart || chartBusy) && (
                <div className="dash-card dash-chart">
                    <div className="dash-card-head">
                        <h3 className="dash-card-title">Forecast vs. Actual</h3>
                        <span className="dash-card-note">
                            {hasActuals
                                ? `target ${chartYear} · top SKUs by actual demand`
                                : chartYear != null
                                    ? `backtest · ${chartYear} window · the plan rerun on the history before it`
                                    : 'backtest · loading…'}
                            {chartBusy && chartYear != null && ' · updating…'}
                        </span>
                    </div>
                    {chartBusy ? (
                        <div className="chart-skeleton" aria-hidden="true" />
                    ) : (
                        <ForecastVsActualChart rows={chartRows} onSelect={revealSku} />
                    )}
                </div>
            )}

            {/* 冷启动的汇总卡骨架放在图表卡之后，和加载完成后的顺序一致（KPI → 图表 → 汇总） */}
            {state.loading && !meta && (
                <div className="dash-skeleton-grid" aria-hidden="true">
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                        <div key={i} className="dash-skeleton dash-skeleton--card" />
                    ))}
                </div>
            )}

            {/* ══ Replenishment Summary：默认卡片墙，可切表格。
                右侧"Order value by category"面板按店主要求暂时隐藏 ══ */}
            {totals && (
                <div className="dash-card">
                    <div className="dash-card-head">
                        <h3 className="dash-card-title">Replenishment Summary</h3>
                        <span className="dash-card-note">
                            {refreshing ? 'recalculating…' : `showing ${state.rows.length} of ${totals.skus}`}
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

                    {refreshing ? (
                        <div className="dash-skeleton-grid" aria-hidden="true">
                            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                                <div key={i} className="dash-skeleton dash-skeleton--card" />
                            ))}
                        </div>
                    ) : state.rows.length === 0 ? (
                        <div className="restock-empty restock-empty--panel">
                            <h4 className="restock-empty-title">
                                No SKU needs restocking
                                {applied.category !== 'all' ? ` in ${applied.category}` : ''}
                            </h4>
                            <p className="restock-empty-body">
                                Every line in this window was filtered out before an order quantity was calculated.
                            </p>
                            <ul className="restock-empty-list">
                                <li>
                                    <b>{num(meta?.excluded?.not_significant)}</b> not holiday-sensitive — the average
                                    uplift is below 1.2× against a normal day
                                </li>
                                <li>
                                    <b>{num(meta?.excluded?.not_sold_last_year)}</b> had no sales in the last complete
                                    window, so they are treated as discontinued
                                </li>
                                <li>
                                    <b>{num(meta?.excluded?.no_purchase_price)}</b> have no purchase price on file, so
                                    their order value cannot be checked
                                </li>
                                <li>
                                    <b>{num(meta?.excluded?.below_min_amount)}</b> fell under the minimum line value
                                </li>
                            </ul>
                            <p className="restock-empty-hint">
                                Try another target year, remove the category filter, or pick a holiday with a wider
                                window.
                            </p>
                        </div>
                    ) : view === 'cards' ? (
                        <RestockCards
                            rows={state.rows}
                            historyYears={years.length}
                            groups={groups}
                            sortLabel={CARD_SORT_LABELS[sort.key] ?? sort.key}
                            onSwitchToTable={() => setView('table')}
                        />
                    ) : (
                        <div className="restock-table-wrap" role="region" aria-label="Scrollable SKU details" tabIndex={0}>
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
                                        {renderSortTh('cost', 'total cost', 'num')}
                                        {renderSortTh('gross_profit', 'profit', 'num')}
                                        <th className="num">leftover</th>
                                        <th>flags</th>
                                        {backtest && renderSortTh('actual_qty', 'actual', 'num')}
                                    </tr>
                                </thead>
                                <tbody>
                                    {state.rows.map((r, i) => (
                                        <tr key={r.product_code}>
                                            <td>{i + 1}</td>
                                            <td>{r.product_code}</td>
                                            <td><ProductCell row={r} /></td>
                                            <td>
                                                <span
                                                    className={`cat-dot ${isChilled(r.biz_group) ? 'cat-dot--chill' : 'cat-dot--ambient'}`}
                                                    aria-hidden="true"
                                                />
                                                {r.biz_group}
                                            </td>
                                            <td className="num"><b>{num(r.order_qty)}</b></td>
                                            <td className="num">{r.unit_price == null ? '—' : `$${r.unit_price.toFixed(2)}`}</td>
                                            <td className="num cell-cost">{money(r.cost)}</td>
                                            <td className="num">{money(r.gross_profit)}</td>
                                            <td className="num cell-leftover">
                                                {num(r.leftover_qty)} · {money(r.leftover_cost)}
                                            </td>
                                            <td>
                                                {r.confidence === 'low' && <span className="restock-badge restock-badge-low">low sample</span>}
                                                {r.method === 'last_year' && <span className="restock-badge">last year basis</span>}
                                                {r.method === 'recent' && <span className="restock-badge">recent 56d</span>}
                                                {r.outlier && <span className="restock-badge restock-badge-outlier">outlier</span>}
                                                {r.volatile && (
                                                    <span className="restock-badge restock-badge-volatile" title="Past windows swing by 2x or more; check before ordering.">
                                                        volatile
                                                    </span>
                                                )}
                                                {r.price_check === 'unverified' && (
                                                    <span className="restock-badge restock-badge-price" title="Purchase price is above the retail price, so the cost is left out of the total">
                                                        price?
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
                        ordered at P75 — but only when three or more years of history exist. With two years the base is
                        last year's window, shown as <em>last year basis</em>.
                        {' '}Recommended = base × (1 + growth), ordered in <strong>units</strong>, never rounded up to
                        cartons. Revenue counts only the units expected to sell (the sell-through input), while the cost of the
                        whole order is charged — the units that do not sell come off the profit and are also listed as leftover. Current stock is not deducted because the <code>stock</code> table is unreliable
                        (85k negative rows).
                        {' '}excluded: {num(meta?.excluded?.not_significant)} not holiday-sensitive ·{' '}
                        {num(meta?.excluded?.not_sold_last_year)} not sold last year ·{' '}
                        {num(meta?.excluded?.no_purchase_price)} without a purchase price ·{' '}
                        {num(meta?.excluded?.below_min_amount)} below threshold.
                        {' '}With the recent baseline the base is the weekday run-rate of the 56 days before the order date
                    </p>
                </div>
            )}
        </section>
    )
}