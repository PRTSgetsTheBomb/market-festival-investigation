import { q } from './db'
import { conflictExclusions } from './conflicts'
import type { BaselineRow, ComparisonRow, TopProductRow, TrendRow, UpliftTotalRow, YoyRow } from './types'

// 定义常用表名，方便统一修改
const CAL = 'c_calendar'
const GRP = 'c_daily_group'

/** 获取节假日窗口内的每日趋势数据（可按业务组、年份过滤）；不传年份就返回所有年份 */
export async function getTrend(holiday: string, bizGroup?: string, yr?: number): Promise<TrendRow[]> {
    // Core dates owned by another (higher-priority) holiday are not this holiday's sample.
    const lost = (await conflictExclusions(holiday)).dates
    const lostFilter = lost.length ? ` AND c.d NOT IN (${lost.map(() => '?').join(',')})` : ''
    if(bizGroup) {
        const params: unknown[] = [holiday, bizGroup]
        let where = 'c.holiday = ? AND g.biz_group = ?'
        if(yr) {
            where += ' AND c.yr = ?'
            params.push(yr)
        }
        where += lostFilter
        params.push(...lost)
        return q<TrendRow> (
            `SELECT c.d, c.day_offset, c.holiday_phase, c.yr, g.biz_group,
                    ROUND(g.sales, 2) AS sales, ROUND(g.qty, 2) AS qty
                FROM ${CAL} c
                JOIN ${GRP} g ON g.d = c.d
            WHERE ${where}
            ORDER BY c.day_offset`,
            params,
        )
    }
    // 未指定业务组，查询全店大盘数据（c_daily_group 每天有多个业务组，需 SUM 汇总）
    const params: unknown[] = [holiday]
    let where = 'c.holiday = ?'
    if(yr) {
        where += ' AND c.yr = ?'
        params.push(yr)
    }
    where += lostFilter
    params.push(...lost)
    return q<TrendRow> (
        `SELECT c.d, c.day_offset, c.holiday_phase, c.yr,
            ROUND(SUM(g.sales), 2) AS sales, ROUND(SUM(g.qty), 2) AS qty
            FROM ${CAL} c
            JOIN ${GRP} g ON g.d = c.d
        WHERE ${where}
        GROUP BY c.d, c.day_offset, c.holiday_phase, c.yr
        ORDER BY c.day_offset`,
        params,
    )
}

/** 获取按星期几调整后的对比指数 */
export async function getComparison(holiday: string, yr?: number): Promise<ComparisonRow[]> {
    const lost = (await conflictExclusions(holiday)).years
    if (yr != null && lost.includes(yr)) return []
    const params: unknown[] = [holiday]
    let where = 'holiday = ?'
    if(yr) {
        // 动态拼接年份条件
        where += ' AND yr = ?'
        params.push(yr)
    }
    if(lost.length) {
        where += ` AND yr NOT IN (${lost.map(() => '?').join(',')})`
        params.push(...lost)
    }
    return q<ComparisonRow> (
        `SELECT biz_group, days,
                ROUND(sales_day, 2) AS sales_day,
                ROUND(expect_day, 2) AS expect_day,
                ROUND(idx_dow, 3) AS idx
        FROM c_index_dow
        WHERE ${where}
        ORDER BY idx_dow DESC`, // 按爆发指数从高到低排序
        params
    )
}

/**
 * 分类表达式：c_category_map 把 product.CategoryName 映射成和 c_daily_group 同一套 biz_group，
 * 这样商品层和品类层的分组名完全一致，可以按品类下钻。
 * 291874（SPECIAL PRICE $1）挂在 12.NO PRICE 下，按 c_daily_group 的规则单独算作 Manual Price。
 * 注意别名必须和下面 FROM 里的别名一致（l / p / m）。
 */
const CATEGORY_EXPR = `CASE WHEN l.product_code = '291874' THEN 'Manual Price'
                           ELSE COALESCE(m.biz_group, 'Uncategorised') END`

/**
 * 获取节假日期间销量变动最大的商品明细。
 * dir = 'desc' 是按增量排的爆款，'asc' 是按降幅排的掉队商品（今年别再压货的名单）。
 * minDuring 用来挡掉窗口内只卖了几十块的 SKU：c_sku_lift 里 8,810 行有 5,949 行是 flag='small'
 * （窗口销售额 ≤ $100），它们按绝对增量排不出内容，只会把榜单填满。
 * bizGroup 限定到单个品类，供分类下钻使用。
 */
