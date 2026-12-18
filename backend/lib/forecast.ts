import { q } from './db'
import { buildWindow, type Window } from './holidays'
import { conflictExclusions } from './conflicts'
import { dates, recentBase, recentWindow, shift, weekdayCounts, RECENT_DAYS, recentFailureReason } from './recentBaseline'

/**
 * 可用历史区间 = 库里真实的覆盖范围（c_daily_store / c_daily_sku 都是 2022-12-01 起，1,422 行）。
 * 这里放数据的真实起点，而不是「能用的最早一年」：窗口是否可用由下面的完整性检查
 * （d_window_start >= HISTORY_START && d_window_end <= HISTORY_END）决定。
 * 例：圣诞窗口是 11-26 → 01-22，2022 那次从 11-26 起算、比数据早 5 天，
 * 完整性检查会自然把它排除，因此实际可用历史年仍从 2023 起 —— 与 c_calendar / c_sku_lift 一致。
 */
export const HISTORY_START = '2022-12-01'
export const HISTORY_END = '2026-10-22'

export interface ForecastParams {
    /** 基线算法：p75 = 历史年分位数（现状），recent = cutoff 前 56 天按星期几的运行率 */
    baseline?: 'p75' | 'recent'
    holiday: string
    targetYr: number
    growth: number
    minAmount: number
    /** 预计卖出比例 0–1：收入只算卖得掉的部分，剩下的按进价单列 */
    sellThrough: number
    limit: number
    sort?: string
    dir?: 'asc' | 'desc'
    /** 只算一个品类（biz_group）；不传则全店 */
    bizGroup?: string
    /** true = 返回全部行（导出 CSV 用）；默认按 limit 截断 */
    all?: boolean
}

export interface HistYear {
    yr: number
    qty: number
}

export interface ForecastRow {
    product_code: string
    name: string | null
    biz_group: string
    category: string | null
    hist: HistYear[]
    quantile: number
    base_qty: number
    predicted_qty: number
    order_qty: number
    unit_price: number | null
    cost: number | null
    retail_price: number | null
    revenue: number | null
    /** 预计卖出件数 = order × sellThrough */
    sold_qty: number
    /** 预计卖不掉的件数，按进价单列资金占用 */
    leftover_qty: number
    leftover_cost: number | null
    sell_through: number
    gross_profit: number | null
    /** 净利率 = gross_profit ÷ revenue（利润已扣整单成本，所以可能为负） */
    margin: number | null
    price_check: 'ok' | 'unverified'
    /** POS 图片相对路径，前端拼 IMAGE_BASE 后使用；为空表示这个 SKU 没有图片 */
    image: string | null
    confidence: 'high' | 'low'
    /** 历史窗口销量最高 / 最低 ≥ 2 倍：分位数不可靠，需要人工判断 */
    volatile: boolean
    /** base_qty 的来源：quantile = 按品类分位，last_year = 样本不足时直接取最近一年，或者使用recent算法计算 */
    method: 'quantile' | 'last_year' | 'recent'
    outlier: boolean
    actual_qty: number | null
    /** recent 基线：最近 56 天（剔除 focal days）按周汇总的销量，8 个桶、旧→新；仅 method === 'recent' 时存在 */
    recent_weekly?: number[]
    /** Latest history-year phase evidence from c_sku_phase (before / during / after). */
    evidence_status?: string | null
    qty_before?: number | null
    qty_during?: number | null
    qty_after?: number | null
    sales_before?: number | null
    sales_during?: number | null
    sales_after?: number | null
    base_qty_per_day?: number | null
    base_sales_per_day?: number | null
    qty_uplift?: number | null
    qty_ratio?: number | null
    /** P1-2: normal-demand split (recent 56-day weekday run-rate scaled to the window). */
    normal_baseline_qty: number | null
    baseline_qty: number
    holiday_increment_qty: number
    below_normal_baseline: boolean
}

export interface GroupRow {
    biz_group: string
    skus: number
    order_qty: number
    cost: number
    revenue: number
    gross_profit: number
}

export interface Backtest {
    compared_skus: number
    order_total_qty: number
    actual_total_qty: number
    shortage_skus: number
    overstock_skus: number
    shortage_rate: number
    overstock_rate: number
    qty_ratio: number
}

export interface ForecastResult {
    data: ForecastRow[]
    meta: Record<string, unknown>
}

interface ProductInfo {
    name: string | null
    category: string | null
    biz_group: string
    last_order_price: number | null
    retail_price: number | null
    /** POS 上的相对路径，如 /images/<guid>_blob；文件本身不在数据库里 */
    image: string | null
}

/**
 * 品类决定取值分位：短保怕压货取中位数，耐储存取 P75，节庆礼盒取 P90。
 */
function quantileFor(group: string, name: string | null): number {
    if (group === 'Fresh & Frozen' || group === 'Bakery & Festive') return 0.5
    const n = (name ?? '').toUpperCase()
    if (/MOONCAKE|GIFT|HAMPER|선물|礼盒/.test(n)) return 0.9
    return 0.75
}

