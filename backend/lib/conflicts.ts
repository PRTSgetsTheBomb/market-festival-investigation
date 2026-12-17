import { q } from './db'
import { resolveConflicts, type ConflictResolution } from './conflictRules'

const CACHE_KEY = Symbol.for('market.conflictResolution')
const CACHE_TTL_MS = 10 * 60 * 1000

interface EventDbRow {
    holiday: string
    yr: number | string
    d_start: string
    d_end: string
    tier: number | string
}

/**
 * Conflict attribution from c_event (rule A: tier asc, core-window sales desc,
 * holiday name asc). Cached for 10 minutes like the product map.
 */
export async function getConflictResolution(): Promise<ConflictResolution> {
    const store = globalThis as unknown as { [CACHE_KEY]?: { at: number; value: ConflictResolution } }
    const cached = store[CACHE_KEY]
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value

    const events = await q<EventDbRow>(
        `SELECT holiday, yr, d_start, d_end, tier FROM c_event ORDER BY holiday, yr`,
    )
    const sales = await q<{ holiday: string; yr: number | string; sales: number | string }>(
        `SELECT e.holiday, e.yr, COALESCE(SUM(s.sales), 0) AS sales
           FROM c_event e
           LEFT JOIN c_daily_store s ON s.d BETWEEN e.d_start AND e.d_end
          GROUP BY e.holiday, e.yr`,
    )
    const coreSales: Record<string, number> = {}
    for (const r of sales) coreSales[`${r.holiday}|${Number(r.yr)}`] = Number(r.sales)

    const value = resolveConflicts(
        events.map((e) => ({
            holiday: e.holiday,
            yr: Number(e.yr),
            d_start: String(e.d_start),
            d_end: String(e.d_end),
            tier: Number(e.tier),
        })),
        coreSales,
    )
    store[CACHE_KEY] = { at: Date.now(), value }
    return value
}

/** Core dates and whole years that `holiday` loses to higher-priority events. */
export async function conflictExclusions(holiday: string): Promise<{ dates: string[]; years: number[] }> {
    const res = await getConflictResolution()
    return {
        dates: res.lostCoreDates[holiday] ?? [],
        years: res.lostYears[holiday] ?? [],
    }
}