export async function getTopProducts(
    holiday: string,
    yr: number,
    limit: number,
    dir: 'asc' | 'desc' = 'desc',
    minDuring = 0,
    bizGroup?: string,
    status?: string,
): Promise<TopProductRow[]> {
    // c_sku_phase is precomputed over the whole core window; a year whose core
    // day is owned by another holiday has no uncontested during sample.
    if ((await conflictExclusions(holiday)).years.includes(yr)) return []
    const params: unknown[] = [holiday, yr]
    let extra = ''
    if(minDuring > 0) {
        extra += ' AND l.sales_during >= ?'
        params.push(minDuring)
    }
    if(bizGroup) {
        extra += ` AND ${CATEGORY_EXPR} = ?`
        params.push(bizGroup)
    }
    if(status) {
        extra += ' AND l.evidence_status = ?'
        params.push(status)
    } else {
        // 手工价占位商品不是真实 SKU：默认从排行与合计中剔除
        extra += " AND l.evidence_status <> 'manual_price'"
    }
    params.push(limit)
    const order = status === 'pre_stock' ? 'l.qty_before' : 'l.sales_uplift'
    return q<TopProductRow> (
        `SELECT l.product_code, 
                COALESCE(NULLIF(p.ChineseName, ''), NULLIF(p.KoreanName, ''), p.Description) AS name,
                ${CATEGORY_EXPR} AS category,
                ROUND(l.sales_during, 2) AS during_sales,
                ROUND(l.expected_sales, 2) AS expect_sales,
                ROUND(l.sales_uplift, 2) AS uplift,
                l.sales_ratio AS ratio,
                l.flag,
                p.ImageLoadPath AS image_path,
                ROUND(l.qty_before, 2) AS qty_before,
                ROUND(l.qty_during, 2) AS qty_during,
                ROUND(l.qty_after, 2) AS qty_after,
                ROUND(l.sales_before, 2) AS sales_before,
                ROUND(l.sales_during, 2) AS sales_during,
                ROUND(l.sales_after, 2) AS sales_after,
                ROUND(l.base_qty_per_day, 2) AS base_qty_per_day,
                ROUND(l.base_sales_per_day, 2) AS base_sales_per_day,
                ROUND(l.qty_uplift, 2) AS qty_uplift,
                l.qty_ratio,
                l.evidence_status
        FROM c_sku_phase l
        LEFT JOIN product p ON p.ProductCode = l.product_code
        LEFT JOIN c_category_map m ON m.category_name = p.CategoryName
        WHERE l.holiday = ? AND l.yr = ?${extra}
        ORDER BY ${order} ${dir === 'asc' ? 'ASC' : 'DESC'}
        LIMIT ?`,
        params,
    )
}

/**
 * 同一批 SKU 的增量总和：回答「这个节日到底多卖了多少」。
 * 和 Top products 用同一个 minDuring / bizGroup，保证标题里的数字和下面列表的口径一致。
 */
export async function getUpliftTotals(
    holiday: string,
    yr: number,
    minDuring = 0,
    bizGroup?: string,
    status?: string,
): Promise<UpliftTotalRow> {
    if ((await conflictExclusions(holiday)).years.includes(yr)) {
        return { skus: 0, skus_up: 0, skus_down: 0, net_uplift: 0 }
    }
    const params: unknown[] = [holiday, yr]
    let extra = ''
    if(minDuring > 0) {
        extra += ' AND l.sales_during >= ?'
        params.push(minDuring)
    }
    if(bizGroup) {
        extra += ` AND ${CATEGORY_EXPR} = ?`
        params.push(bizGroup)
    }
    if(status) {
        extra += ' AND l.evidence_status = ?'
        params.push(status)
    } else {
        extra += " AND l.evidence_status <> 'manual_price'"
    }
    const [row] = await q<UpliftTotalRow>(
        `SELECT COUNT(*) AS skus,
                SUM(l.sales_uplift > 0) AS skus_up,
                SUM(l.sales_uplift < 0) AS skus_down,
                ROUND(SUM(l.sales_uplift), 2) AS net_uplift
           FROM c_sku_phase l
           LEFT JOIN product p ON p.ProductCode = l.product_code
           LEFT JOIN c_category_map m ON m.category_name = p.CategoryName
          WHERE l.holiday = ? AND l.yr = ?${extra}`,
        params,
    )
    return row ?? { skus: 0, skus_up: 0, skus_down: 0, net_uplift: 0 }
}