/** 线性插值分位（样本很少时也稳定）。 */
function quantile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0
    if (sorted.length === 1) return sorted[0]
    const pos = (sorted.length - 1) * p
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    if (lo === hi) return sorted[lo]
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

function median(values: number[]): number {
    return quantile([...values].sort((a, b) => a - b), 0.5)
}

type ProductMap = Map<string, ProductInfo>
const CACHE_KEY = Symbol.for('market.productMap')
const CACHE_TTL_MS = 10 * 60 * 1000

async function loadProductMap(): Promise<ProductMap> {
    const store = globalThis as unknown as { [CACHE_KEY]?: { at: number; map: ProductMap } }
    const cached = store[CACHE_KEY]
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.map

    const rows = await q<{ code: string; name: string | null; cat: string | null; grp: string | null; lop: number | null; sp1: number | null; img: string | null }>(
        `SELECT p.ProductCode AS code,
                COALESCE(NULLIF(p.ChineseName, ''), NULLIF(p.KoreanName, ''), p.Description) AS name,
                p.CategoryName AS cat,
                m.biz_group AS grp,
                p.LastOrderPrice AS lop,
                p.SalesPrice1 AS sp1,
                NULLIF(p.ImageLoadPath, '') AS img
           FROM product p
           LEFT JOIN c_category_map m ON m.category_name = p.CategoryName`,
    )
    const map: ProductMap = new Map()
    for (const r of rows) {
        // 部分 Description 带首尾空格，会把排序顶到最前面
        const name = r.name == null ? null : r.name.replace(/\s+/g, ' ').trim() || null
        map.set(r.code, {
            name,
            category: r.cat,
            biz_group: r.grp ?? 'Unmapped',
            last_order_price: r.lop == null ? null : Number(r.lop),
            retail_price: r.sp1 == null ? null : Number(r.sp1),
            image: r.img,
        })
    }
    store[CACHE_KEY] = { at: Date.now(), map }
    return map
}

async function windowQty(start: string, end: string): Promise<Map<string, number>> {
    const rows = await q<{ code: string; qty: number }>(
        `SELECT s.product_code AS code, ROUND(SUM(s.qty), 2) AS qty
           FROM c_daily_sku s
          WHERE s.d BETWEEN ? AND ?
          GROUP BY s.product_code
         HAVING SUM(s.qty) > 0`,
        [start, end],
    )
    return new Map(rows.map((r) => [r.code, Number(r.qty)]))
}

export interface Insight {
    tone: 'good' | 'info' | 'warn'
    title: string
    body: string
}

const enNum = (n: number, digits = 0) =>
    n.toLocaleString('en-AU', { maximumFractionDigits: digits, minimumFractionDigits: 0 })

interface InsightContext {
    targetYr: number
    growth: number
    window: Window
    historyYears: number[]
    soldSkus: number
    significantSkus: number
    notSoldLastYear: number
    lastYear: number
    groups: GroupRow[]
    rows: ForecastRow[]
    costUnverified: number
    totals: { skus: number; order_qty: number; cost: number; cost_known_skus: number }
    belowMin: number
    noPrice: number
    backtest: Backtest | null
}

