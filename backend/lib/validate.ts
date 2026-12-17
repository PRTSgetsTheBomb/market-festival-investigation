// 定义允许的节假日白名单，镜像数据库里的真实数据
// as const 保证这些值是不可变的字面量类型
export const HOLIDAYS = [
  'AFL Grand Final',
  'Anzac Day',
  'Australia Day',
  'Christmas & New Year',
  'Duanwu',
  'Easter',
  'Lunar New Year',
  'Melbourne Cup',
  'Mothers Day',
  'Yuanxiao',
  'Zhongqiu',
] as const

// 定义允许的业务组白名单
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

/** 卖出率：界面传 10–100 的百分数，内部转成 0.10–1.00；不传默认 70% */
export function readSellThrough(raw: string | null): number {
  if (raw == null || raw.trim() === '') return 0.7
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0 || n > 100) {
    throw new HttpError(400, 'sell_through must be a percentage between 1 and 100')
  }
  return Math.min(1, Math.max(0.01, n / 100))
}

export const BASELINES = ['p75', 'recent'] as const
export type Baseline = typeof BASELINES[number]

/** 基线算法：不传默认 recent，只允许白名单内的值 */
export function readBaseline(v: string | null, def: Baseline = 'recent'): Baseline {
    if (v == null || v.trim() === '') return def
    if (!(BASELINES as readonly string[]).includes(v)) {
        throw new HttpError(400, `unknown baseline: ${v}`)
    }
    return v as Baseline
}

/**
 * 服务端默认基线：默认 recent。
 * FORECAST_BASELINE_HOLIDAYS（逗号分隔的节日名，命中即 recent）优先；
 * FORECAST_BASELINE_DEFAULT=p75 时全局回退 p75（其余值保持 recent）。
 */
export function defaultBaseline(holiday: string): Baseline {
    const gray = (process.env.FORECAST_BASELINE_HOLIDAYS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    if (gray.includes(holiday)) return 'recent'
    return (process.env.FORECAST_BASELINE_DEFAULT ?? '').trim() === 'p75' ? 'p75' : 'recent'
}

// 允许查询的年份白名单
export const YEARS = [2023, 2024, 2025, 2026] as const

//// 自定义 HTTP 错误类，方便在 API 路由中统一捕获并返回对应的状态码（如 400）
export class HttpError extends Error {
    status: number
    constructor(status: number, message: string) {
        super(message)
        this.status = status 
    }
}

// 校验并读取 holiday 参数（必填）。如果没传或不在白名单，直接抛出 400 错误
export function readHoliday(v: string | null): string {
    if(!v) throw new HttpError(400, 'Holiday is required')
    if(!(HOLIDAYS as readonly string[]).includes(v)) {
        throw new HttpError(400, `unknown holiday: ${v}`)
    }
    return v
}

// 校验并读取 biz_group 参数（选填）。如果没传返回 undefined，传错了报 400
export function readBizGroup(v: string | null): string | undefined {
    if(!v) return undefined 
    if(!(BIZ_GROUPS as readonly string[]).includes(v)) {
        throw new HttpError(400, `unknown biz_group: ${v}`)
    }
    return v 
}

// 校验并读取 yr 参数（选填）。不仅要能转成数字，还要是整数且在 YEARS 白名单内
export function readYear(v: string | null): number | undefined {
    if(!v) return undefined
    const n = Number(v)
    if(!Number.isInteger(n) || !(YEARS as readonly number[]).includes(n)) {
        throw new HttpError(400, `unknown year: ${v}`)
    }
    return n
}

// 校验并读取 limit 参数（分页用）。默认 20，最大 100。防止恶意请求一次拉取几百万条数据
export function readLimit(v: string | null, def = 20, max = 100): number {
    if(!v) return def
    const n = Number(v)
    if(!Number.isInteger(n) || n < 1 || n > max) {
        throw new HttpError(400, `limit must be 1...${max}`)
    }
    return n
}

/**
 * 备货目标年份：允许超出历史年份，以便预测下一年
 */
const TARGET_YEARS = [2024, 2025, 2026, 2027, 2028] as const
export function readTargetYear(v: string | null, def = 2027): number {
    if(!v) return def
    const n = Number(v)
    if(!Number.isInteger(n) || !(TARGET_YEARS as readonly number[]).includes(n)) {
        throw new HttpError(400, `unknown target year: ${v}`)
    }
    return n
}

// 增长假设：-50% ~ +100%，默认持平（0）
export function readGrowth(v: string | null): number {
    if(!v) return 0
    const n = Number(v)
    if(!Number.isFinite(n) || n < -0.5 || n > 1) {
        throw new HttpError(400, `growth must be between -0.5 and 1`)
    }
    return n
}

// 最小金额阈值：低于该值的 SKU 不进清单
export function readMinAmount(v: string | null, def = 100): number {
    if(!v) return def
    const n = Number(v)
    if(!Number.isFinite(n) || n < 0 || n > 1_000_000) {
        throw new HttpError(400, `min_amount must be 0..1000000`)
    }
    return n
}

// 备货明细的排序字段白名单；hist_YYYY 表示某个历史年度的窗口销量
const SORTS = [
    'code', 'name', 'biz_group', 'quantile', 'order_qty',
    'unit_price', 'cost', 'retail_price', 'revenue', 'gross_profit',
    'margin', 'actual_qty',
] as const
export function readSort(v: string | null, def = 'order_qty'): string {
    if(!v) return def
    if((SORTS as readonly string[]).includes(v)) return v
    const m = /^hist_(\d{4})$/.exec(v)
    if(m) return v
    throw new HttpError(400, `unknown sort: ${v}`)
}

export function readDir(v: string | null, def: 'asc' | 'desc' = 'desc'): 'asc' | 'desc' {
    if(!v) return def
    if(v !== 'asc' && v !== 'desc') throw new HttpError(400, `unknown direction: ${v}`)
    return v
}

// 单品证据状态白名单（c_sku_phase.evidence_status）
export const EVIDENCE_STATUSES = [
    'ok', 'zero_baseline', 'pre_stock', 'price_up', 'manual_price',
    'new_product', 'zero_sales', 'no_data', 'manual_review',
] as const
export function readEvidenceStatus(v: string | null): string | undefined {
    if(!v) return undefined
    if(!(EVIDENCE_STATUSES as readonly string[]).includes(v)) {
        throw new HttpError(400, `unknown evidence status: ${v}`)
    }
    return v
}