/** 获取同比（YoY）曲线。如果传了 bizGroup，则实时聚合；否则读现成的视图。 */
export async function getYoy(holiday: string, bizGroup?: string): Promise<YoyRow[]> {
    const lost = (await conflictExclusions(holiday)).dates
    if(!bizGroup) {
        const rows = await q<YoyRow> (
            // v_yoy 只有聚合值，日期从 c_calendar 取（同一 holiday+yr+day_offset 只有一个日期）
            `SELECT v.yr, v.day_offset,
                    ROUND(v.sales_per_day, 0) AS sales,
                    ROUND(v.qty_per_day, 0) AS qty,
                    MIN(c.d) AS d
            FROM v_yoy v
            JOIN ${CAL} c
                ON c.holiday = v.holiday AND c.yr = v.yr AND c.day_offset = v.day_offset
            WHERE v.holiday = ?
            GROUP BY v.yr, v.day_offset, v.sales_per_day, v.qty_per_day
            ORDER BY v.day_offset, v.yr`,
            [holiday],
        )
        return lost.length ? rows.filter((r) => !lost.includes(r.d)) : rows
    }
    // 传了业务组，实时 JOIN 计算每天的均值
    const rows = await q<YoyRow> (
        `SELECT c.yr, c.day_offset,
                ROUND(AVG(g.sales), 0) AS sales,
                ROUND(AVG(g.qty), 0)   AS qty,
                MIN(c.d) AS d
        FROM ${CAL} c
        JOIN ${GRP} g ON g.d = c.d
        WHERE c.holiday = ? AND g.biz_group = ?
        GROUP BY c.yr, c.day_offset
        ORDER BY c.day_offset, c.yr`,
        [holiday, bizGroup],
    )
    return lost.length ? rows.filter((r) => !lost.includes(r.d)) : rows
}

/**
 * 基线：节期之前那段普通日子的日均销售额，用来回答「这两天到底比平常高多少」。
 * c_baseline 是 lead 窗口再往前的 28 天（剔除与其他节日 during 重叠的日子），
 * 两张趋势图只用它画一条虚线，不参与任何计算。
 */
export async function getBaseline(holiday: string, bizGroup?: string): Promise<BaselineRow[]> {
    if(bizGroup) {
        return q<BaselineRow> (
            `SELECT yr, ROUND(sales_base, 0) AS base, d_base AS days
            FROM c_index
            WHERE holiday = ? AND biz_group = ?
            ORDER BY yr`,
            [holiday, bizGroup],
        )
    }
    // 全店口径没有 biz_group 维度，c_phase_index 就是按节日的整店汇总
    return q<BaselineRow> (
        `SELECT yr, ROUND(base_per_day, 0) AS base, d_base AS days
        FROM c_phase_index
        WHERE holiday = ?
        ORDER BY yr`,
        [holiday],
    )
}

/* ------------------------------------------------------------------
   门店级汇总
   ------------------------------------------------------------------ */
export interface SummaryRow {
    revenue: number
    units: number
    orders: number
    /** 能对上采购价的销售额：成本只覆盖到这里，毛利不能外推到全店 */
    covered_sales: number
    cogs: number
    gross_profit: number | null
    margin_pct: number | null
    cost_coverage_pct: number
    d_start: string
    d_end: string
}

/**
 * 快照期内的门店级汇总。
 * revenue / units / orders 来自 c_daily_store（8.5 万行，很快）；
 * 毛利来自预计算的 c_sku_margin（4.3 万行，见 backend/scripts/sku-margin.sql），
 * 因为按 SKU 聚合 c_daily_sku 一次要 2 分钟，不能放进请求里。
 *
 * POS 不记成本（invoice_item.UnitCost 只有 0.4% 有值、invoice_head.TotalCost 全空），
 * 所以毛利 = 销售额 − 数量 × 最近一次采购价。
 * 只有约 88% 的销售额能对上采购价（余下主要是 MANKEUMI 自营肉类与手工占位商品），
 * 因此毛利率按覆盖到的部分计算，不外推到全店。
 *
 * 不做「客户数」：invoice_head.CustomerCode 里 59% 的发票指向占位码 000001
 * （customer 表里叫 POINTOFSALES），按它去重数出来的是会员 ID 数而不是顾客数。
 */
const SUMMARY_CACHE = Symbol.for('market.summary')
const SUMMARY_WINDOW_CACHE = Symbol.for('market.summary.window')