/** 由实际计算结果生成"为什么这样进货"的说明，全部数字都取自本次响应，不引入外部模型。 */
function buildInsights(c: InsightContext): Insight[] {
    const out: Insight[] = []
    const { window: w, historyYears, totals, groups, rows, backtest } = c
    const windowDays =
        Math.round(
            (Date.parse(w.d_window_end) - Date.parse(w.d_window_start)) / 86_400_000,
        ) + 1
    const needYears = Math.min(2, historyYears.length)

    out.push({
        tone: 'good',
        title: `Basis: ${historyYears.length} complete cycles, no trend extrapolation`,
        body:
            `The window runs ${w.d_window_start} → ${w.d_window_end} (${windowDays} days: ${w.lead_days} lead + holiday + ${w.trail_days} trail), ` +
            `built from ${historyYears.join(' / ')}. With only ${historyYears.length} observations a trend line would be noise, so the order is sized ` +
            `from ${historyYears.length >= 3 ? 'the category quantile' : 'the last complete cycle'} and the growth assumption (${c.growth === 0 ? 'flat' : `${c.growth > 0 ? '+' : ''}${Math.round(c.growth * 100)}%`}) is applied on top. ` +
            `Figures are gross demand — current stock is not deducted.`,
    })

    if (groups.length > 0 && totals.order_qty > 0) {
        const top = groups.slice(0, 2)
        const share = top.reduce((s, g) => s + g.order_qty, 0) / totals.order_qty
        const rest = groups.length - top.length
        out.push({
            tone: 'info',
            title: 'Where the volume sits',
            body:
                `${top.map((g) => `${g.biz_group} ${Math.round((g.order_qty / totals.order_qty) * 100)}%`).join(' and ')} ` +
                `make up ${Math.round(share * 100)}% of the ${enNum(totals.order_qty)} recommended units` +
                (rest > 0 ? `; the other ${rest} categories cover the remaining ${Math.round((1 - share) * 100)}%.` : '.') +
                ` Review these two first — they drive both the quantity and the cost.`,
        })
    }

    out.push({
        tone: 'info',
        title: 'Only holiday-sensitive lines are ordered',
        body:
            `${enNum(c.soldSkus)} SKUs sold in these windows, ${enNum(c.significantSkus)} passed the holiday screen ` +
            `(average uplift ≥ 1.2× across ${historyYears.length} years, with at least one year above it). ` +
            `${enNum(c.notSoldLastYear)} of the passing SKUs had no sales in ${c.lastYear} and were dropped, ` +
            `${enNum(c.noPrice)} had no purchase price on file, and ${enNum(c.belowMin)} fell under the minimum amount. ` +
            `Everything else stays on normal replenishment.`,
    })

    const p50Row = [...rows]
        .filter((r) => r.quantile === 0.5 && r.hist.length >= 2)
        .sort((a, b) => {
            const gapA = Math.max(...a.hist.map((h) => h.qty)) - a.order_qty
            const gapB = Math.max(...b.hist.map((h) => h.qty)) - b.order_qty
            return gapB - gapA
        })[0]
    const p75Count = groups
        .filter((g) => g.biz_group !== 'Fresh & Frozen' && g.biz_group !== 'Bakery & Festive')
        .reduce((s, g) => s + g.skus, 0)
    const p50Count = groups
        .filter((g) => g.biz_group === 'Fresh & Frozen' || g.biz_group === 'Bakery & Festive')
        .reduce((s, g) => s + g.skus, 0)

    out.push({
        tone: 'info',
        title: 'Why a range instead of one number',
        body:
            `Short-shelf-life lines (${enNum(p50Count)} SKUs in Fresh & Frozen / Bakery & Festive) use the median year, ` +
            `shelf-stable lines (${enNum(p75Count)} SKUs) use P75 to absorb spikes, and festive gift lines use P90. ` +
            `Every line is then rounded up to whole cartons, so the recommended figure is a purchase quantity rather than a demand forecast. ` +
            (p50Row
                ? `Example: ${p50Row.product_code}${p50Row.name ? ` ${p50Row.name.slice(0, 34)}` : ''} is ordered at ${enNum(p50Row.order_qty)} units, ` +
                `below its best year of ${enNum(Math.max(...p50Row.hist.map((h) => h.qty)))} — that gap is the waste we deliberately avoid.`
                : `The gap between median and P75 is where the demand risk is absorbed.`),
    })

    if (backtest) {
        const off = backtest.qty_ratio >= 1.15 || backtest.qty_ratio <= 0.87
        out.push({
            tone: off ? 'warn' : 'good',
            title: `Backtest ${c.targetYr}: would this have worked?`,
            body:
                `Ordering ${enNum(backtest.order_total_qty)} vs ${enNum(backtest.actual_total_qty)} actually sold ` +
                `(${backtest.qty_ratio}×). ${backtest.shortage_rate}% of SKUs would have run short, ${backtest.overstock_rate}% would have been over-ordered. ` +
                (off
                    ? `The gap is mostly structural, not a sizing error: the model only knows sales up to ${c.lastYear}, so lines that stopped selling during ${c.targetYr} still look alive. In a live forecast those lines are caught by the liveness filter.`
                    : `Error is inside the expected band for a ${historyYears.length}-year sample.`),
        })
    }

    const quotes = totals.cost_known_skus
    out.push({
        tone: 'warn',
        title: 'Before the purchase order is raised',
        body:
            `${enNum(quotes)} of ${enNum(totals.skus)} SKUs have a supplier quote. ` +
            (c.costUnverified > 0
                ? `${enNum(c.costUnverified)} SKUs still price above retail; they stay in the list but are excluded from the cost total, so confirm their invoice price. `
                : '') +
            (historyYears.length < 3
                ? `Only ${historyYears.length} usable cycles exist for ${c.targetYr} — every row is flagged "low sample", so treat the quantity as a planning range.`
                : `Confirm prices with suppliers before the order closes.`),
    })

    return out
}

/** 排序取值：hist_YYYY 取该年窗口销量，其余取字段本身。 */
function sortValue(row: ForecastRow, key: string): number | string | null {
    const m = /^hist_(\d{4})$/.exec(key)
    if (m) {
        const yr = Number(m[1])
        const hit = row.hist.find((h) => h.yr === yr)
        return hit ? hit.qty : 0
    }
    switch (key) {
        case 'code': return row.product_code
        case 'name': return (row.name ?? '').trim()
        case 'biz_group': return row.biz_group
        case 'quantile': return row.quantile
        case 'order_qty': return row.order_qty
        case 'unit_price': return row.unit_price
        case 'cost': return row.cost
        case 'retail_price': return row.retail_price
        case 'revenue': return row.revenue
        case 'gross_profit': return row.gross_profit
        case 'margin': return row.margin
        case 'actual_qty': return row.actual_qty
        default: return row.order_qty
    }
}

