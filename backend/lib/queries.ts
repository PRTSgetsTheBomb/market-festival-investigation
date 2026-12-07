import { q, run } from './db'
import type { BaselineRow, ComparisonRow, PackOverrideRow, TopProductRow, TrendRow, YoyRow } from './types'

// 定义常用表名，方便统一修改
const CAL = 'c_calendar'
const GRP = 'c_daily_group'
const PACK_OVERRIDE = 'c_pack_override'

/** 获取节假日窗口内的每日趋势数据（按 biz_group 过滤可选） */
export async function getTrend(holiday: string, bizGroup?: string): Promise<TrendRow[]> {
    if(bizGroup) {
        return q<TrendRow> (
            `SELECT c.d, c.day_offset, c.holiday_phase, g.biz_group,
                    ROUND(g.sales, 2) AS sales, ROUND(g.qty, 2) AS qty
                FROM ${CAL} c
                JOIN ${GRP} g ON g.d = c.d
            WHERE c.holiday = ? AND g.biz_group = ?
            ORDER BY c.day_offset`,
            [holiday, bizGroup],
        )
    }
    // 未指定业务组，查询全店大盘数据（c_daily_group 每天有多个业务组，需 SUM 汇总）
    return q<TrendRow> (
        `SELECT c.d, c.day_offset, c.holiday_phase, 
            ROUND(SUM(g.sales), 2) AS sales, ROUND(SUM(g.qty), 2) AS qty
            FROM ${CAL} c
            JOIN ${GRP} g ON g.d = c.d
        WHERE c.holiday = ?
        GROUP BY c.d, c.day_offset, c.holiday_phase
        ORDER BY c.day_offset`,
        [holiday],
    )
}

/** 获取按星期几调整后的对比指数 */
export async function getComparison(holiday: string, yr?: number): Promise<ComparisonRow[]> {
    const params: unknown[] = [holiday]
    let where = 'holiday = ?'
    if(yr) {
        // 动态拼接年份条件
        where += ' AND yr = ?'
        params.push(yr)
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

/** 获取节假日期间销量增长最多的商品明细 */
export async function getTopProducts(holiday: string, yr: number, limit: number): Promise<TopProductRow[]> {
    return q<TopProductRow> (
        // 分类用 c_category_map 映射成和 c_daily_group 同一套 biz_group，
        // 这样 Top products 的 category 能和 Category index 的柱子对上；
        // 291874（SPECIAL PRICE $1）挂在 12.NO PRICE 下，按 c_daily_group 的规则单独算作 Manual Price
        `SELECT l.product_code, 
                COALESCE(NULLIF(p.ChineseName, ''), NULLIF(p.KoreanName, ''), p.Description) AS name,
                CASE WHEN l.product_code = '291874' THEN 'Manual Price'
                     ELSE COALESCE(m.biz_group, 'Uncategorised') END AS category,
                ROUND(l.during_sales, 2) AS during_sales,
                ROUND(l.expect_sales, 2) AS expect_sales,
                ROUND(l.uplift, 2) AS uplift,
                l.ratio,
                l.flag
        FROM c_sku_lift l
        LEFT JOIN product p ON p.ProductCode = l.product_code
        LEFT JOIN c_category_map m ON m.category_name = p.CategoryName
        WHERE l.holiday = ? AND l.yr = ?
        ORDER BY l.uplift DESC
        LIMIT ?`,
        [holiday, yr, limit],
    )
}

/** 获取同比（YoY）曲线。如果传了 bizGroup，则实时聚合；否则读现成的视图。 */
export async function getYoy(holiday: string, bizGroup?: string): Promise<YoyRow[]> {
    if(!bizGroup) {
        return q<YoyRow> (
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
    }
    // 传了业务组，实时 JOIN 计算每天的均值
    return q<YoyRow> (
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
   人工箱规：c_pack_override
   表很小（几十到几百行），不做缓存，写完后下一次请求立刻生效
   ------------------------------------------------------------------ */

export async function listPackOverrides(): Promise<PackOverrideRow[]> {
    return q<PackOverrideRow> (
        `SELECT product_code, pack_unit, note, updated_at
        FROM ${PACK_OVERRIDE}
        ORDER BY updated_at DESC`,
    )
}

/** 供 forecast 内部使用：只要 code → unit 的映射。表还没建时降级为空，不影响预测本身 */
export async function loadPackOverrideMap(): Promise<Map<string, number>> {
    try {
        const rows = await q<{ product_code: string; pack_unit: number }> (
            `SELECT product_code, pack_unit FROM ${PACK_OVERRIDE}`,
        )
        return new Map(rows.map((r) => [r.product_code, Number(r.pack_unit)]))
    } catch (err) {
        if ((err as { code?: string }).code === 'ER_NO_SUCH_TABLE') return new Map()
        throw err
    }
}

export async function upsertPackOverride(
    productCode: string,
    packUnit: number,
    note?: string | null,
): Promise<void> {
    await run(
        `INSERT INTO ${PACK_OVERRIDE} (product_code, pack_unit, note)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE pack_unit = VALUES(pack_unit), note = VALUES(note)`,
        [productCode, packUnit, note ?? null],
    )
}

export async function deletePackOverride(productCode: string): Promise<number> {
    return run(`DELETE FROM ${PACK_OVERRIDE} WHERE product_code = ?`, [productCode])
}
export interface SummaryRow {
    revenue: number
    units: number
    orders: number
    gross_profit: number | null
    d_start: string
    d_end: string
}

/**
 * 快照期内的门店级汇总，全部来自 c_daily_store（8.5 万行，很快）。
 * 不做「客户数」：`invoice_head.CustomerCode` 里 59% 的发票指向占位码 000001
 * （customer 表里叫 POINTOFSALES），按它去重数出来的是「会员 ID 数」而不是顾客数，
 * 而本任务看的是商品销量，所以这一格直接不出。
 * 毛利没有来源：invoice_head.TotalCost 与 invoice_item.UnitCost 全为 NULL。
 */
const SUMMARY_CACHE = Symbol.for('market.summary')

export async function getSummary(): Promise<SummaryRow> {
    const store = globalThis as unknown as { [SUMMARY_CACHE]?: { at: number; value: SummaryRow } }
    const cached = store[SUMMARY_CACHE]
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.value

    const rows = await q<SummaryRow>(
        `SELECT ROUND(SUM(sales), 2) AS revenue,
                ROUND(SUM(qty), 2)   AS units,
                SUM(invoices)        AS orders,
                MIN(d) AS d_start,
                MAX(d) AS d_end
           FROM c_daily_store`,
    )
    const r = rows[0]
    const value: SummaryRow = {
        revenue: Number(r?.revenue ?? 0),
        units: Number(r?.units ?? 0),
        orders: Number(r?.orders ?? 0),
        gross_profit: null,
        d_start: String(r?.d_start ?? ""),
        d_end: String(r?.d_end ?? ""),
    }
    store[SUMMARY_CACHE] = { at: Date.now(), value }
    return value
}
