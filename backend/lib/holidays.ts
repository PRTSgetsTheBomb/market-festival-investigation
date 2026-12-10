import { Lunar } from 'lunar-typescript'

/**
 * 节日锚点解析：只负责"这个节日在某年是哪几天"。
 * 与 c_event 的 d_start / d_end 口径一致（Easter = 耶稣受难日..复活节周一，
 * Christmas & New Year = 12-24..次年 01-01），窗口前后再按 lead/trail 扩展。
 */
export interface EventDates {
    d_start: string // YYYY-MM-DD
    d_end: string
    /** 日期是按规律推的，不是官方公布的（目前只有 AFL 决赛日） */
    estimated?: boolean
}

type Rule =
    | { kind: 'lunar'; month: number; day: number }
    | { kind: 'fixed'; month: number; day: number }
    | { kind: 'nthWeekday'; month: number; weekday: number; nth: number }
    | { kind: 'lastWeekday'; month: number; weekday: number }
    | { kind: 'observedMonday'; month: number; day: number }
    | { kind: 'easter' }
    | { kind: 'christmas' }

/** weekday: 0 = Sunday. nth: 第几个（1-based）。 */
const RULES: Record<string, Rule> = {
    'Lunar New Year': { kind: 'lunar', month: 1, day: 1 },
    Yuanxiao: { kind: 'lunar', month: 1, day: 15 },
    Duanwu: { kind: 'lunar', month: 5, day: 5 },
    Zhongqiu: { kind: 'lunar', month: 8, day: 15 },
    'Australia Day': { kind: 'observedMonday', month: 1, day: 26 },
    'Anzac Day': { kind: 'fixed', month: 4, day: 25 },
    'Mothers Day': { kind: 'nthWeekday', month: 5, weekday: 0, nth: 2 },
    'Melbourne Cup': { kind: 'nthWeekday', month: 11, weekday: 2, nth: 1 },
    // 决赛日由联盟每年公布，没有法定规则；但 c_event 里 2023–2026 都是「9 月最后一个星期五」，
    // 就按这个规律推，并在窗口上标 estimated——没有规则也不该让整个预测不可用，
    // 历史各年的真实日期都在 c_event 里，预测本身只用相对天数
    'AFL Grand Final': { kind: 'lastWeekday', month: 9, weekday: 5 },
    Easter: { kind: 'easter' },
    'Christmas & New Year': { kind: 'christmas' },
}

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const toIso = (dt: Date) => iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
const addDays = (y: number, m: number, d: number, delta: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d))
    dt.setUTCDate(dt.getUTCDate() + delta)
    return dt
}

/** Anonymous Gregorian algorithm (Meeus/Jones/Butcher)：复活节周日。 */
function easterSunday(year: number): Date {
    const a = year % 19
    const b = Math.floor(year / 100)
    const c = year % 100
    const d = Math.floor(b / 4)
    const e = b % 4
    const f = Math.floor((b + 8) / 25)
    const g = Math.floor((b - f + 1) / 3)
    const h = (19 * a + b - d - g + 15) % 30
    const i = Math.floor(c / 4)
    const k = c % 4
    const l = (32 + 2 * e + 2 * i - h - k) % 7
    const m = Math.floor((a + 11 * h + 22 * l) / 451)
    const month = Math.floor((h + l - 7 * m + 114) / 31)
    const day = ((h + l - 7 * m + 114) % 31) + 1
    return new Date(Date.UTC(year, month - 1, day))
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): Date {
    const first = new Date(Date.UTC(year, month - 1, 1))
    const shift = (weekday - first.getUTCDay() + 7) % 7
    return addDays(year, month, 1 + shift + (nth - 1) * 7, 0)
}

/** 某月最后一个指定星期几（9 月最后一个星期五 = AFL 决赛日的常见位置）。 */
function lastWeekdayOfMonth(year: number, month: number, weekday: number): Date {
    // month 传 1-based，这里用「下个月第 0 天」拿到本月最后一天
    const last = new Date(Date.UTC(year, month, 0))
    const back = (last.getUTCDay() - weekday + 7) % 7
    return addDays(year, month, last.getUTCDate() - back, 0)
}

/** 解析节日的锚点日期；未知节日返回 null。 */
export function resolveEvent(holiday: string, year: number): EventDates | null {
    const rule = RULES[holiday]
    if (!rule) return null

    switch (rule.kind) {
        case 'lunar': {
            const solar = Lunar.fromYmd(year, rule.month, rule.day).getSolar()
            return { d_start: iso(solar.getYear(), solar.getMonth(), solar.getDay()), d_end: iso(solar.getYear(), solar.getMonth(), solar.getDay()) }
        }
        case 'fixed':
            return { d_start: iso(year, rule.month, rule.day), d_end: iso(year, rule.month, rule.day) }
        case 'observedMonday': {
            // 澳洲日：若落在周末，公众假期顺延到周一（c_event 里 2025-01-27 即此情形）
            const dt = new Date(Date.UTC(year, rule.month - 1, rule.day))
            const dow = dt.getUTCDay()
            if (dow === 6) dt.setUTCDate(dt.getUTCDate() + 2)
            else if (dow === 0) dt.setUTCDate(dt.getUTCDate() + 1)
            const day = toIso(dt)
            return { d_start: day, d_end: day }
        }
        case 'nthWeekday': {
            const day = toIso(nthWeekdayOfMonth(year, rule.month, rule.weekday, rule.nth))
            return { d_start: day, d_end: day }
        }
        case 'lastWeekday': {
            const day = toIso(lastWeekdayOfMonth(year, rule.month, rule.weekday))
            return { d_start: day, d_end: day, estimated: true }
        }
        case 'easter': {
            const sunday = easterSunday(year)
            const friday = new Date(sunday)
            friday.setUTCDate(friday.getUTCDate() - 2)
            const monday = new Date(sunday)
            monday.setUTCDate(monday.getUTCDate() + 1)
            return { d_start: toIso(friday), d_end: toIso(monday) }
        }
        case 'christmas': {
            const start = new Date(Date.UTC(year, 11, 24))
            const end = new Date(Date.UTC(year + 1, 0, 1))
            return { d_start: toIso(start), d_end: toIso(end) }
        }
    }
}

export interface Window extends EventDates {
    d_window_start: string
    d_window_end: string
    lead_days: number
    trail_days: number
}

/** 在锚点外再扩 lead/trail 天，得到实际备货/统计窗口。 */
export function buildWindow(holiday: string, year: number, leadDays: number, trailDays: number): Window | null {
    const ev = resolveEvent(holiday, year)
    if (!ev) return null
    const [sy, sm, sd] = ev.d_start.split('-').map(Number)
    const [ey, em, ed] = ev.d_end.split('-').map(Number)
    return {
        ...ev,
        d_window_start: toIso(addDays(sy, sm, sd, -leadDays)),
        d_window_end: toIso(addDays(ey, em, ed, trailDays)),
        lead_days: leadDays,
        trail_days: trailDays,
    }
}
