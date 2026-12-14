export interface TrendRow {
    d: string
    day_offset: number
    holiday_phase: 'before' | 'during' | 'after'
    /** 节日的 yr（事件所在年），跨年窗口不会混在一起 */
    yr: number
    biz_group?: string
    sales: number
    qty: number
}

export interface ComparisonRow {
    biz_group: string
    days: number
    sales_day: number
    expect_day: number
    idx: number
}

export interface TopProductRow {
    product_code: string
    name: string | null
    category: string
    during_sales: number
    expect_sales: number
    uplift: number
    ratio: number | null 
    flag: string
    /** product.ImageLoadPath 原样透传（/images/<uuid>_blob），没有图为 null */
    image_path: string | null
}

/** 图片服务器地址：库里只存 product.ImageLoadPath 的相对路径，文件不在数据库里。
 *  主机写在 frontend/.env.local 的 VITE_IMAGE_BASE（已被 .gitignore 排除），
 *  与 RestockCards 用同一套约定；内网地址不进代码库，也不进打包产物。 */
const IMAGE_BASE = ((import.meta.env.VITE_IMAGE_BASE as string | undefined) ?? '').replace(/\/+$/, '')

/** 相对路径拼成完整图片地址；没有路径或没配 IMAGE_BASE 时返回 null，调用方据此不渲染 img */
export function imageUrl(path: string | null | undefined): string | null {
    return path && IMAGE_BASE ? `${IMAGE_BASE}${path}` : null
}

export interface YoyRow {
    yr: number
    day_offset: number
    d: string
    sales: number 
    qty: number 
}

export interface BaselineRow {
    yr: number
    base: number
    days: number
}

export interface ApiResult<T> {
    data: T[]
    meta: Record<string, unknown>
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
    sold_qty: number
    leftover_qty: number
    leftover_cost: number | null
    sell_through: number
    gross_profit: number | null
    margin: number | null
    price_check: 'ok' | 'fixed' | 'unverified'
    pack_source: 'quote' | 'manual' | 'none'
    /** POS 图片相对路径（/images/<guid>_blob）；文件不在数据库里，配 VITE_IMAGE_BASE 才能加载 */
    image: string | null
    confidence: 'high' | 'low'
    /** base_qty 的来源：分位 or 最近一年 */
    method: 'quantile' | 'last_year'
    /** 历史窗口销量最高 / 最低 ≥ 2 倍 */
    volatile: boolean
    outlier: boolean
    actual_qty: number | null
}

export interface ForecastGroup {
    biz_group: string
    skus: number
    order_qty: number
    cost: number
    revenue: number
    gross_profit: number
}

export interface ForecastBacktest {
    compared_skus: number
    order_total_qty: number
    actual_total_qty: number
    shortage_skus: number
    overstock_skus: number
    shortage_rate: number
    overstock_rate: number
    qty_ratio: number
}

export interface ForecastMeta {
    holiday: string
    target_yr: number
    supported: boolean
    reason?: string
    window?: {
        d_start: string
        d_end: string
        d_window_start: string
        d_window_end: string
        lead_days: number
        trail_days: number
        /** 锚点日期是按规律推的（AFL 决赛日由联盟公布），不是官方日期 */
        estimated?: boolean
    }
    history_years?: number[]
    params?: { growth: number; min_amount: number; limit: number; sell_through?: number }
    totals?: {
        skus: number
        groups: number
        order_qty: number
        packs: number
        cost: number
        revenue: number
        revenue_if_sold_out: number
        leftover_qty: number
        leftover_cost: number
        sell_through: number
        gross_profit: number
        margin_pct: number | null
        profit_known_skus: number
        cost_known_skus: number
        cost_unverified_skus: number
        without_pack: number
        manual_pack: number
        no_pack_cost: number
    }
    profit_basis?: string
    groups?: ForecastGroup[]
    backtest?: ForecastBacktest | null
    insights?: ForecastInsight[]
    excluded?: {
        not_significant: number
        not_sold_last_year: number
        no_purchase_price: number
        below_min_amount: number
    }
}

export interface ForecastInsight {
    tone: 'good' | 'info' | 'warn'
    title: string
    body: string
}

export const HOLIDAYS = [
    'Easter',
    'Zhongqiu',
    'Lunar New Year',
    'Christmas & New Year',
    'AFL Grand Final',
    'Duanwu',
    'Yuanxiao',
    'Australia Day',
    'Anzac Day',
    'Melbourne Cup',
    'Mothers Day',
] as const

export const YEARS = [2023, 2024, 2025, 2026] as const

