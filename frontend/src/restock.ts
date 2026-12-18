import type { Baseline, ForecastMeta, ForecastRow } from './api'

export interface Forecast {
    rows: ForecastRow[]
    meta: ForecastMeta
}

export interface Draft {
    stock?: number
    regular_cover_qty?: number
    price?: number
    quantity?: number
    confirmed?: boolean
    skipped?: boolean
    source?: string
}

export const basisName = (basis: Baseline) => basis === 'recent' ? 'Recent sales · 56 days' : 'Historical holiday sales'
export const cents = (amount: number) => Math.round(amount * 100) / 100
export const currency = (amount: number | null) => amount == null ? '—' : amount.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' })
export const sum = <T,>(items: T[], field: (item: T) => number | null) => cents(items.reduce((total, item) => total + (field(item) ?? 0), 0))
export const isRecent = ({ meta, rows }: Forecast) => meta.baseline?.method === 'recent' && meta.baseline.window_days === 56 && !meta.baseline.fallback && rows.every(r => r.method === 'recent')

// Only price facts reset a draft: method / forecast changes must keep the shared
// draft (stock, regular cover, quantity, confirmed/skipped) when switching recent ↔ p75.
export function line(row: ForecastRow, other: ForecastRow | undefined, saved: Draft | undefined, sellThrough: number) {
    const source = JSON.stringify([row.unit_price, row.price_check, row.retail_price])
    const edit: Draft = saved && (saved.source === source || saved.source == null) ? { ...saved, source } : { source }
    const stock = edit.stock ?? 0
    const stockAssumed = edit.stock == null
    const demand = row.order_qty
    const baseline = row.baseline_qty ?? demand
    const increment = row.holiday_increment_qty ?? 0
    const normalBaseline = row.normal_baseline_qty ?? null
    const belowNormal = row.below_normal_baseline ?? false
    const regularCover = edit.regular_cover_qty ?? 0
    const suggestion = Math.max(0, demand - stock - regularCover)
    const net = suggestion
    const original = row.price_check === 'ok' ? row.unit_price : null
    const raw = edit.price ?? original
    const price = raw != null && raw > 0 && (row.retail_price == null || raw <= row.retail_price) ? raw : null
    const quantity = edit.skipped ? 0 : edit.quantity ?? suggestion
    const units = quantity
    const cost = price == null ? null : cents(units * price)
    // Match the API's per-SKU rounding, including half-unit boundaries.
    const sold = Math.round(units * (sellThrough / 100))
    const leftover = units - sold
    const balance = price == null ? null : cents(leftover * price)
    const sales = row.retail_price == null || price == null ? null : cents(sold * row.retail_price)
    const profit = sales == null || price == null ? null : cents(sales - cents(sold * price))
    const delta = other ? other.order_qty - demand : null
    const impact = delta == null || price == null ? null : cents(Math.abs(delta) * price)
    const gap = other != null && impact != null && impact >= 100 && Math.abs(delta!) >= Math.max(demand, other.order_qty) * 0.25
    const volatile = row.volatile || row.outlier || row.hist.length < 2
    const canConfirm = !edit.skipped && price != null && quantity > 0
    const confirmed = canConfirm && !!edit.confirmed
    const pending = !edit.skipped && !confirmed
    const status = edit.skipped ? 'Skipped' : confirmed ? 'Confirmed' : units === 0 ? 'No order' : price == null ? 'Check price' : gap ? 'Large gap' : volatile ? 'Check history' : 'Ready'
    const rank = edit.skipped ? 6 : confirmed ? 5 : units === 0 ? 4 : price == null ? 0 : gap ? 1 : volatile ? 2 : 3
    return { row, other, edit, stock, stockAssumed, demand, baseline, increment, normalBaseline, belowNormal, regularCover, suggestion, net, price, quantity, units, cost, sold, leftover, balance, sales, profit, delta, impact, gap, volatile, canConfirm, confirmed, pending, status, rank }
}
export type Line = ReturnType<typeof line>

export function summary(lines: Line[]) {
    const priced = lines.filter(l => l.cost != null && !l.edit.skipped)
    const comparable = priced.filter(l => l.sales != null)
    return {
        units: sum(lines, l => l.units), cost: sum(priced, l => l.cost), balance: sum(priced, l => l.balance),
        sales: sum(comparable, l => l.sales), profit: sum(comparable, l => l.profit),
        cash: cents(sum(comparable, l => l.sales) - sum(comparable, l => l.cost)),
        regular: sum(lines, l => l.baseline), increment: sum(lines, l => l.increment),
        regularCover: sum(lines, l => l.regularCover),
        belowNormal: lines.filter(l => !l.edit.skipped && l.belowNormal).length,
        unpriced: lines.filter(l => !l.edit.skipped && l.price == null).length,
        assumed: lines.filter(l => !l.edit.skipped && l.stockAssumed).length,
        comparable: comparable.length, priced: priced.length,
    }
}

export function csv(lines: Line[], meta: ForecastMeta, basis: Baseline, rate: number, confirmedOnly: boolean) {
    const escape = (value: unknown) => {
        const text = typeof value === 'string' && /^[\s]*[=+@-]/.test(value) ? `'${value}` : String(value ?? '')
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }
    const years = meta.history_years ?? []
    const header = ['holiday', 'target_year', 'baseline', 'baseline_end', 'status', 'product_code', 'name', 'biz_group', 'category',
        ...years.map(y => `qty_${y}`), 'method', 'forecast_units', 'alternate_units', 'available_including_incoming', 'suggested_units',
        'order_qty', 'unit_price', 'planning_cost', 'retail_price', 'sell_through_pct', 'sold_qty', 'leftover_qty', 'leftover_cost', 'sales', 'gross_profit', 'stock_source',
        'evidence_status', 'qty_before', 'qty_during', 'qty_after', 'sales_before', 'sales_during', 'sales_after', 'base_qty_per_day', 'base_sales_per_day', 'qty_uplift', 'qty_ratio',
        'regular_demand', 'holiday_increment', 'normal_baseline_units', 'below_normal_baseline', 'regular_replenishment_cover', 'net_replenish_units']
    const rows = lines.filter(l => !confirmedOnly || l.confirmed).map(l => {
        const r = l.row
        return [meta.holiday, meta.target_yr, basis, basis === 'recent' ? meta.baseline?.recent_end : '', l.status, r.product_code, r.name, r.biz_group, r.category,
            ...years.map(y => r.hist.find(h => h.yr === y)?.qty), r.method, l.demand, l.other?.order_qty, l.stock, l.suggestion,
            l.quantity, l.price, l.cost, r.retail_price, rate, l.sold, l.leftover, l.balance, l.sales, l.profit,
            l.stockAssumed ? 'assumed_zero' : 'manual',
            r.evidence_status ?? '', r.qty_before ?? '', r.qty_during ?? '', r.qty_after ?? '',
            r.sales_before ?? '', r.sales_during ?? '', r.sales_after ?? '',
            r.base_qty_per_day ?? '', r.base_sales_per_day ?? '', r.qty_uplift ?? '', r.qty_ratio ?? '',
            l.baseline, l.increment, l.normalBaseline ?? '', l.belowNormal ? 'yes' : 'no', l.regularCover, l.net].map(escape).join(',')
    })
    return [header.join(','), ...rows].join('\r\n')
}
