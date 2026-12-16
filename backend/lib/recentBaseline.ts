import { StringMappingType } from "typescript"

const DAY = 86_400_000

/** 日期加减：YYYY-MM-DD 字符串，按 UTC 解析，避免本地时区把日期推错一天 */
export function shift(date: string, days: number): string {
    return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10)
}

export function dates(start: string, end: string): string[] {
    const result: string[] = []
    for (let d = start; d <= end; d = shift(d, 1)) result.push(d)
    return result
}

/** 0 = Sunday … 6 = Saturday，对应 SQL 的 DAYOFWEEK(d) - 1 */
export function weekday(date: string): number {
    return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export const RECENT_DAYS = 56

export interface RecentWindow {
    start: string
    end: string
    /** 含首尾，共 days 天 */
    allDays: string[]
}

/** cutoff 之前的 N 天：end = cutoff - 1，start = cutoff - N */
export function recentWindow(cutoff: string, days = RECENT_DAYS): RecentWindow {
    const end = shift(cutoff, -1)
    const start = shift(cutoff, -days)
    return { start, end, allDays: dates(start, end) }
}

/** 统计 0..6 每个星期几在 days 里出现几次（零销量日也要算进来） */
export function weekdayCounts(days: string[]): number[] {
    const out = Array(7).fill(0) as number[]
    for (const d of days) out[weekday(d)]++
    return out
}

export function recentBase(salesByWeekday: number[], observedByWeekday: number[], targetByWeekday: number[]): number {
    return Math.max(0, targetByWeekday.reduce((sum, n, dow) => {
        if (n === 0) return sum
        if (!observedByWeekday[dow]) throw new Error(`No recent observation for weekday ${dow}`)
        return sum + n * (salesByWeekday[dow] ?? 0) / observedByWeekday[dow]
    }, 0))
}

export type RecentFallback = 'recent_before_snapshot' | 'recent_calendar_gap' | 'recent_weekday_gap'

/** 返回 null 表示窗口可用；否则返回第一个不满足的原因 */
export function recentFailureReason(input: {
    start: string
    allDays: string[]
    covered: ReadonlySet<string>
    observedByWeekday: number[]
    historyStart: string
}): RecentFallback | null {
    if (input.start < input.historyStart) return 'recent_before_snapshot'
    if (!input.allDays.every((d) => input.covered.has(d))) return 'recent_calendar_gap'
    if (input.observedByWeekday.some((n) => n === 0)) return 'recent_weekday_gap'
    return null;
}