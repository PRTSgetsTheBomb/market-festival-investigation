import { WEBPACK_LAYERS } from "next/dist/lib/constants"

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
 * 人工填写的箱规覆盖：`code:unit,code:unit`。
 * 报价表里的箱规有 2.5% 不可用，且与采购历史、QtyDescription 互相矛盾（一致率 16–44%），
 * 所以不做任何推测，只接受人工输入。上限 200 条，避免 URL 过长。
 */
export const PACK_OVERRIDE_MAX = 200

function parsePackCode(code: string): string {
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(code)) {
        throw new HttpError(400, `bad product code: ${code}`)
    }
    return code
}

function parsePackUnit(unit: string | number): number {
    const n = Number(unit)
    if (!Number.isInteger(n) || n < 2 || n > 240) {
        throw new HttpError(400, `pack size must be 2...240`)
    }
    return n
}

/** 单个 SKU 的箱规入参校验，供 PUT / DELETE 使用 */
export function readPackCode(v: string | null): string {
    if (!v) throw new HttpError(400, 'code is required')
    return parsePackCode(v)
}

export function readPackUnit(v: string | null): number {
    if (!v) throw new HttpError(400, 'unit is required')
    return parsePackUnit(v)
}

export function readPackOverrides(v: string | null): Map<string, number> {
    const out = new Map<string, number>()
    if (!v) return out
    const pairs = v.split(',')
    if (pairs.length > PACK_OVERRIDE_MAX) {
        throw new HttpError(400, `too many pack overrides (max ${PACK_OVERRIDE_MAX})`)
    }
    for (const pair of pairs) {
        const [code, unit, ...rest] = pair.split(':')
        if (!code || !unit || rest.length > 0) {
            throw new HttpError(400, `bad pack override: ${pair}`)
        }
        out.set(parsePackCode(code), parsePackUnit(unit))
    }
    return out
}

// 备货目标年份：允许超出历史年份，以便预测下一年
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
    'code', 'name', 'biz_group', 'quantile', 'order_qty', 'pack_unit',
    'packs', 'unit_price', 'cost', 'retail_price', 'revenue', 'gross_profit',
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