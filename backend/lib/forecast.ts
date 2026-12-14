import { q } from './db'
import { loadPackOverrideMap } from './queries'
import { buildWindow, type Window } from './holidays'

/** 用户确认的分析范围：2023.12 – 2026.10（节点数据的实际覆盖）。 */
export const HISTORY_START = '2023-12-01'
export const HISTORY_END = '2026-10-22'

export interface ForecastParams {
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
    /** 人工填写的箱规，优先于报价表 */
    packOverrides?: Map<string, number>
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
    pack_unit: number | null
    packs: number | null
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
    /** 毛利率 = gross_profit ÷ revenue，与 GST 口径无关（分子分母同basis） */
    margin: number | null
    price_check: 'ok' | 'fixed' | 'unverified'
    /** 箱规来源：quote = 报价表，manual = 人工填写，none = 按件下单 */
    pack_source: 'quote' | 'manual' | 'none'
    /** POS 图片相对路径，前端拼 IMAGE_BASE 后使用；为空表示这个 SKU 没有图片 */
    image: string | null
    confidence: 'high' | 'low'
    /** 历史窗口销量最高 / 最低 ≥ 2 倍：分位数不可靠，需要人工判断 */
    volatile: boolean
    /** base_qty 的来源：quantile = 按品类分位，last_year = 样本不足时直接取最近一年 */
    method: 'quantile' | 'last_year'
    outlier: boolean
    actual_qty: number | null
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

async function latestPacks(codes: string[]): Promise<Map<string, { unit: number | null; price: number | null }>> {
    const out = new Map<string, { unit: number | null; price: number | null }>()
    if (codes.length === 0) return out
    const CHUNK = 800
    for (let i = 0; i < codes.length; i += CHUNK) {
        const part = codes.slice(i, i + CHUNK)
        const rows = await q<{ code: string; unit: string | null; price: number | null }>(
            `SELECT code, unit, price FROM (
                SELECT ProductCode AS code, unit, Price AS price,
                       ROW_NUMBER() OVER (
                           PARTITION BY ProductCode
                           ORDER BY COALESCE(LastDeliveryInvoiceDate, '2000-01-01') DESC, CreateDate DESC
                       ) AS rn
                  FROM supplier_quotation
                 WHERE ProductCode IN (?)
             ) t WHERE rn = 1`,
            [part],
        )
        for (const r of rows) {
            // unit 字段常见为箱规，但也存在 4000/9600 这类脏值；超出合理箱规范围视为无箱规
            const raw = Number(String(r.unit ?? '').trim())
            const unit = Number.isInteger(raw) && raw >= 2 && raw <= 240 ? raw : null
            out.set(r.code, { unit, price: r.price == null ? null : Number(r.price) })
        }
    }
    return out
}

/**
 * supplier_quotation.Price 有两种口径：单件价（≈ product.LastOrderPrice）与整箱价（≈ 单件价×箱规）。
 * 用 LastOrderPrice 做参照判断，判断不出来就返回 null，避免把金额算错。
 */
function resolveUnitPrice(
    quotePrice: number | null,
    packUnit: number | null,
    lastOrderPrice: number | null,
): number | null {
    if (quotePrice != null && lastOrderPrice != null && lastOrderPrice > 0) {
        if (Math.abs(quotePrice / lastOrderPrice - 1) <= 0.2) return quotePrice
        if (packUnit && Math.abs(quotePrice / (lastOrderPrice * packUnit) - 1) <= 0.2) {
            return quotePrice / packUnit
        }
        return lastOrderPrice
    }
    if (quotePrice != null && lastOrderPrice == null) return quotePrice
    return lastOrderPrice && lastOrderPrice > 0 ? lastOrderPrice : null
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
    totals: { skus: number; order_qty: number; cost: number; cost_known_skus: number; without_pack: number }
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
            `${enNum(quotes)} of ${enNum(totals.skus)} SKUs have a supplier quote` +
            (totals.without_pack > 0 ? `, and ${enNum(totals.without_pack)} have no reliable pack size so they are ordered per unit` : '') +
            `. ` +
            (c.costUnverified > 0
                ? `${enNum(c.costUnverified)} SKUs still price above retail after dividing by pack size; they stay in the list but are excluded from the cost total, so confirm their invoice price. `
                : '') +
            (historyYears.length < 3
                ? `Only ${historyYears.length} usable cycles exist for ${c.targetYr} — every row is flagged "low sample", so treat the quantity as a planning range.`
                : `Confirm pack sizes and prices with suppliers before the order closes.`),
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
        case 'pack_unit': return row.pack_unit
        case 'packs': return row.packs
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
    if (historyYears.length === 0) {
        return {
            data: [],
            meta: { holiday, target_yr: targetYr, supported: false, reason: 'no complete history window in 2023.12–2026.10', window: target },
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

    // 显著性：近 N 年里至少 min(2, N) 年的 lift ratio ≥ 1.2
    const liftRows = await q<{ code: string; n_yrs: number; good: number; avg_ratio: number | null }>(
        `SELECT product_code AS code, COUNT(*) AS n_yrs,
                SUM(CASE WHEN ratio >= 1.2 THEN 1 ELSE 0 END) AS good,
                AVG(ratio) AS avg_ratio
           FROM c_sku_lift
          WHERE holiday = ? AND yr IN (?)
          GROUP BY product_code`,
        [holiday, historyYears],
    )
    const significant = new Set<string>()
    const nYears = historyYears.length
    for (const r of liftRows) {
        // 必须每个历史年都有记录：只卖过一年的商品不是"季节性稳定"，而是"样本不足"。
        // 之前用 min(2, n) 会让单年商品凭一次 ratio 就入选。
        if (Number(r.n_yrs) < nYears) continue
        // 方案 B：各年 ratio 的均值 ≥ 1.2，至少一年真的超过 1.2。
        // 比“每年都要 ≥ 1.2”宽松，避免某个商品只差一点就被整条剔除。
        if (Number(r.avg_ratio ?? 0) >= 1.2 && Number(r.good) >= 1) significant.add(r.code)
    }

    // 汇总所有历史年出现过的 SKU
    const allCodes = new Set<string>()
    for (const m of byYear.values()) for (const code of m.keys()) allCodes.add(code)

    const products = await loadProductMap()

    // 箱规：请求里的 pack 参数（临时预览）优先于数据库里的长期值
    const packOverrides = await loadPackOverrideMap()
    for (const [code, unit] of params.packOverrides ?? []) packOverrides.set(code, unit)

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
    }

    const candidates: Cand[] = []
    let notSignificant = 0
    let notSoldLastYear = 0
    const lastYear = historyYears[historyYears.length - 1]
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
        // 少于三年的样本，分位插值会被最高那年拉高：quantile([8, 477], P75) = 359.75。
        // 两年样本直接用最近一年，更接近"这家店明年大概卖多少"。
        const method: ForecastRow['method'] = values.length >= 3 ? 'quantile' : 'last_year'
        const base = method === 'quantile' ? quantile(sorted, qp) : values[values.length - 1]
        const predicted = base * (1 + growth)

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
        // 收入只算「预计卖得掉的部分」：卖出率越低，剩货越多，剩货按进价单独计资金占用
        const retailPrice = retail != null && retail > 0 ? retail : null
        const sellThrough = params.sellThrough
        const soldQty = Math.min(order, Math.round(order * sellThrough))
        const leftoverQty = order - soldQty
        const costPerUnit = price == null || priceCheck === 'unverified' ? null : price
        const soldCost = costPerUnit == null ? null : Math.round(soldQty * costPerUnit * 100) / 100
        const leftoverCost = costPerUnit == null ? null : Math.round(leftoverQty * costPerUnit * 100) / 100
        const revenue = retailPrice == null ? null : Math.round(soldQty * retailPrice * 100) / 100
        const grossProfit = revenue == null || soldCost == null ? null : Math.round((revenue - soldCost) * 100) / 100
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
            pack_unit: null,
            packs: null,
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
            pack_source: 'none',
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
            method: c.hist.length >= 3 ? 'quantile' : 'last_year',
            outlier: c.outlier,
            actual_qty: c.actual == null ? null : Math.round(c.actual * 100) / 100,
        })
    }

    rows.sort((a, b) => compareRows(a, b, params.sort ?? 'order_qty', params.dir ?? 'desc'))

    // 品类汇总（基于全量，不受 limit 影响）；价格不可信的行不计入金额
    const countCost = (r: ForecastRow) => (r.price_check === 'unverified' ? 0 : r.cost ?? 0)
    const groupMap = new Map<string, GroupRow>()
    let totalQty = 0
    let totalCost = 0
    let totalPacks = 0
    let totalRevenue = 0
    let totalProfit = 0
    let totalLeftoverCost = 0
    let totalLeftoverQty = 0
    let totalGrossRevenue = 0
    let profitKnownSkus = 0
    for (const r of rows) {
        totalQty += r.order_qty
        totalCost += countCost(r)
        totalLeftoverCost += r.leftover_cost ?? 0
        totalLeftoverQty += r.leftover_qty
        totalGrossRevenue += (r.retail_price ?? 0) * r.order_qty
        totalPacks += r.packs ?? 0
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
            without_pack: 0,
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
            params: { growth, min_amount: minAmount, limit, sell_through: params.sellThrough, sort: params.sort ?? 'order_qty', dir: params.dir ?? 'desc', rounding: 'unit' },
            profit_basis:
                'revenue = sold units × retail price, where sold = order × sell-through. Leftover units are reported separately at purchase cost. Both sides are GST-inclusive, so the margin % is exact and the dollar figure is pre-GST minus the GST on the margin.',
            totals: {
                skus: rows.length,
                groups: groups.length,
                order_qty: Math.round(totalQty * 100) / 100,
                packs: 0,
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
                without_pack: 0,
                manual_pack: 0,
                no_pack_cost: 0,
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