export async function getSummary(holiday?: string, yr?: number, bizGroup?: string): Promise<SummaryRow> {
    if (holiday == null || yr == null) return getSnapshotSummary()

    // ── 按节日窗口汇总：KPI 卡跟随控制条的节日/年份/品类 ──
    const store = globalThis as unknown as {
        [SUMMARY_WINDOW_CACHE]?: Map<string, { at: number; value: SummaryRow }>
    }
    const cache = (store[SUMMARY_WINDOW_CACHE] ??= new Map())
    const cacheKey = `${holiday}|${yr}|${bizGroup ?? ''}`
    const TTL = 10 * 60 * 1000
    const cached = cache.get(cacheKey)
    if (cached && Date.now() - cached.at < TTL) return cached.value

    const [win] = await q<{ d_start: string | null; d_end: string | null }>(
        `SELECT MIN(d) AS d_start, MAX(d) AS d_end
           FROM c_calendar
          WHERE holiday = ? AND yr = ?`,
        [holiday, yr],
    )
    if (!win?.d_start || !win?.d_end) {
        const empty: SummaryRow = {
            revenue: 0, units: 0, orders: 0, covered_sales: 0, cogs: 0,
            gross_profit: null, margin_pct: null, cost_coverage_pct: 0,
            d_start: holiday, d_end: String(yr),
        }
        cache.set(cacheKey, { at: Date.now(), value: empty })
        return empty
    }

    // 毛利：按 SKU 聚合窗口销量，再用 SKU 均价校验成本可信度（与快照口径一致）。
    // 这份逐 SKU 结果对所有品类过滤共享，按窗口缓存——不然每个品类都要重扫一遍
    // 19 万行切片；品类编码曾试过 IN 列表，Asian Grocery 有 1.8 万个编码，解析就崩
    // 窗口日期是固定的，但快照会重导，所以这份缓存也要过期：TTL 比 KPI 汇总长，
    // 因为它冷启动要 2 s 左右，而重算一次的收益只是跟上一次导入
    const SKU_TTL = 30 * 60 * 1000
    const skuCacheKey = `skus|${win.d_start}|${win.d_end}`
    type SkuAgg = { code: string; sales: number; qty: number; uc: number }
    const skuCached = cache.get(skuCacheKey)
    let skuAggs =
        skuCached && Date.now() - skuCached.at < SKU_TTL
            ? (skuCached.value as unknown as SkuAgg[])
            : undefined
    if (!skuAggs) {
        skuAggs = await q<SkuAgg>(
            `SELECT s.product_code AS code,
                    SUM(s.sales) AS sales,
                    SUM(s.qty)   AS qty,
                    MAX(m.unit_cost) AS uc
               FROM c_daily_sku s
               JOIN c_sku_margin m ON m.product_code = s.product_code
              WHERE s.d BETWEEN ? AND ?
                AND m.unit_cost > 0
              GROUP BY s.product_code
             HAVING SUM(s.qty) > 0
                AND MAX(m.unit_cost) < SUM(s.sales) / SUM(s.qty)`,
            [win.d_start, win.d_end],
        )
        cache.set(skuCacheKey, { at: Date.now(), value: skuAggs as unknown as SummaryRow })
    }

    // 品类编码集合：product 表一次查询，几万个编码对 TS 的 Set 来说不算事
    let catCodes: Set<string> | null = null
    if (bizGroup) {
        const codes = await q<{ code: string }>(
            `SELECT p.ProductCode AS code
               FROM product p
               LEFT JOIN c_category_map cm ON cm.category_name = p.CategoryName
              WHERE CASE WHEN p.ProductCode = '291874' THEN 'Manual Price'
                         ELSE COALESCE(cm.biz_group, 'Uncategorised') END = ?`,
            [bizGroup],
        )
        if (codes.length === 0) {
            const none: SummaryRow = {
                revenue: 0, units: 0, orders: 0, covered_sales: 0, cogs: 0,
                gross_profit: null, margin_pct: null, cost_coverage_pct: 0,
                d_start: String(win.d_start), d_end: String(win.d_end),
            }
            cache.set(cacheKey, { at: Date.now(), value: none })
            return none
        }
        catCodes = new Set(codes.map((c) => c.code))
    }

    let coveredRaw = 0
    let cogsRaw = 0
    for (const r of skuAggs) {
        if (catCodes && !catCodes.has(r.code)) continue
        coveredRaw += Number(r.sales)
        cogsRaw += Number(r.qty) * Number(r.uc)
    }
    const covered = Math.round(coveredRaw * 100) / 100
    const cogs = Math.round(cogsRaw * 100) / 100

    // 全店口径：revenue / units / invoices（发票只有全店维度）
    const [storeRow] = await q<{ revenue: number; units: number; orders: number }>(
        `SELECT ROUND(SUM(sales), 2) AS revenue,
                ROUND(SUM(qty), 2)   AS units,
                SUM(invoices)        AS orders
           FROM c_daily_store
          WHERE d BETWEEN ? AND ?`,
        [win.d_start, win.d_end],
    )
    let revenue = Number(storeRow?.revenue ?? 0)
    let units = Number(storeRow?.units ?? 0)

    // 品类过滤时，revenue/units 换成该品类的窗口销量（c_daily_group 是预聚合日表，很快）
    if (bizGroup) {
        const [catRow] = await q<{ revenue: number; units: number }>(
            `SELECT ROUND(SUM(g.sales), 2) AS revenue, ROUND(SUM(g.qty), 2) AS units
               FROM c_daily_group g
               JOIN c_calendar c ON c.d = g.d
              WHERE c.holiday = ? AND c.yr = ? AND g.biz_group = ?`,
            [holiday, yr, bizGroup],
        )
        revenue = Number(catRow?.revenue ?? 0)
        units = Number(catRow?.units ?? 0)
    }

    const gp = covered > 0 ? covered - cogs : null

    const value: SummaryRow = {
        revenue,
        units,
        orders: Number(storeRow?.orders ?? 0),
        covered_sales: covered,
        cogs,
        gross_profit: gp == null ? null : Math.round(gp * 100) / 100,
        margin_pct: gp == null || covered <= 0 ? null : Math.round((gp / covered) * 1000) / 10,
        cost_coverage_pct: revenue > 0 ? Math.round((covered / revenue) * 1000) / 10 : 0,
        d_start: String(win.d_start),
        d_end: String(win.d_end),
    }
    cache.set(cacheKey, { at: Date.now(), value })
    return value
}