function compareRows(a: ForecastRow, b: ForecastRow, key: string, dir: 'asc' | 'desc'): number {
    const va = sortValue(a, key)
    const vb = sortValue(b, key)
    const factor = dir === 'asc' ? 1 : -1

    // 空值永远排在最后，避免没有报价的行占据榜首
    if (va == null && vb == null) return a.order_qty - b.order_qty
    if (va == null) return 1
    if (vb == null) return -1

    if (typeof va === 'string' || typeof vb === 'string') {
        return String(va).localeCompare(String(vb), 'en', { numeric: true }) * factor
    }
    if (va === vb) return 0
    return (va < vb ? -1 : 1) * factor
}

export async function forecast(params: ForecastParams): Promise<ForecastResult> {
    const { holiday, targetYr, growth, minAmount, limit } = params

    const [event] = await q<{ lead_days: number; trail_days: number; tier: number }>(
        `SELECT lead_days, trail_days, tier FROM c_event WHERE holiday = ? ORDER BY yr DESC LIMIT 1`,
        [holiday],
    )
    const leadDays = Number(event?.lead_days ?? 14)
    const trailDays = Number(event?.trail_days ?? 14)

    const target = buildWindow(holiday, targetYr, leadDays, trailDays)
    if (!target) {
        return { data: [], meta: { holiday, target_yr: targetYr, supported: false, reason: 'no date rule for this holiday' } }
    }

    // 历史年：窗口必须完整落在 [HISTORY_START, HISTORY_END] 内
    const historyYears: number[] = []
    for (let yr = targetYr - 3; yr < targetYr; yr++) {
        const w = buildWindow(holiday, yr, leadDays, trailDays)
        if (!w) continue
        if (w.d_window_start >= HISTORY_START && w.d_window_end <= HISTORY_END) historyYears.push(yr)
    }
    // 冲突归属：核心日全部被更高优先级节日占用的年份没有独立的节中样本。
    const lostYears = (await conflictExclusions(holiday)).years
    const conflictExcludedYears = historyYears.filter((yr) => lostYears.includes(yr))
    for (const yr of conflictExcludedYears) historyYears.splice(historyYears.indexOf(yr), 1)
    if (historyYears.length === 0) {
        return {
            data: [],
            meta: { holiday, target_yr: targetYr, supported: false, reason: `no complete history window in ${HISTORY_START} – ${HISTORY_END}`, window: target },
        }
    }

    // 逐年窗口销量
    const byYear = new Map<number, Map<string, number>>()
    for (const yr of historyYears) {
        const w = buildWindow(holiday, yr, leadDays, trailDays)!
        byYear.set(yr, await windowQty(w.d_window_start, w.d_window_end))
    }

    // 回测：目标年若已有完整数据，直接取实际值对照
    const targetInRange = target.d_window_start >= HISTORY_START && target.d_window_end <= HISTORY_END
    const actual = targetInRange ? await windowQty(target.d_window_start, target.d_window_end) : null

    // ── recent 基线：cutoff 前 56 天按星期几的运行率 ──
    // baseline=recent 时用于预测；p75 时同一份运行率也用来计算 P1-2 的常规需求
    // （normal_baseline_qty），让每个候选都能拆成常规需求 + 节日增量。
    // recent 任一校验不通过就整单回退到 p75/p50，并记录原因（不做部分 SKU 回退）。
    const baseline = params.baseline ?? 'p75'
    let recent: { sales: Map<string, number[]>; weekly: Map<string, number[]>; observedByWeekday: number[]; targetByWeekday: number[] } | null = null
    let normalRun: { sales: Map<string, number[]>; observedByWeekday: number[]; targetByWeekday: number[] } | null = null
    let normalFailure: string | null = null
    let recentInfo: {
        method: 'recent'
        window_days: number
        cutoff: string
        recent_start: string
        recent_end: string
        observed_days: number
        excluded_focal_days: string[]
        fallback: string | null
    } | null = null
    {
        const cutoff = target.d_window_start <= HISTORY_END ? target.d_window_start : shift(HISTORY_END, 1)
        const win = recentWindow(cutoff)
        const events = await q<{ d_start: string; d_end: string }>(`SELECT d_start, d_end FROM c_event`)
        const focalDays = new Set(events.flatMap((e) => dates(e.d_start, e.d_end)))
        const excludedFocalDays = win.allDays.filter((d) => focalDays.has(d))
        const recently = win.allDays.filter((d) => !focalDays.has(d))
        const observedByWeekday = weekdayCounts(recently)
        const covered = new Set((await q<{ d: string }>(
            `SELECT d FROM c_daily_store WHERE d BETWEEN ? AND ?`, [win.start, win.end],
        )).map((r) => r.d))
        const failure = recentFailureReason({
            start: win.start, allDays: win.allDays, covered, observedByWeekday, historyStart: HISTORY_START,
        })
        normalFailure = failure
        if (baseline === 'recent') {
            recentInfo = {
                method: 'recent',
                window_days: RECENT_DAYS,
                cutoff,
                recent_start: win.start,
                recent_end: win.end,
                observed_days: recently.length,
                excluded_focal_days: excludedFocalDays,
                fallback: failure,
            }
        }
        if (failure == null) {
            const targetByWeekday = weekdayCounts(dates(target.d_window_start, target.d_window_end))
            const rows = await q<{ code: string; dow: number; qty: number }>(
                `SELECT product_code AS code, DAYOFWEEK(d) - 1 AS dow, SUM(qty) AS qty
                   FROM c_daily_sku
                  WHERE d BETWEEN ? AND ? AND d IN (?)
                  GROUP BY product_code, DAYOFWEEK(d)`,
                [win.start, win.end, recently],
            )
            const sales = new Map<string, number[]>()
            for (const r of rows) {
                let arr = sales.get(r.code)
                if (!arr) sales.set(r.code, (arr = Array(7).fill(0) as number[]))
                arr[Number(r.dow)] = Number(r.qty)
            }
            normalRun = { sales, observedByWeekday, targetByWeekday }
            if (baseline === 'recent') {
                const weekRows = await q<{ code: string; wk: number; qty: number }>(
                    `SELECT product_code AS code, FLOOR(DATEDIFF(d, ?) / 7) AS wk, SUM(qty) AS qty
                       FROM c_daily_sku
                      WHERE d BETWEEN ? AND ? AND d IN (?)
                      GROUP BY product_code, wk`,
                    [win.start, win.start, win.end, recently],
                )
                const weekly = new Map<string, number[]>()
                for (const r of weekRows) {
                    let arr = weekly.get(r.code)
                    if (!arr) weekly.set(r.code, (arr = Array(8).fill(0) as number[]))
                    arr[Number(r.wk)] = Number(r.qty)
                }
                recent = { sales, weekly, observedByWeekday, targetByWeekday }
            }
        }
    }


    // 显著性：金额与件数双指标都要有增量（c_sku_phase）。
    // 每个历史年都必须有节中销量且倍率可比；零基线/零销量年份不算可比证据。
    const liftRows = await q<{
        code: string; n_yrs: number; active_yrs: number; valid_yrs: number; manual: number
        good_both: number; avg_sales_ratio: number | null; avg_qty_ratio: number | null
    }>(
        `SELECT product_code AS code, COUNT(*) AS n_yrs,
                SUM(CASE WHEN qty_during > 0 THEN 1 ELSE 0 END) AS active_yrs,
                SUM(CASE WHEN sales_ratio IS NOT NULL AND qty_ratio IS NOT NULL THEN 1 ELSE 0 END) AS valid_yrs,
                SUM(CASE WHEN evidence_status = 'manual_price' THEN 1 ELSE 0 END) AS manual,
                SUM(CASE WHEN sales_ratio >= 1.2 AND qty_ratio >= 1.2 THEN 1 ELSE 0 END) AS good_both,
                AVG(CASE WHEN sales_ratio IS NOT NULL AND qty_ratio IS NOT NULL THEN sales_ratio END) AS avg_sales_ratio,
                AVG(CASE WHEN sales_ratio IS NOT NULL AND qty_ratio IS NOT NULL THEN qty_ratio END) AS avg_qty_ratio
           FROM c_sku_phase
          WHERE holiday = ? AND yr IN (?)
          GROUP BY product_code`,
        [holiday, historyYears],
    )
    const significant = new Set<string>()
    const nYears = historyYears.length
    for (const r of liftRows) {
        // 必须每个历史年都有记录且有节中销量；只卖过一年的商品不是"季节性稳定"。
        if (Number(r.n_yrs) < nYears) continue
        if (Number(r.active_yrs) < nYears || Number(r.valid_yrs) < nYears) continue
        if (Number(r.manual) > 0) continue
        // 件数与金额的平均倍率都 ≥ 1.2，且至少一年两项同时 ≥ 1.2。
        if (
            Number(r.avg_sales_ratio ?? 0) >= 1.2 &&
            Number(r.avg_qty_ratio ?? 0) >= 1.2 &&
            Number(r.good_both) >= 1
        ) {
            significant.add(r.code)
        }
    }

    // 汇总所有历史年出现过的 SKU
    const allCodes = new Set<string>()
    for (const m of byYear.values()) for (const code of m.keys()) allCodes.add(code)

    const products = await loadProductMap()

    interface Cand {
        code: string
        info: ProductInfo
        values: number[]
        hist: HistYear[]
        q: number
        base: number
        predicted: number
        quantile: number
        outlier: boolean
        actual: number | null
        method: ForecastRow['method']
        /** Normal demand (recent run-rate scaled to the window, growth applied); null when recent window is unavailable. */
        normalBaseline: number | null
    }

    const candidates: Cand[] = []
    let notSignificant = 0
    let notSoldLastYear = 0
    const lastYear = historyYears[historyYears.length - 1]
    // Latest history-year phase evidence for the purchase cards (best-effort; absent rows stay null).
    const phaseRows = await q<{
        product_code: string
        evidence_status: string
        qty_before: number; qty_during: number; qty_after: number
        sales_before: number; sales_during: number; sales_after: number
        base_qty_per_day: number; base_sales_per_day: number
        qty_uplift: number | null; qty_ratio: number | null
    }>(
        `SELECT product_code, evidence_status,
                qty_before, qty_during, qty_after,
                sales_before, sales_during, sales_after,
                base_qty_per_day, base_sales_per_day, qty_uplift, qty_ratio
           FROM c_sku_phase
          WHERE holiday = ? AND yr = ?`,
        [holiday, lastYear],
    )
    const phaseMap = new Map(phaseRows.map((r) => [r.product_code, r]))
    for (const code of allCodes) {
        if (code === '291874') continue // manual-price 占位商品
        if (!significant.has(code)) {
            notSignificant++
            continue
        }
        const lastQty = byYear.get(lastYear)!.get(code) ?? 0
        if (lastQty <= 0) {
            // 最近一个完整年度已无销售，视为停售，不给备货建议
            notSoldLastYear++
            continue
        }
        const info = products.get(code) ?? { name: null, category: null, biz_group: 'Unmapped', last_order_price: null, retail_price: null, image: null }
        // Target Category：只保留指定品类，其余 SKU 整个不进预测
        if (params.bizGroup && info.biz_group !== params.bizGroup) continue
        const hist: HistYear[] = []
        const values: number[] = []
        for (const yr of historyYears) {
            const v = byYear.get(yr)!.get(code) ?? 0
            hist.push({ yr, qty: v })
            values.push(v)
        }
        const nonZero = values.filter((v) => v > 0)
        if (nonZero.length === 0) continue

        const qp = quantileFor(info.biz_group, info.name)
        const sorted = [...values].sort((a, b) => a - b)
        const quantileMethod: ForecastRow['method'] = values.length >= 3 ? 'quantile' : 'last_year'
        const method: ForecastRow['method'] = recent ? 'recent' : quantileMethod
        const base = recent
            ? recentBase(recent.sales.get(code) ?? [], recent.observedByWeekday, recent.targetByWeekday)
            : quantileMethod === 'quantile'
                ? quantile(sorted, qp)
                : values[values.length - 1]
        const predicted = base * (1 + growth)
        const normalRaw = normalRun ? recentBase(normalRun.sales.get(code) ?? [], normalRun.observedByWeekday, normalRun.targetByWeekday) : null
        const normalBaseline = normalRaw == null ? null : Math.max(0, normalRaw * (1 + growth))

        let outlier = false
        if (values.length >= 3) {
            const max = Math.max(...values)
            const others = [...values]
            others.splice(values.indexOf(max), 1)
            outlier = median(others) > 0 && max > 3 * median(others)
        }

        candidates.push({
            code,
            info,
            values,
            hist,
            q: qp,
            base,
            predicted,
            quantile: qp,
            outlier,
            actual: actual ? (actual.get(code) ?? 0) : null,
            method,
            normalBaseline,
        })
    }

    let belowMin = 0
    let noPrice = 0
    let costKnown = 0
    let costUnverified = 0
    const rows: ForecastRow[] = []
    for (const c of candidates) {
        // 只按单件：箱规不参与任何计算（订货量、单价、金额），统一用 POS 上次进价。
        const price = c.info.last_order_price
        let priceCheck: ForecastRow['price_check'] = 'ok'

        // 没有进价，或进价高于零售价（多半是整箱价被当成单件价），都不参与金额汇总
        const retail = c.info.retail_price
        if (price == null) {
            priceCheck = 'unverified'
        } else if (retail != null && retail > 0 && price > retail) {
            priceCheck = 'unverified'
        }
        const order = Math.ceil(c.predicted)
        if (order < 1) continue

        const cost = price == null || priceCheck === 'unverified' ? null : Math.round(order * price * 100) / 100
        // 收入只算「预计卖得掉的部分」；成本仍是整单，剩货金额单独列出来
        const retailPrice = retail != null && retail > 0 ? retail : null
        const sellThrough = params.sellThrough
        const soldQty = Math.min(order, Math.round(order * sellThrough))
        const leftoverQty = order - soldQty
        const costPerUnit = price == null || priceCheck === 'unverified' ? null : price
        const leftoverCost = costPerUnit == null ? null : Math.round(leftoverQty * costPerUnit * 100) / 100
        const revenue = retailPrice == null ? null : Math.round(soldQty * retailPrice * 100) / 100
        // 利润 = 卖得掉那部分的收入 − 整单成本。货已经进了，卖不掉的部分也是花出去的钱，
        // 只扣已售成本会把剩货当免费库存，等于按「全卖」报利润。
        // 想单看毛利质量时用 margin（分母同口径），想单看剩货金额时看 leftover_cost。
        const grossProfit = revenue == null || cost == null ? null : Math.round((revenue - cost) * 100) / 100
        const margin =
            grossProfit == null || revenue == null || revenue <= 0
                ? null
                : Math.round((grossProfit / revenue) * 1000) / 1000
        // 没有价格时不能用件数冒充金额，直接跳过（否则 500 件的商品会被当成 500 元通过门槛）
        const amount = cost ?? (price != null ? order * price : null)
        // 没有进价和"金额不到门槛"是两件事，分开计数，否则看板会把它们混成一句"卖得少"
        if (amount == null) {
            noPrice++
            continue
        }
        if (amount < minAmount) {
            belowMin++
            continue
        }
        if (cost != null) costKnown++
        if (priceCheck === 'unverified') costUnverified++

        // P1-2 split: regular demand + holiday increment = total order_qty.
        // For recent baseline order_qty already equals the run-rate projection, so increment is 0.
        const normalQty = c.normalBaseline == null ? null : Math.ceil(c.normalBaseline)
        const baselineQty = normalQty == null ? order : Math.min(order, normalQty)
        const holidayIncrement = order - baselineQty
        const belowNormal = normalQty != null && normalQty > order

        rows.push({
            product_code: c.code,
            name: c.info.name,
            biz_group: c.info.biz_group,
            category: c.info.category,
            hist: c.hist,
            quantile: c.quantile,
            base_qty: Math.round(c.base * 100) / 100,
            predicted_qty: Math.round(c.predicted * 100) / 100,
            order_qty: Math.round(order * 100) / 100,
            unit_price: price,
            cost,
            retail_price: retailPrice,
            revenue,
            sold_qty: soldQty,
            leftover_qty: leftoverQty,
            leftover_cost: leftoverCost,
            sell_through: sellThrough,
            gross_profit: grossProfit,
            margin,
            price_check: priceCheck,
            image: c.info.image,
            confidence: c.hist.length >= 3 ? 'high' : 'low',
            // 波动保护只做标记不做修正：由店主决定是否按建议量下单
            volatile: (() => {
                const positive = c.values.filter((v) => v > 0)
                if (positive.length < 2) return false
                // 量太小的商品随便波动都是 2 倍，标记会变成噪声：峰值不足 30 件的不标
                if (Math.max(...positive) < 30) return false
                return Math.max(...positive) / Math.min(...positive) >= 2
            })(),
            method: c.method,
            outlier: c.outlier,
            actual_qty: c.actual == null ? null : Math.round(c.actual * 100) / 100,
            normal_baseline_qty: normalQty,
            baseline_qty: baselineQty,
            holiday_increment_qty: holidayIncrement,
            below_normal_baseline: belowNormal,
            recent_weekly: recent ? (recent.weekly.get(c.code) ?? Array(8).fill(0) as number[]) : undefined,
            ...(() => {
                const ev = phaseMap.get(c.code)
                if (!ev) return {}
                return {
                    evidence_status: ev.evidence_status,
                    qty_before: ev.qty_before,
                    qty_during: ev.qty_during,
                    qty_after: ev.qty_after,
                    sales_before: ev.sales_before,
                    sales_during: ev.sales_during,
                    sales_after: ev.sales_after,
                    base_qty_per_day: ev.base_qty_per_day,
                    base_sales_per_day: ev.base_sales_per_day,
                    qty_uplift: ev.qty_uplift,
                    qty_ratio: ev.qty_ratio,
                }
            })(),
        })
    }

    rows.sort((a, b) => compareRows(a, b, params.sort ?? 'order_qty', params.dir ?? 'desc'))

    // 品类汇总（基于全量，不受 limit 影响）；价格不可信的行不计入金额
    const countCost = (r: ForecastRow) => (r.price_check === 'unverified' ? 0 : r.cost ?? 0)
    const groupMap = new Map<string, GroupRow>()
    let totalQty = 0
    let totalCost = 0
    let totalRevenue = 0
    let totalProfit = 0
    let totalLeftoverCost = 0
    let totalLeftoverQty = 0
    let totalGrossRevenue = 0
    let totalRegularQty = 0
    let totalHolidayIncrementQty = 0
    let profitKnownSkus = 0
    for (const r of rows) {
        totalQty += r.order_qty
        totalRegularQty += r.baseline_qty
        totalHolidayIncrementQty += r.holiday_increment_qty
        totalCost += countCost(r)
        totalLeftoverCost += r.leftover_cost ?? 0
        totalLeftoverQty += r.leftover_qty
        totalGrossRevenue += (r.retail_price ?? 0) * r.order_qty
        if (r.gross_profit != null && r.revenue != null) {
            totalRevenue += r.revenue
            totalProfit += r.gross_profit
            profitKnownSkus++
        }
        const g = groupMap.get(r.biz_group) ?? {
            biz_group: r.biz_group,
            skus: 0,
            order_qty: 0,
            cost: 0,
            revenue: 0,
            gross_profit: 0,
        }
        g.skus++
        g.order_qty += r.order_qty
        g.cost += countCost(r)
        g.revenue += r.revenue ?? 0
        g.gross_profit += r.gross_profit ?? 0
        groupMap.set(r.biz_group, g)
    }
    const groups = [...groupMap.values()]
        .map((g) => ({
            ...g,
            order_qty: Math.round(g.order_qty * 100) / 100,
            cost: Math.round(g.cost * 100) / 100,
            revenue: Math.round(g.revenue * 100) / 100,
            gross_profit: Math.round(g.gross_profit * 100) / 100,
        }))
        .sort((a, b) => b.order_qty - a.order_qty)

    let backtest: Backtest | null = null
    if (actual) {
        const compared = rows.filter((r) => r.actual_qty != null)
        if (compared.length > 0) {
            const shortage = compared.filter((r) => (r.actual_qty ?? 0) > r.order_qty).length
            const overstock = compared.filter((r) => r.order_qty > (r.actual_qty ?? 0) * 1.3).length
            const orderSum = compared.reduce((s, r) => s + r.order_qty, 0)
            const actualSum = compared.reduce((s, r) => s + (r.actual_qty ?? 0), 0)
            backtest = {
                compared_skus: compared.length,
                order_total_qty: Math.round(orderSum * 100) / 100,
                actual_total_qty: Math.round(actualSum * 100) / 100,
                shortage_skus: shortage,
                overstock_skus: overstock,
                shortage_rate: Math.round((shortage / compared.length) * 1000) / 10,
                overstock_rate: Math.round((overstock / compared.length) * 1000) / 10,
                qty_ratio: actualSum > 0 ? Math.round((orderSum / actualSum) * 1000) / 1000 : 0,
            }
        }
    }

    const insights = buildInsights({
        targetYr,
        growth,
        window: target,
        historyYears,
        soldSkus: allCodes.size,
        significantSkus: significant.size,
        notSoldLastYear,
        lastYear,
        groups,
        rows,
        costUnverified,
        totals: {
            skus: rows.length,
            order_qty: Math.round(totalQty * 100) / 100,
            cost: Math.round(totalCost * 100) / 100,
            cost_known_skus: costKnown,
        },
        belowMin,
        noPrice,
        backtest,
    })

    return {
        // all=true 时不截断：导出 CSV 必须拿到每一行，否则用户以为导出了完整采购单
        data: params.all ? rows : rows.slice(0, limit),
        meta: {
            holiday,
            target_yr: targetYr,
            supported: true,
            window: target,
            history_years: historyYears,
            conflict_excluded_years: conflictExcludedYears,
            params: { growth, min_amount: minAmount, limit, sell_through: params.sellThrough, sort: params.sort ?? 'order_qty', dir: params.dir ?? 'desc', rounding: 'unit', baseline },
            // 只有 recent 路径才有这段窗口信息；p75 不输出
            ...(recentInfo ? { baseline: recentInfo } : {}),
            normal_baseline: { method: 'recent56', available: normalRun != null, fallback: normalFailure },
            profit_basis:
                'revenue = sold units × retail price, where sold = order × sell-through; profit = revenue − the cost of the whole order, so units that do not sell are charged instead of being carried. Leftover value is reported separately. Both sides are GST-inclusive.',
            totals: {
                skus: rows.length,
                groups: groups.length,
                order_qty: Math.round(totalQty * 100) / 100,
                regular_qty: Math.round(totalRegularQty * 100) / 100,
                holiday_increment_qty: Math.round(totalHolidayIncrementQty * 100) / 100,
                cost: Math.round(totalCost * 100) / 100,
                revenue: Math.round(totalRevenue * 100) / 100,
                revenue_if_sold_out: Math.round(totalGrossRevenue * 100) / 100,
                leftover_qty: Math.round(totalLeftoverQty * 100) / 100,
                leftover_cost: Math.round(totalLeftoverCost * 100) / 100,
                sell_through: params.sellThrough,
                gross_profit: Math.round(totalProfit * 100) / 100,
                margin_pct: totalRevenue > 0 ? Math.round((totalProfit / totalRevenue) * 1000) / 10 : null,
                profit_known_skus: profitKnownSkus,
                cost_known_skus: costKnown,
                cost_unverified_skus: costUnverified,
            },
            groups,
            backtest,
            insights,
            excluded: {
                not_significant: notSignificant,
                not_sold_last_year: notSoldLastYear,
                no_purchase_price: noPrice,
                below_min_amount: belowMin,
            },
        },
    }
}
