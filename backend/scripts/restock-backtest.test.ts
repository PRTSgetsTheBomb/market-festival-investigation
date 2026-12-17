import assert from 'node:assert/strict'
import { recentFailureReason, recentWindow, weekdayCounts } from '../lib/recentBaseline'
import { resolveConflicts } from '../lib/conflictRules'
import { test } from 'node:test'
import { add, dates, empty, labels, merge, metrics, percentile, productionPercentile, recentBase, screen, selectCleanBaseline, shift, significant, stage, weekday } from './restock-backtest-core'

const product = { group: 'Asian Grocery', name: 'GIFT set', price: 2, retail: 5 }

test('three-year interpolation is stable and fresh beats gift naming', () => {
    assert.equal(percentile([300, 10, 100], 0.75), 200)
    assert.equal(percentile([300, 10, 100], 0.5), 100)
    assert.equal(percentile([0, 8, 40], 0.9), 33.6)
    assert.equal(productionPercentile(product), 0.9)
    assert.equal(productionPercentile({ ...product, group: 'Fresh & Frozen' }), 0.5)
    assert.equal(productionPercentile(undefined), 0.75)
})

test('screens rely on historical years, not on target sales', () => {
    assert.equal(significant({ years: 3, good: 1, average: 1.2 }, 3), true)
    assert.equal(significant({ years: 2, good: 2, average: 2 }, 3), false)
    assert.equal(significant({ years: 3, good: 0, average: null }, 3), false)
    assert.equal(screen('291874', [1, 2, 3], true), 'placeholder')
    assert.equal(screen('123', [1, 2, 0], true), 'no_last_year_sales')
    assert.equal(screen('123', [0, 0, 0], true), 'no_historical_sales')
    assert.equal(screen('123', [1, 2, 3], false), 'not_significant')
})

test('weekday weighting includes zero days and handles month boundaries', () => {
    assert.deepEqual(dates('2024-02-28', '2024-03-01'), ['2024-02-28', '2024-02-29', '2024-03-01'])
    assert.equal(weekday('2026-04-05'), 0)
    assert.equal(recentBase([0, 20, 9], [4, 5, 3], [0, 3, 2]), 18)
    assert.equal(recentBase([], [4, 5], [1, 1]), 0)
    assert.throws(() => recentBase([], [0], [1]))
})

test('growth, quantity rounding, missing price, and the minimum amount are separate', () => {
    assert.deepEqual(stage(42, 0.2, product, 100, null), { base: 42, predicted: 50.4, rounded: 51, order: 51, reason: null })
    assert.equal(stage(10, 0, product, 100, null).reason, 'below_min_amount')
    assert.equal(stage(100, 0, undefined, 0, null).reason, 'no_purchase_price')
    assert.equal(stage(0, 0, undefined, 0, null).reason, 'zero_quantity')
    assert.equal(stage(100, 0, product, 0, 'not_significant').order, 0)
    assert.equal(stage(1, 0, { ...product, price: 1.999, retail: 2 }, 2, null).order, 1)
    assert.equal(stage(1, 0, { ...product, price: 1.999, retail: 1 }, 2, null).order, 0)
})

test('multi-row totals count both directions and never divide by zero', () => {
    const a = empty(), b = empty()
    add(a, 10, 0)
    add(a, 5, 4)
    add(b, 0, 6)
    assert.equal(metrics(empty()).wape, null)
    const t = metrics(merge([a, b]))
    assert.equal(t.suggestedZeroActualRows, 1)
    assert.equal(t.missedPositiveRows, 1)
    assert.equal(t.over, 11)
    assert.equal(t.under, 6)
    assert.equal(t.absolute, 17)
    assert.equal(t.net, 5)
    assert.equal(t.wape, 170)
    assert.equal(t.totalError, 50)
})

test('lifecycle and volatility are explicitly sales proxies', () => {
    assert.equal(labels([0, 0, 0], 1, 'x').lifecycleProxy, 'recent_only')
    assert.equal(labels([0, 0, 0], 0, 'x').lifecycleProxy, 'actual_only')
    assert.equal(labels([10, 11, 40], 1, 'x').outlier, true)
    assert.equal(labels([10, 11, 40], 1, 'x').volatility, 'volatile')
})

test('holiday avoidance shifts the entire 28 days only for blocked windows', () => {
    const available = new Set(dates('2025-01-01', '2026-04-30'))
    const minor = { holiday: 'minor', start: '2026-03-24', end: '2026-03-28' }
    const major = { holiday: 'major', start: '2026-03-23', end: '2026-03-29' }
    assert.equal(selectCleanBaseline('2026-04-01', '2025-04-01', [], available).start, '2026-03-04')
    const picked = selectCleanBaseline('2026-04-01', '2025-04-01', [minor, major], available)
    assert.equal(picked.backshift, 9)
    assert.deepEqual([picked.start, picked.end], ['2026-02-23', '2026-03-22'])
    assert.deepEqual(picked.blockingHolidays, ['major', 'minor'])
})

