/**
 * Conflict attribution rule A (no database access, unit-testable).
 *
 * Only overlapping *core* event dates (d_start..d_end) are attributed; lead/trail
 * windows may overlap freely because they are ordinary days around a holiday.
 *
 * Priority: lower c_event.tier wins; same tier -> higher core-window sales;
 * then holiday name ascending for a deterministic tie-break.
 */
export interface CoreEvent {
    holiday: string
    yr: number
    d_start: string
    d_end: string
    tier: number
}

export interface ConflictResolution {
    /** date -> owning holiday, only for dates covered by more than one event core */
    owners: Record<string, string>
    /** holiday -> core dates this holiday loses to a higher-priority event */
    lostCoreDates: Record<string, string[]>
    /** holiday -> event years whose core dates are all lost (no uncontested during day) */
    lostYears: Record<string, number[]>
}

const DAY = 86_400_000
const key = (e: CoreEvent) => `${e.holiday}|${e.yr}`

function coreDates(e: CoreEvent): string[] {
    const out: string[] = []
    const start = Date.parse(`${e.d_start}T00:00:00Z`)
    const end = Date.parse(`${e.d_end}T00:00:00Z`)
    for (let t = start; t <= end; t += DAY) out.push(new Date(t).toISOString().slice(0, 10))
    return out
}

export function resolveConflicts(
    events: CoreEvent[],
    coreSales: Record<string, number> = {},
): ConflictResolution {
    const byDate = new Map<string, CoreEvent[]>()
    for (const e of events) {
        for (const d of coreDates(e)) {
            const list = byDate.get(d) ?? []
            list.push(e)
            byDate.set(d, list)
        }
    }

    const owners: Record<string, string> = {}
    const lostByEvent = new Map<string, Set<string>>()
    for (const [date, list] of byDate) {
        if (list.length < 2) continue
        const ranked = [...list].sort((a, b) => {
            if (a.tier !== b.tier) return a.tier - b.tier
            const diff = (coreSales[key(b)] ?? 0) - (coreSales[key(a)] ?? 0)
            if (diff !== 0) return diff
            return a.holiday < b.holiday ? -1 : a.holiday > b.holiday ? 1 : 0
        })
        const owner = ranked[0]
        owners[date] = owner.holiday
        for (const loser of ranked.slice(1)) {
            if (loser.holiday === owner.holiday) continue
            const k = key(loser)
            const set = lostByEvent.get(k) ?? new Set<string>()
            set.add(date)
            lostByEvent.set(k, set)
        }
    }

    const lostCoreDates: Record<string, string[]> = {}
    const lostYears: Record<string, number[]> = {}
    for (const e of events) {
        const lost = lostByEvent.get(key(e))
        if (!lost || lost.size === 0) continue
        const dates = lostCoreDates[e.holiday] ?? []
        for (const d of lost) if (!dates.includes(d)) dates.push(d)
        dates.sort()
        lostCoreDates[e.holiday] = dates
        if (coreDates(e).every((d) => lost.has(d))) {
            const years = lostYears[e.holiday] ?? []
            if (!years.includes(e.yr)) years.push(e.yr)
            years.sort((a, b) => a - b)
            lostYears[e.holiday] = years
        }
    }

    return { owners, lostCoreDates, lostYears }
}
