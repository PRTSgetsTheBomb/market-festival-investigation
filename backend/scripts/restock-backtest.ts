import { createHash } from 'node:crypto'
import { mkdir, open, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { loadEnvConfig } from '@next/env'
import { buildWindow, type Window } from '../lib/holidays'
import type { ForecastRow } from '../lib/forecast'
import { readGrowth, readMinAmount } from '../lib/validate'
import { RECENT_DAYS, recentWindow, weekdayCounts } from '../lib/recentBaseline'
import {
    AVOIDANCE_MODES, CLEAN_DAYS, MAJOR_HOLIDAYS, MAX_BACKSHIFT, MODELS, PLACEHOLDER,
    add, dates, empty, labels, merge, metrics, percentile, productionPercentile, recentBase,
    screen, selectCleanBaseline, shift, significant, stage,
    type BaselineSelection, type Lift, type Product, type Totals,
} from './restock-backtest-core'

const TARGET = 2026
const HISTORY = [2023, 2024, 2025]
const COHORTS = ['archivePositive', 'productionCandidates', 'evaluationUnion'] as const
const STAGES = ['base', 'predicted', 'rounded', 'order'] as const
const DIMS = ['category', 'historyVolume', 'volatility', 'lifecycleProxy', 'outlier', 'screenReason', 'orderReason'] as const
const ARCHIVE_MODELS = ['p75', 'p50'] as const

type ArchiveMetric = { pred: number; actual: number; err: number; bias: number }
type ArchiveRow = { holiday: string; status: string; skus: number; p75?: ArchiveMetric; p50?: ArchiveMetric }
type Event = { holiday: string; yr: number; d_start: string; d_end: string; lead_days: number; trail_days: number }
type Stage = ReturnType<typeof stage>
const round = (n: number, places = 0) => Number(n.toFixed(places))

class Scorebook {
    private readonly cells = new Map<string, Totals>()
    add(cohort: string, model: string, step: string, dimension: string, bucket: string, predicted: number, actual: number) {
        const key = JSON.stringify([cohort, model, step, dimension, bucket])
        let t = this.cells.get(key)
        if (!t) this.cells.set(key, t = empty())
        add(t, predicted, actual)
    }
    rows() {
        return [...this.cells].map(([key, t]) => {
            const [cohort, model, step, dimension, bucket] = JSON.parse(key) as string[]
            return { cohort, model, step, dimension, bucket, ...metrics(t) }
        })
    }
    total(cohort: string, model: string, step: string): Totals {
        return this.cells.get(JSON.stringify([cohort, model, step, 'all', 'all'])) ?? empty()
    }
}

function verifyArchive(book: Scorebook, ref: ArchiveRow, model: typeof ARCHIVE_MODELS[number]) {
    const x = metrics(book.total('archivePositive', `archive_${model}`, 'raw'))
    const expected = ref[model]
    if (!expected || x.actual <= 0) throw new Error(`Missing ${model} archive reference or sales: ${ref.holiday}`)
    const rounded = { pred: round(x.suggested), actual: round(x.actual), err: round(x.wape ?? -1), bias: round(x.suggested / x.actual, 2) }
    const matches = x.rows === ref.skus && rounded.pred === expected.pred && rounded.actual === expected.actual &&
        rounded.err === expected.err && rounded.bias === expected.bias
    return { matches, skus: x.rows, expectedSkus: ref.skus, rounded, expected, recomputed: x }
}

type HolidayResult = {
    holiday: string
    window: Window
    history: Window[]
    cutoff: string
    recent: { start: string; end: string; excludedFocalDates: string[]; observedByWeekday: number[]; targetByWeekday: number[] }
    archiveCheck: Record<typeof ARCHIVE_MODELS[number], ReturnType<typeof verifyArchive>>
    recentOnArchive: ReturnType<typeof metrics>
    avoidance: Record<typeof AVOIDANCE_MODES[number], { selection: BaselineSelection; stats: ReturnType<typeof metrics> | null }>
    productionParity: ReturnType<typeof verifyProduction>
    productionParityRecent: ReturnType<typeof verifyProduction>
    productionCandidates: Record<string, ReturnType<typeof metrics>>
}

function verifyProduction(actualRows: ForecastRow[], expected: Map<string, { stage: Stage; actual: number }>) {
    const seen = new Set<string>()
    let mismatches = 0, actualUnits = 0, suggestedUnits = 0
    const examples: string[] = []
    const mismatch = (s: string) => { mismatches++; if (examples.length < 10) examples.push(s) }
    for (const row of actualRows) {
        const e = expected.get(row.product_code)
        if (seen.has(row.product_code) || !e || e.stage.order <= 0 || row.order_qty !== e.stage.order ||
            row.actual_qty !== e.actual || row.base_qty !== Math.round(e.stage.base * 100) / 100 ||
            row.predicted_qty !== Math.round(e.stage.predicted * 100) / 100) mismatch(row.product_code)
        seen.add(row.product_code)
        actualUnits += row.actual_qty ?? 0
        suggestedUnits += row.order_qty
    }
    for (const [code, e] of expected) if (e.stage.order > 0 && !seen.has(code)) mismatch(`${code}:missing_in_production`)
    return { rows: actualRows.length, actual: round(actualUnits, 2), suggested: suggestedUnits, mismatches, examples }
}

async function main() {
    const { values } = parseArgs({
        options: {
            out: { type: 'string' }, 'comparison-out': { type: 'string' }, growth: { type: 'string' }, 'min-amount': { type: 'string' }, help: { type: 'boolean' },
        }
    })
    if (values.help) {
        console.log('Run from backend/: npm run restock:backtest -- [--out DIR] [--growth 0] [--min-amount 100]')
        console.log('Requires the configured read-only analysis snapshot and its c_daily_store, c_daily_sku, c_event, c_sku_lift and product data.')
        console.log('Writes summary.json, breakdown.jsonl and sku-detail.jsonl under ../out by default. Use --comparison-out FILE to refresh the page data after successful baseline checks.')
        return
    }
    const growth = readGrowth(values.growth ?? null), minAmount = readMinAmount(values['min-amount'] ?? null)
    const backend = process.cwd()
    loadEnvConfig(backend, true)
    // Import only after environment configuration; forecast() is the per-SKU parity oracle.
    const { pool } = await import('../lib/db')
    const { forecast, HISTORY_START, HISTORY_END } = await import('../lib/forecast')
    const archiveRaw = await readFile(path.join(backend, 'data/backtest-2026.json'), 'utf8')
    const archive = JSON.parse(archiveRaw) as { generated_at: string; rows: ArchiveRow[] }
    const comparisonOut = values['comparison-out'] ? path.resolve(backend, values['comparison-out']) : null
    if (comparisonOut && path.relative(path.join(backend, 'data'), comparisonOut) !== 'backtest-2026-comparison.json') {
        throw new Error('--comparison-out must point to data/backtest-2026-comparison.json')
    }
    const references = archive.rows.filter(r => r.status === 'ok')
    if (references.length !== 9) throw new Error(`Expected 9 complete archive windows, found ${references.length}`)
    const out = path.resolve(backend, values.out ?? `../out/restock-backtest-2026-${new Date().toISOString().replace(/[:.]/g, '-')}`)
    const conn = await pool.getConnection()
    try {
        const query = async <T>(sql: string, params: unknown[] = []) => (await conn.query(sql, params))[0] as T[]
        await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY')
        const calendarDays = new Set((await query<{ d: string }>('SELECT d FROM c_daily_store ORDER BY d')).map(r => r.d))
        const firstDay = [...calendarDays][0], lastDay = [...calendarDays].at(-1)
        if (firstDay !== HISTORY_START || lastDay !== HISTORY_END) throw new Error(`Unexpected snapshot coverage ${firstDay}..${lastDay}`)
        const requireCovered = (ds: string[], name: string) => {
            const missing = ds.filter(d => !calendarDays.has(d))
            if (missing.length) throw new Error(`${name}: missing store calendar days: ${missing.join(', ')}`)
        }
        const events = await query<Event>('SELECT holiday, yr, d_start, d_end, lead_days, trail_days FROM c_event ORDER BY yr')
        const focalDays = new Set(events.flatMap(e => dates(e.d_start, e.d_end)))
        const eventRanges = events.map(e => ({ holiday: e.holiday, start: shift(e.d_start, -e.lead_days), end: shift(e.d_end, e.trail_days) }))
        const majorRanges = eventRanges.filter(e => (MAJOR_HOLIDAYS as readonly string[]).includes(e.holiday))
        const baselineCache = new Map<string, Map<string, number[]>>()
        const cleanSales = async (selection: BaselineSelection) => {
            if (!selection.start || !selection.end) return null
            const key = `${selection.start}/${selection.end}`
            const cached = baselineCache.get(key)
            if (cached) return cached
            const result = new Map<string, number[]>()
            for (const r of await query<{ code: string; dow: number; qty: number }>(
                `SELECT product_code AS code, DAYOFWEEK(d)-1 AS dow, SUM(qty) AS qty
                   FROM c_daily_sku WHERE d BETWEEN ? AND ? GROUP BY product_code, DAYOFWEEK(d)`, [selection.start, selection.end],
            )) {
                let arr = result.get(r.code)
                if (!arr) result.set(r.code, arr = Array(7).fill(0) as number[])
                arr[Number(r.dow)] = Number(r.qty)
            }
            baselineCache.set(key, result)
            return result
        }
        const windowFor = (holiday: string, year: number): Window => {
            const latest = events.filter(e => e.holiday === holiday).at(-1)
            const configured = events.find(e => e.holiday === holiday && e.yr === year)
            if (!latest || !configured) throw new Error(`Missing calendar configuration: ${holiday} ${year}`)
            const w = buildWindow(holiday, year, latest.lead_days, latest.trail_days)
            if (!w || w.d_start !== configured.d_start || w.d_end !== configured.d_end ||
                w.lead_days !== configured.lead_days || w.trail_days !== configured.trail_days) {
                throw new Error(`Calendar drift from production rules: ${holiday} ${year}`)
            }
            requireCovered(dates(w.d_window_start, w.d_window_end), `${holiday} ${year}`)
            return w
        }
        const products = new Map((await query<{ code: string; name: string | null; grp: string | null; price: number | null; retail: number | null }>(
            `SELECT p.ProductCode AS code, COALESCE(NULLIF(p.ChineseName, ''), NULLIF(p.KoreanName, ''), p.Description) AS name,
                    m.biz_group AS grp, p.LastOrderPrice AS price, p.SalesPrice1 AS retail
               FROM product p LEFT JOIN c_category_map m ON m.category_name = p.CategoryName`,
        )).map(p => [p.code, {
            name: p.name?.replace(/\s+/g, ' ').trim() || null, group: p.grp ?? 'Unmapped',
            price: p.price == null ? null : Number(p.price), retail: p.retail == null ? null : Number(p.retail)
        } satisfies Product]))
        const qty = async (w: Window) => new Map((await query<{ code: string; qty: number }>(
            `SELECT product_code AS code, ROUND(SUM(qty), 2) AS qty FROM c_daily_sku
              WHERE d BETWEEN ? AND ? GROUP BY product_code HAVING SUM(qty) > 0`, [w.d_window_start, w.d_window_end],
        )).map(r => [r.code, Number(r.qty)]))
        const windows = references.map(ref => ({ ref, target: windowFor(ref.holiday, TARGET), history: HISTORY.map(y => windowFor(ref.holiday, y)) }))
        const overlap = new Map<string, string[]>()
        for (const { ref, target } of windows) for (const d of dates(target.d_window_start, target.d_window_end)) {
            const seen = overlap.get(d) ?? []
            seen.push(ref.holiday)
            overlap.set(d, seen)
        }
        const overlaps = [...overlap].filter(([, h]) => h.length > 1).map(([date, holidays]) => ({ date, holidays }))
        await mkdir(path.dirname(out), { recursive: true })
        await mkdir(out)
        const detail = await open(path.join(out, 'sku-detail.jsonl'), 'wx')
        const breakdown = await open(path.join(out, 'breakdown.jsonl'), 'wx')
        const seenCodes = new Map<string, Set<string>>(COHORTS.map(c => [c, new Set<string>()]))
        const allBooks: Scorebook[] = []
        const holidays: HolidayResult[] = []
        try {
            for (const { ref, target, history } of windows) {
                const cutoff = target.d_window_start
                if (history.some(w => w.d_window_end >= cutoff)) throw new Error(`History crosses decision date: ${ref.holiday}`)
                const win = recentWindow(cutoff, RECENT_DAYS)
                const recentStart = win.start, recentEnd = win.end
                const allRecent = win.allDays
                requireCovered(allRecent, `${ref.holiday} recent baseline`)
                const recently = allRecent.filter(d => !focalDays.has(d))
                const observedByWeekday = weekdayCounts(recently)
                const targetByWeekday = weekdayCounts(dates(cutoff, target.d_window_end))
                if (observedByWeekday.some(n => n === 0)) throw new Error(`Missing recent weekday: ${ref.holiday}`)
                const priorCutoff = history[history.length - 1].d_window_start
                const majorSelection = selectCleanBaseline(cutoff, priorCutoff, majorRanges, calendarDays)
                const allSelection = selectCleanBaseline(cutoff, priorCutoff, eventRanges, calendarDays)
                const majorSales = await cleanSales(majorSelection)
                const allSales = await cleanSales(allSelection)
                const cleanObserved = Array(7).fill(CLEAN_DAYS / 7) as number[]
                const historical: Map<string, number>[] = []
                for (const w of history) historical.push(await qty(w))
                const actual = await qty(target)
                const recent = new Map<string, number[]>()
                const soldRecently = new Set<string>()
                for (const r of await query<{ code: string; dow: number; qty: number; saw_sales: number }>(
                    `SELECT product_code AS code, DAYOFWEEK(d)-1 AS dow, SUM(qty) AS qty, MAX(qty > 0) AS saw_sales
                       FROM c_daily_sku WHERE d BETWEEN ? AND ? AND d IN (?) GROUP BY product_code, DAYOFWEEK(d)`,
                    [recentStart, recentEnd, recently],
                )) {
                    let arr = recent.get(r.code)
                    if (!arr) recent.set(r.code, arr = Array(7).fill(0) as number[])
                    arr[Number(r.dow)] = Number(r.qty)
                    if (Number(r.saw_sales) > 0) soldRecently.add(r.code)
                }
                const lifts = new Map((await query<{ code: string; years: number; good: number; avg_ratio: number | null }>(
                    `SELECT product_code AS code, COUNT(*) AS years, SUM(CASE WHEN ratio >= 1.2 THEN 1 ELSE 0 END) AS good,
                            AVG(ratio) AS avg_ratio FROM c_sku_lift WHERE holiday = ? AND yr IN (?) GROUP BY product_code`, [ref.holiday, HISTORY],
                )).map(r => [r.code, { years: Number(r.years), good: Number(r.good), average: r.avg_ratio == null ? null : Number(r.avg_ratio) } satisfies Lift]))
                const universe = new Set([...historical.flatMap(m => [...m.keys()]), ...soldRecently, ...actual.keys()])
                const book = new Scorebook()
                allBooks.push(book)
                const expected = new Map<string, { stage: Stage; actual: number }>()
                const expectedRecent = new Map<string, { stage: Stage; actual: number }>()
                const lines: string[] = []
                for (const code of [...universe].sort()) {
                    const h = historical.map(m => m.get(code) ?? 0)
                    const a = actual.get(code) ?? 0
                    const product = products.get(code)
                    const season = significant(lifts.get(code), HISTORY.length)
                    const excluded = screen(code, h, season)
                    // Target-period sales only select the archive reporting cohort; never affect the forecast or screen.
                    const archivePositive = season && a > 0
                    const archived = archivePositive ? { p75: percentile(h, 0.75), p50: percentile(h, 0.5) } : null
                    const avoidanceBase = (sales: Map<string, number[]> | null) => sales
                        ? recentBase(sales.get(code) ?? [], cleanObserved, targetByWeekday) : null
                    const avoidance = archived ? { majorOnly: avoidanceBase(majorSales), allEvents: avoidanceBase(allSales) } : null
                    if (archived && avoidance) {
                        seenCodes.get('archivePositive')!.add(code)
                        for (const m of ARCHIVE_MODELS) book.add('archivePositive', `archive_${m}`, 'raw', 'all', 'all', archived[m], a)
                        for (const m of AVOIDANCE_MODES) {
                            const base = avoidance[m]
                            if (base !== null) book.add('archivePositive', m, 'base', 'all', 'all', base, a)
                        }
                    }
                    const q = productionPercentile(product)
                    const recentQty = recentBase(recent.get(code) ?? [], observedByWeekday, targetByWeekday)
                    const tags = labels(h, soldRecently.has(code) ? 1 : 0, product?.group ?? 'Unmapped')
                    const bases = { production: percentile(h, q), lastYear: h[h.length - 1], p50: percentile(h, 0.5), recent: recentQty }
                    const staged = Object.fromEntries(MODELS.map(m => [m, stage(bases[m], growth, product, minAmount, excluded)])) as Record<typeof MODELS[number], Stage>
                    const cohorts: typeof COHORTS[number][] = code === PLACEHOLDER ? [] : ['evaluationUnion']
                    if (excluded === null) cohorts.push('productionCandidates')
                    if (archived) cohorts.push('archivePositive')
                    for (const cohort of cohorts) {
                        seenCodes.get(cohort)!.add(code)
                        for (const m of MODELS) {
                            const s = staged[m]
                            for (const step of STAGES) book.add(cohort, m, step, 'all', 'all', s[step], a)
                            const buckets = { ...tags, screenReason: excluded ?? 'eligible', orderReason: s.reason ?? 'recommended' }
                            for (const dim of DIMS) {
                                if (dim !== 'orderReason') book.add(cohort, m, 'predicted', dim, String(buckets[dim]), s.predicted, a)
                                book.add(cohort, m, 'order', dim, String(buckets[dim]), s.order, a)
                            }
                        }
                    }
                    expected.set(code, { stage: staged.production, actual: a })
                    expectedRecent.set(code, { stage: staged.recent, actual: a })
                    lines.push(JSON.stringify({
                        holiday: ref.holiday, code, history: h, actual: a, cohorts, ...tags,
                        lift: lifts.get(code) ?? null, screenReason: excluded, productionPercentile: q, archiveRaw: archived, avoidance, models: staged
                    }))
                }
                const liveRecent = await forecast({
                    holiday: ref.holiday, targetYr: TARGET, growth, minAmount,
                    sellThrough: 0.7, limit: 100, all: true, baseline: 'recent'
                })
                const parityRecent = verifyProduction(liveRecent.data, expectedRecent)
                if (liveRecent.meta.supported !== true || JSON.stringify(liveRecent.meta.history_years) !== JSON.stringify(HISTORY)) throw new Error(`Unexpected production history (recent): ${ref.holiday}`)
                const recentMeta = liveRecent.meta.baseline as { method?: string; fallback?: string | null } | undefined
                if (recentMeta?.method !== 'recent' || recentMeta.fallback != null) throw new Error(`Recent baseline not used: ${ref.holiday}`)
                await detail.writeFile(lines.join('\n') + '\n')
                await breakdown.writeFile(book.rows().map(row => JSON.stringify({ holiday: ref.holiday, ...row })).join('\n') + '\n')
                const archiveCheck = { p75: verifyArchive(book, ref, 'p75'), p50: verifyArchive(book, ref, 'p50') }
                const live = await forecast({
                    holiday: ref.holiday, targetYr: TARGET, growth, minAmount,
                    sellThrough: 0.7, limit: 100, all: true, baseline: 'p75'
                })
                const parity = verifyProduction(live.data, expected)
                if (live.meta.supported !== true || JSON.stringify(live.meta.history_years) !== JSON.stringify(HISTORY)) throw new Error(`Unexpected production history: ${ref.holiday}`)
                holidays.push({
                    holiday: ref.holiday, window: target, history, cutoff,
                    recent: { start: recentStart, end: recentEnd, excludedFocalDates: allRecent.filter(d => focalDays.has(d)), observedByWeekday, targetByWeekday },
                    archiveCheck, recentOnArchive: metrics(book.total('archivePositive', 'recent', 'base')),
                    avoidance: {
                        majorOnly: { selection: majorSelection, stats: majorSales ? metrics(book.total('archivePositive', 'majorOnly', 'base')) : null },
                        allEvents: { selection: allSelection, stats: allSales ? metrics(book.total('archivePositive', 'allEvents', 'base')) : null },
                    },
                    productionParity: parity, productionCandidates: Object.fromEntries(MODELS.map(m => [m, metrics(book.total('productionCandidates', m, 'predicted'))])), productionParityRecent: parityRecent,
                })
                console.log(`${ref.holiday}: archive P75 ${archiveCheck.p75.matches ? 'OK' : 'DIFF'}, P50 ${archiveCheck.p50.matches ? 'OK' : 'DIFF'}; production ${parity.rows} recommendations, ${parity.mismatches} mismatches; recent ${parityRecent.rows} recommendations, ${parityRecent.mismatches} mismatches`)
            }
        } finally {
            await detail.close()
            await breakdown.close()
        }
        const average = (xs: (number | null)[]) => {
            const valid = xs.filter((x): x is number => x !== null)
            return valid.length ? valid.reduce((s, x) => s + x, 0) / valid.length : null
        }
        const rollup = COHORTS.flatMap(cohort => [...MODELS, ...(cohort === 'archivePositive' ? ['archive_p75', 'archive_p50'] : [])].flatMap(model =>
            (model.startsWith('archive_') ? ['raw'] : STAGES).map(step => {
                const items = allBooks.map(book => book.total(cohort, model, step))
                const stats = items.map(metrics)
                return {
                    cohort, model, step, ...metrics(merge(items)), macroWape: average(stats.map(s => s.wape)),
                    macroTotalError: average(stats.map(s => s.totalError)), macroOverPct: average(stats.map(s => s.overPct)), macroUnderPct: average(stats.map(s => s.underPct))
                }
            }),
        ))
        const archiveAggregate = Object.fromEntries(ARCHIVE_MODELS.map(model => [model, {
            sumOfRoundedRecommended: holidays.reduce((s, h) => s + h.archiveCheck[model].rounded.pred, 0),
            sumOfRoundedActual: holidays.reduce((s, h) => s + h.archiveCheck[model].rounded.actual, 0),
            meanOfRoundedErrors: average(holidays.map(h => h.archiveCheck[model].rounded.err)),
        }]))
        const passed = holidays.every(h => h.archiveCheck.p75.matches && h.archiveCheck.p50.matches && h.productionParity.mismatches === 0)
        const recentParityPassed = holidays.every(h => h.productionParityRecent.mismatches === 0)
        await writeFile(path.join(out, 'summary.json'), JSON.stringify({
            passed, recentParityPassed, generatedAt: new Date().toISOString(), target: TARGET, historyYears: HISTORY,
            archiveGeneratedAt: archive.generated_at, snapshot: { firstDay, lastDay, days: calendarDays.size },
            parameters: { growth, minAmount, recentDays: RECENT_DAYS, sellThroughForParityOnly: 0.7 },
            notes: [
                'Archive = fixed historical season screen and target actual > 0; uniform raw P75/P50, no growth, price filter or unit rounding; rounded only for comparison to the stored aggregate.',
                'Production candidate cohort is fixed before quantity, price and amount rules. Predicted compares sizing before quantity-dependent filters; order applies identical policy to all models. Other excluded lines have zero order, not zero total store supply.',
                'Evaluation union includes historically observed, recent positive-sales, or target positive-sales codes, excluding manual-price placeholder; actual-only codes are not forecast inputs. It is not an as-of assortment list.',
                'Target actual is positive net POS sales, not latent demand. Window totals overlap and are not deduplicated; no stock, arrivals, promotions or historical product/price snapshots are available to this replay.',
                'Recent baseline uses cutoff-exclusive weekdays, counts zero SKU days, excludes c_event focal days (not their entire lead/trail), and includes no estimated holiday increment.',
                'Production parity calls existing forecast() against the same static database via a separate read connection. It is not evidence of point-in-time product/price availability.',
                'Lifecycle tags are sales-presence proxies, not confirmed launch/discontinue dates. Percent metrics are null where actual totals are zero.',
            ], distinctCodes: Object.fromEntries([...seenCodes].map(([c, codes]) => [c, codes.size])), archiveAggregate,
            overlaps, excludedArchiveHolidays: archive.rows.filter(r => r.status !== 'ok').map(({ holiday, status }) => ({ holiday, status })),
            holidays, rollup,
        }, null, 2) + '\n', { flag: 'wx' })
        if (passed && comparisonOut) {
            const rows = holidays.map(h => {
                const old = h.archiveCheck.p75.recomputed, recent = h.recentOnArchive
                if (old.rows !== recent.rows || Math.abs(old.actual - recent.actual) > 1e-8) {
                    throw new Error(`Comparison cohorts differ: ${h.holiday}`)
                }
                const pick = (m: typeof old) => ({
                    forecast: m.suggested, net: m.net, error: m.wape,
                    totalError: m.totalError, over: m.over, under: m.under
                })
                const avoidance = Object.fromEntries(AVOIDANCE_MODES.map(mode => {
                    const { selection, stats } = h.avoidance[mode]
                    if (stats && (old.rows !== stats.rows || Math.abs(old.actual - stats.actual) > 1e-8)) {
                        throw new Error(`Avoidance comparison cohorts differ: ${h.holiday}, ${mode}`)
                    }
                    return [mode, { selection, metrics: stats ? pick(stats) : null }]
                }))
                return {
                    holiday: h.holiday, skus: old.rows, actual: old.actual, cutoff: h.cutoff,
                    targetEnd: h.window.d_window_end, recentStart: h.recent.start, recentEnd: h.recent.end,
                    observedDays: h.recent.observedByWeekday.reduce((a, b) => a + b, 0), old: pick(old), recent: pick(recent), avoidance
                }
            })
            await writeFile(comparisonOut, JSON.stringify({
                archiveSha256: createHash('sha256').update(archiveRaw.replace(/\r\n/g, '\n')).digest('hex'),
                target: TARGET, historyYears: HISTORY, snapshot: { firstDay, lastDay }, recentDays: RECENT_DAYS,
                distinctSkus: seenCodes.get('archivePositive')!.size, overlappingDates: overlaps.length,
                avoidance: { days: CLEAN_DAYS, maxBackshift: MAX_BACKSHIFT, majorHolidays: MAJOR_HOLIDAYS, calendarEvents: [...new Set(events.map(e => e.holiday))].sort() }, rows,
            }, null, 2) + '\n')
            console.log(`Page comparison: ${comparisonOut}`)
        }
        await conn.rollback()
        console.log(`Results: ${out}`)
        if (!passed) process.exitCode = 1
    } finally {
        conn.release()
        await pool.end()
    }
}

main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e))
    process.exitCode = 1
})