async function getSnapshotSummary(): Promise<SummaryRow> {
    const store = globalThis as unknown as { [SUMMARY_CACHE]?: { at: number; value: SummaryRow } }
    const cached = store[SUMMARY_CACHE]
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.value

    const [storeRow] = await q<{ revenue: number; units: number; orders: number; d_start: string; d_end: string }>(
        `SELECT ROUND(SUM(sales), 2) AS revenue,
                ROUND(SUM(qty), 2)   AS units,
                SUM(invoices)        AS orders,
                MIN(d) AS d_start,
                MAX(d) AS d_end
           FROM c_daily_store`,
    )
    const [marginRow] = await q<{ covered_sales: number; cogs: number }>(
        // 只有「采购价低于该 SKU 实际售价」的行才算可信成本：
        // 约 280 个 SKU 的采购价是整箱价当单件价入库（占成本已知销售额 3.9%），
        // 留着会把毛利率从 29.4% 压到 25.0%。详见 backend/scripts/sku-margin.sql。
        `SELECT ROUND(SUM(sales), 2) AS covered_sales,
                ROUND(SUM(qty * unit_cost), 2) AS cogs
           FROM c_sku_margin
          WHERE unit_cost IS NOT NULL
            AND unit_cost > 0
            AND qty > 0
            AND unit_cost < sales / qty`,
    )

    const revenue = Number(storeRow?.revenue ?? 0)
    const covered = Number(marginRow?.covered_sales ?? 0)
    const cogs = Number(marginRow?.cogs ?? 0)
    const gp = covered > 0 ? covered - cogs : null

    const value: SummaryRow = {
        revenue,
        units: Number(storeRow?.units ?? 0),
        orders: Number(storeRow?.orders ?? 0),
        covered_sales: covered,
        cogs,
        gross_profit: gp == null ? null : Math.round(gp * 100) / 100,
        margin_pct: gp == null || covered <= 0 ? null : Math.round((gp / covered) * 1000) / 10,
        cost_coverage_pct: revenue > 0 ? Math.round((covered / revenue) * 1000) / 10 : 0,
        d_start: String(storeRow?.d_start ?? ''),
        d_end: String(storeRow?.d_end ?? ''),
    }
    store[SUMMARY_CACHE] = { at: Date.now(), value }
    return value
}