test('prior-year fallback must also avoid collisions and missing dates', () => {
    const available = new Set(dates('2025-01-01', '2026-04-30'))
    const long = { holiday: 'event', start: '2026-01-01', end: '2026-03-31' }
    const selected = selectCleanBaseline('2026-04-01', '2025-04-01', [long], available)
    assert.equal(selected.source, 'prior_year')
    assert.equal(selected.end, '2025-03-31')
    const blocked = selectCleanBaseline('2026-04-01', '2025-04-01', [long, { ...long, start: shift(long.start, -365), end: shift(long.end, -365) }], available)
    assert.equal(blocked.source, 'unavailable')
    assert.deepEqual(blocked.fallbackBlockingHolidays, ['event'])
    available.delete('2025-03-17')
    assert.equal(selectCleanBaseline('2026-04-01', '2025-04-01', [long], available).source, 'unavailable')
})

test('recent window falls back with a specific reason', () => {
    const days = dates('2024-01-01', '2024-01-07')
    const covered = new Set(days)
    const obs = [1, 1, 1, 1, 1, 1, 1]
    const base = { start: '2024-01-01', allDays: days, covered, observedByWeekday: obs, historyStart: '2022-12-01' }
    assert.equal(recentFailureReason({ ...base, start: '2022-11-15' }), 'recent_before_snapshot')
    assert.equal(recentFailureReason({ ...base, covered: new Set(days.slice(0, 6)) }), 'recent_calendar_gap')
    assert.equal(recentFailureReason({ ...base, observedByWeekday: [1, 1, 0, 1, 1, 1, 1] }), 'recent_weekday_gap')
    assert.equal(recentFailureReason(base), null)
})

test('recent window spans the 56 days before cutoff and counts weekdays', () => {
    const win = recentWindow('2024-01-15')
    assert.equal(win.start, '2023-11-20')
    assert.equal(win.end, '2024-01-14')
    assert.equal(win.allDays.length, 56)
    assert.equal(win.allDays[0], '2023-11-20')
    assert.equal(win.allDays[55], '2024-01-14')
    // 跨闰日：2024-02-29 必须算进去
    const leap = recentWindow('2024-03-01')
    assert.equal(leap.start, '2024-01-05')
    assert.equal(leap.end, '2024-02-29')
    assert.equal(leap.allDays.length, 56)
    assert.equal(recentWindow('2023-03-01', 28).allDays.length, 28)
    // 0 = Sunday：2024-01-01 是周一
    assert.deepEqual(weekdayCounts(dates('2024-01-01', '2024-01-03')), [0, 1, 1, 1, 0, 0, 0])
    assert.deepEqual(weekdayCounts(dates('2024-01-01', '2024-02-25')), [8, 8, 8, 8, 8, 8, 8])
})

test('conflict rule A: lower tier wins a shared core date', () => {
    const res = resolveConflicts([
        { holiday: 'Zhongqiu', yr: 2026, d_start: '2026-09-25', d_end: '2026-09-27', tier: 1 },
        { holiday: 'AFL Grand Final', yr: 2026, d_start: '2026-09-25', d_end: '2026-09-25', tier: 2 },
    ])
    assert.equal(res.owners['2026-09-25'], 'Zhongqiu')
    assert.deepEqual(res.lostCoreDates['AFL Grand Final'], ['2026-09-25'])
    assert.deepEqual(res.lostYears['AFL Grand Final'], [2026])
    assert.equal(res.lostCoreDates['Zhongqiu'], undefined)
})

test('conflict rule A: same tier breaks by core sales then holiday name', () => {
    const sameDay = resolveConflicts([
        { holiday: 'Kings Birthday', yr: 2024, d_start: '2024-06-10', d_end: '2024-06-10', tier: 3 },
        { holiday: 'Duanwu', yr: 2024, d_start: '2024-06-10', d_end: '2024-06-10', tier: 3 },
    ])
    assert.equal(sameDay.owners['2024-06-10'], 'Duanwu')
    assert.deepEqual(sameDay.lostYears['Kings Birthday'], [2024])

    const bySales = resolveConflicts(
        [
            { holiday: 'A', yr: 2024, d_start: '2024-06-10', d_end: '2024-06-11', tier: 3 },
            { holiday: 'B', yr: 2024, d_start: '2024-06-10', d_end: '2024-06-10', tier: 3 },
        ],
        { 'A|2024': 50, 'B|2024': 100 },
    )
    assert.equal(bySales.owners['2024-06-10'], 'B')
    // A still owns its second core date, so it is not a lost year.
    assert.deepEqual(bySales.lostCoreDates.A, ['2024-06-10'])
    assert.equal(bySales.lostYears.A, undefined)
})

test('conflict rule A leaves uncontested core dates untouched', () => {
    const res = resolveConflicts([
        { holiday: 'Zhongqiu', yr: 2023, d_start: '2023-09-29', d_end: '2023-09-29', tier: 1 },
        { holiday: 'AFL Grand Final', yr: 2023, d_start: '2023-09-29', d_end: '2023-09-29', tier: 2 },
        { holiday: 'Zhongqiu', yr: 2024, d_start: '2024-09-17', d_end: '2024-09-17', tier: 1 },
    ])
    assert.deepEqual(res.lostCoreDates['AFL Grand Final'], ['2023-09-29'])
    assert.deepEqual(res.lostYears['AFL Grand Final'], [2023])
    assert.equal(res.owners['2024-09-17'], undefined)
    assert.equal(res.lostCoreDates['Zhongqiu'], undefined)
})