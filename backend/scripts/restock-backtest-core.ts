export const MODELS = ['production', 'lastYear', 'p50', 'recent'] as const
export type Model = typeof MODELS[number]
export const PLACEHOLDER = '291874'
const DAY = 86_400_000

export function shift(date: string, days: number): string {
    return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10)
}

export function dates(start: string, end: string): string[] {
    const result: string[] = []
    for (let d = start; d <= end; d = shift(d, 1)) result.push(d)
    return result
}

export function weekday(date: string): number {
    return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export const CLEAN_DAYS = 28
export const MAX_BACKSHIFT = 56
export const MAJOR_HOLIDAYS = ['Lunar New Year', 'Zhongqiu', 'Christmas & New Year'] as const
export const AVOIDANCE_MODES = ['majorOnly', 'allEvents'] as const

export interface CalendarRange {
    holiday: string
    start: string
    end: string
}

export type BaselineSelection = {
    source: 'current' | 'prior_year' | 'unavailable'
    start: string | null
    end: string | null
    backshift: number | null
    blockingHolidays: string[]
    fallbackBlockingHolidays: string[]
    fallbackCovered: boolean
}

export function selectCleanBaseline(cutoff: string, priorCutoff: string, blocked: CalendarRange[], available: ReadonlySet<string>): BaselineSelection {
    const overlaps = (start: string, end: string) => [...new Set(blocked.filter(w => w.start <= end && w.end >= start).map(w => w.holiday))].sort()
    const availableRange = (start: string, end: string) => dates(start, end).every(d => available.has(d))
    const initialStart = shift(cutoff, -CLEAN_DAYS), initialEnd = shift(cutoff, -1)
    const fallbackStart = shift(priorCutoff, -CLEAN_DAYS), fallbackEnd = shift(priorCutoff, -1)
    const base = { blockingHolidays: overlaps(initialStart, initialEnd),
        fallbackBlockingHolidays: overlaps(fallbackStart, fallbackEnd), fallbackCovered: availableRange(fallbackStart, fallbackEnd) }
    for (let backshift = 0; backshift <= MAX_BACKSHIFT; backshift++) {
        const start = shift(initialStart, -backshift), end = shift(initialEnd, -backshift)
        if (!overlaps(start, end).length && availableRange(start, end)) return { ...base, source: 'current', start, end, backshift }
    }
    if (base.fallbackCovered && !base.fallbackBlockingHolidays.length) {
        return { ...base, source: 'prior_year', start: fallbackStart, end: fallbackEnd, backshift: null }
    }
    return { ...base, source: 'unavailable', start: null, end: null, backshift: null }
}

export interface Product {
    name: string | null
    group: string
    price: number | null
    retail: number | null
}

export interface Lift {
    years: number
    good: number
    average: number | null
}

export function significant(lift: Lift | undefined, years: number): boolean {
    return !!lift && lift.years >= years && lift.good >= 1 && (lift.average ?? 0) >= 1.2
}

export function percentile(values: number[], p: number): number {
    if (values.length === 0) throw new Error('Percentile requires at least one window')
    const sorted = [...values].sort((a, b) => a - b)
    const pos = (sorted.length - 1) * p
    const lo = Math.floor(pos), hi = Math.ceil(pos)
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export function productionPercentile(product: Product | undefined): number {
    if (product?.group === 'Fresh & Frozen' || product?.group === 'Bakery & Festive') return 0.5
    return /MOONCAKE|GIFT|HAMPER|선물|礼盒/i.test(product?.name ?? '') ? 0.9 : 0.75
}

export function recentBase(salesByWeekday: number[], observedByWeekday: number[], targetByWeekday: number[]): number {
    return Math.max(0, targetByWeekday.reduce((sum, n, dow) => {
        if (n === 0) return sum
        if (!observedByWeekday[dow]) throw new Error(`No recent observation for weekday ${dow}`)
        return sum + n * (salesByWeekday[dow] ?? 0) / observedByWeekday[dow]
    }, 0))
}

type Screen = 'placeholder' | 'no_historical_sales' | 'not_significant' | 'no_last_year_sales' | null
export function screen(code: string, history: number[], seasonal: boolean): Screen {
    if (code === PLACEHOLDER) return 'placeholder'
    if (!history.some(q => q > 0)) return 'no_historical_sales'
    if (!seasonal) return 'not_significant'
    if (history[history.length - 1] <= 0) return 'no_last_year_sales'
    return null
}

export function stage(base: number, growth: number, product: Product | undefined, minAmount: number, exclusion: Screen) {
    const predicted = base * (1 + growth)
    const rounded = Math.ceil(predicted)
    const price = product?.price ?? null
    const retail = product?.retail ?? null
    // Keep the same currency rounding and above-retail fallback as forecast.ts.
    const amount = price == null ? null : retail != null && retail > 0 && price > retail
        ? rounded * price : Math.round(rounded * price * 100) / 100
    const reason = exclusion ?? (rounded < 1 ? 'zero_quantity' : amount == null ? 'no_purchase_price'
        : amount < minAmount ? 'below_min_amount' : null)
    return { base, predicted, rounded, order: reason == null ? rounded : 0, reason }
}

export function labels(history: number[], recent: number, group: string) {
    const positives = history.filter(q => q > 0)
    const mean = history.reduce((sum, q) => sum + q, 0) / history.length
    const max = Math.max(...history)
    const rest = history.filter((_, i) => i !== history.indexOf(max))
    const ref = rest.length ? percentile(rest, 0.5) : 0
    return {
        category: group,
        historyVolume: mean === 0 ? 'zero' : mean < 30 ? 'under_30' : mean < 200 ? '30_to_199' : '200_plus',
        volatility: positives.length < 2 ? 'insufficient' : max >= 30 && max / Math.min(...positives) >= 2 ? 'volatile' : 'not_flagged',
        lifecycleProxy: positives.length === history.length ? 'all_history_windows' : positives.length > 0
            ? 'some_history_windows' : recent > 0 ? 'recent_only' : 'actual_only',
        outlier: history.length >= 3 && ref > 0 && max > 3 * ref,
    }
}

export interface Totals {
    rows: number
    suggestedRows: number
    missedPositiveRows: number
    suggestedZeroActualRows: number
    suggested: number
    actual: number
    over: number
    under: number
}

export function empty(): Totals {
    return { rows: 0, suggestedRows: 0, missedPositiveRows: 0, suggestedZeroActualRows: 0, suggested: 0, actual: 0, over: 0, under: 0 }
}

export function add(t: Totals, p: number, a: number): void {
    t.rows++
    t.suggestedRows += Number(p > 0)
    t.missedPositiveRows += Number(p === 0 && a > 0)
    t.suggestedZeroActualRows += Number(p > 0 && a === 0)
    t.suggested += p
    t.actual += a
    t.over += Math.max(0, p - a)
    t.under += Math.max(0, a - p)
}

export function merge(items: Totals[]): Totals {
    const t = empty()
    for (const item of items) for (const k of Object.keys(t) as (keyof Totals)[]) t[k] += item[k]
    return t
}

export function metrics(t: Totals) {
    const ratio = (n: number) => t.actual > 0 ? 100 * n / t.actual : null
    return { ...t, absolute: t.over + t.under, net: t.suggested - t.actual, wape: ratio(t.over + t.under),
        totalError: ratio(Math.abs(t.suggested - t.actual)), signedBias: ratio(t.suggested - t.actual),
        overPct: ratio(t.over), underPct: ratio(t.under) }
}