export const BIZ_GROUPS = [
    'Asian Grocery',
    'Baby',
    'Bakery & Festive',
    'Fresh & Frozen',
    'Health & Supplements',
    'Household',
    'In-store Food & Wholesale',
    'Manual Price',
    'Personal Care',
    'Snacks Drinks Liquor',
] as const

async function get<T>(
    path: string,
    params: Record<string, string | number | undefined>,
): Promise<ApiResult<T>> {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') qs.set(k, String(v))
    }
    const res = await fetch(`/api${path}?${qs.toString()}`)
    const body = await res.json().catch(() => null)
    if (!res.ok) {
        const msg =
            body && typeof body === 'object' && 'error' in body
                ? String((body as { error: unknown }).error)
                : `HTTP ${res.status}`
        throw new Error(msg)
    }
    return body as ApiResult<T>
}

async function send<T>(
    method: 'PUT' | 'DELETE',
    path: string,
    params: Record<string, string | number | undefined>,
): Promise<T> {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') qs.set(k, String(v))
    }
    const res = await fetch(`/api${path}?${qs.toString()}`, { method })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
        const msg =
            body && typeof body === 'object' && 'error' in body
                ? String((body as { error: unknown }).error)
                : `HTTP ${res.status}`
        throw new Error(msg)
    }
    return body as T
}

export interface PackOverrideRow {
    product_code: string
    pack_unit: number
    note: string | null
    updated_at: string
}

export interface SummaryRow {
    revenue: number
    units: number
    orders: number
    covered_sales: number
    cogs: number
    gross_profit: number | null
    margin_pct: number | null
    cost_coverage_pct: number
    d_start: string
    d_end: string
}

/** /api/top-products 的 meta.totals：同一批 SKU 的增量合计 */
export interface UpliftTotals {
    skus: number
    skus_up: number
    skus_down: number
    net_uplift: number
}

export const api = {
    /** 不传参数 = 整个快照期的全店汇总；传 holiday+yr（可加 biz_group）= 该节日窗口汇总 */
    summary: (holiday?: string, yr?: number, bizGroup?: string) =>
        get<SummaryRow>('/summary', { holiday, yr, biz_group: bizGroup }),
    yoy: (holiday: string, bizGroup?: string) =>
        get<YoyRow>('/yoy', { holiday, biz_group: bizGroup }),

    trend: (holiday: string, bizGroup?: string, yr?: number) =>
        get<TrendRow>('/trend', { holiday, biz_group: bizGroup, yr }),

    baseline: (holiday: string, bizGroup?: string) =>
        get<BaselineRow>('/baseline', { holiday, biz_group: bizGroup }),

    comparison: (holiday: string, yr?: number) =>
        get<ComparisonRow>('/comparison', { holiday, yr }),

    topProducts: (holiday: string, yr: number, limit = 20, dir: 'asc' | 'desc' = 'desc', minDuring = 0, bizGroup?: string) =>
        get<TopProductRow>('/top-products', {
            holiday,
            yr,
            limit,
            dir,
            // 0 表示不设门槛，别把 min_during=0 发过去，省得后端当成显式条件
            min_during: minDuring > 0 ? minDuring : undefined,
            biz_group: bizGroup,
        }),

    forecast: (
        holiday: string,
        targetYr: number,
        growth: number,
        minAmount: number,
        /** 预计卖出百分比 1–100，默认 70 */
        sellThrough = 70,
        limit = 100,
        sort = 'order_qty',
        dir: 'asc' | 'desc' = 'desc',
        bizGroup?: string,
        packOverrides?: Record<string, number>,
        /** true = 不按 limit 截断，导出 CSV 用 */
        all = false,
    ) => {
        const pack = packOverrides
            ? Object.entries(packOverrides)
                  .map(([code, unit]) => `${code}:${unit}`)
                  .join(',')
            : undefined
        return get<ForecastRow>('/forecast', {
            holiday,
            target_yr: targetYr,
            growth,
            min_amount: minAmount,
            sell_through: sellThrough,
            limit,
            sort,
            dir,
            biz_group: bizGroup,
            pack: pack || undefined,
            all: all ? 1 : undefined,
        })
    },

    /** 人工箱规存在数据库里（c_pack_override），对所有节假日、所有浏览器生效 */
    packOverrides: {
        list: () => get<PackOverrideRow>('/pack-override', {}),
        set: (code: string, unit: number) =>
            send<{ data: PackOverrideRow }>('PUT', '/pack-override', { code, unit }),
        remove: (code: string) =>
            send<{ data: { product_code: string; removed: boolean } }>('DELETE', '/pack-override', { code }),
    },
}