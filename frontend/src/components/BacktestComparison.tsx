import BacktestAvoidance, { type AvoidanceConfig } from './BacktestAvoidance'
import type { ComponentProps } from 'react'

interface Metrics {
    forecast: number
    net: number
    error: number
    totalError: number
    over: number
    under: number
}

export interface Comparison {
    target: number
    historyYears: number[]
    snapshot: { firstDay: string; lastDay: string }
    recentDays: number
    distinctSkus: number
    overlappingDates: number
    avoidance?: AvoidanceConfig
    rows: {
        holiday: string
        skus: number
        actual: number
        cutoff: string
        targetEnd: string
        recentStart: string
        recentEnd: string
        observedDays: number
        old: Metrics
        recent: Metrics
        avoidance?: ComponentProps<typeof BacktestAvoidance>['rows'][number]['avoidance']
    }[]
}

interface ArchiveScope {
    holiday: string
    status: 'ok' | 'partial' | 'no_data'
}

const units = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 2 })
const fixed = new Intl.NumberFormat('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const signed = new Intl.NumberFormat('en-AU', { signDisplay: 'exceptZero', maximumFractionDigits: 2 })
const signedFixed = new Intl.NumberFormat('en-AU', { signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (n: number) => `${fixed.format(n)}%`
const pp = (n: number) => `${signedFixed.format(n)} pp`
const signedPct = (n: number) => `${signedFixed.format(n)}%`
const sum = <T,>(rows: T[], value: (row: T) => number) => rows.reduce((acc, row) => acc + value(row), 0)

export default function BacktestComparison({ comparison, archiveRows }: { comparison?: Comparison | null; archiveRows: ArchiveScope[] }) {
    if (!comparison?.rows.length) return (
        <section className="bt-compare" aria-labelledby="bt-compare-title">
            <h3 id="bt-compare-title" className="bt-compare-title">Recalculated errors · same SKU sample</h3>
            <p className="bt-msg" role="status">The recalculated comparison is missing or does not match this archive. The original table is unchanged.</p>
        </section>
    )
    const byHoliday = new Map(comparison.rows.map(row => [row.holiday, row]))
    const count = comparison.rows.length
    const actual = sum(comparison.rows, r => r.actual)
    const oldError = sum(comparison.rows, r => r.old.error) / count
    const newError = sum(comparison.rows, r => r.recent.error) / count
    const oldTotalError = sum(comparison.rows, r => r.old.totalError) / count
    const newTotalError = sum(comparison.rows, r => r.recent.totalError) / count
    const oldForecast = sum(comparison.rows, r => r.old.forecast)
    const newForecast = sum(comparison.rows, r => r.recent.forecast)
    const oldUnder = 100 * sum(comparison.rows, r => r.old.under) / actual
    const newUnder = 100 * sum(comparison.rows, r => r.recent.under) / actual

    return (
        <section className="bt-compare" aria-labelledby="bt-compare-title">
            <header className="bt-compare-head">
                <h3 id="bt-compare-title" className="bt-compare-title">Recalculated errors · {comparison.recentDays}-day weekday baseline</h3>
                <p id="bt-compare-scope" className="bt-formula-note">
                    Like-for-like against archived P75: {count} complete {comparison.target} windows, {units.format(sum(comparison.rows, r => r.skus))} SKU–holiday rows,
                    {' '}{units.format(comparison.distinctSkus)} unique SKUs. Error changes are new minus old; negative pp means lower error.
                </p>
            </header>
            <dl className="bt-compare-stats">
                <div><dt>Mean Error</dt><dd>{pct(oldError)} → {pct(newError)} <span>({pp(newError - oldError)})</span></dd></div>
                <div><dt>Mean Total error</dt><dd>{pct(oldTotalError)} → {pct(newTotalError)} <span>({pp(newTotalError - oldTotalError)})</span></dd></div>
                <div><dt>Aggregate signed bias</dt><dd>{signedPct(100 * (oldForecast - actual) / actual)} → {signedPct(100 * (newForecast - actual) / actual)}</dd></div>
                <div><dt>Under-forecast units / actual</dt><dd>{pct(oldUnder)} → {pct(newUnder)} <span>({pp(newUnder - oldUnder)})</span></dd></div>
            </dl>
            <div className="bt-table-wrap bt-compare-scroll" tabIndex={0} role="region" aria-label="Scrollable new and old forecast comparison">
                <table className="bt-table bt-compare-table" aria-describedby="bt-compare-scope bt-compare-precision">
                    <caption className="bt-compare-caption">Old P75 vs new forecast by holiday</caption>
                    <thead>
                        <tr>
                            <th rowSpan={2} scope="col">Holiday</th>
                            <th rowSpan={2} className="num" scope="col">SKUs</th>
                            <th rowSpan={2} className="num" scope="col">Actual sold</th>
                            <th colSpan={3}>Forecast units</th>
                            <th rowSpan={2} className="num bt-th-help" scope="col" title="New forecast minus actual: positive is over, negative is under">New net units</th>
                            <th colSpan={3}>Error</th>
                            <th colSpan={3}>Total error</th>
                        </tr>
                        <tr>{['forecast', 'error', 'total-error'].flatMap(key => [
                            <th key={`${key}-old`} className="num" scope="col">Old</th>,
                            <th key={`${key}-new`} className="num" scope="col">New</th>,
                            <th key={`${key}-delta`} className="num" scope="col">Δ {key === 'forecast' ? 'units' : 'pp'}</th>,
                        ])}</tr>
                    </thead>
                    <tbody>
                        {archiveRows.map(({ holiday, status }) => {
                            const row = byHoliday.get(holiday)
                            if (status !== 'ok' || !row) return <tr key={holiday}>
                                <th scope="row">{holiday}</th><td colSpan={12} className="bt-compare-excluded">
                                    {status === 'partial' ? 'Not scored · incomplete actual window' : status === 'no_data' ? 'Not scored · no actual window' : 'Comparison unavailable'}
                                </td>
                            </tr>
                            const { old, recent } = row
                            const diff = (value: number) => <td className={`num ${Math.round(value * 100) < 0 ? 'bt-compare-improved' : Math.round(value * 100) > 0 ? 'bt-compare-worse' : ''}`}>{pp(value)}</td>
                            return <tr key={holiday}>
                                <th scope="row" title={`Actual: ${row.cutoff} to ${row.targetEnd}; recent input: ${row.recentStart} to ${row.recentEnd} (${row.observedDays} days used)`}>{holiday}</th>
                                <td className="num">{units.format(row.skus)}</td>
                                <td className="num">{units.format(row.actual)}</td>
                                <td className="num">{units.format(old.forecast)}</td>
                                <td className="num">{units.format(recent.forecast)}</td>
                                <td className="num">{signed.format(recent.forecast - old.forecast)}</td>
                                <td className="num">{signed.format(recent.net)}</td>
                                <td className="num">{pct(old.error)}</td>
                                <td className="num">{pct(recent.error)}</td>
                                {diff(recent.error - old.error)}
                                <td className="num">{pct(old.totalError)}</td>
                                <td className="num">{pct(recent.totalError)}</td>
                                {diff(recent.totalError - old.totalError)}
                            </tr>
                        })}
                    </tbody>
                    <tfoot><tr>
                        <th scope="row">Totals / holiday means</th>
                        <td className="num">{units.format(sum(comparison.rows, r => r.skus))}</td>
                        <td className="num">{units.format(actual)}</td>
                        <td className="num">{units.format(oldForecast)}</td>
                        <td className="num">{units.format(newForecast)}</td>
                        <td className="num">{signed.format(newForecast - oldForecast)}</td>
                        <td className="num">{signed.format(newForecast - actual)}</td>
                        <td className="num">{pct(oldError)}</td><td className="num">{pct(newError)}</td><td className="num">{pp(newError - oldError)}</td>
                        <td className="num">{pct(oldTotalError)}</td><td className="num">{pct(newTotalError)}</td><td className="num">{pp(newTotalError - oldTotalError)}</td>
                    </tr></tfoot>
                </table>
            </div>
            <div className="bt-legend bt-compare-notes">
                <h4 className="bt-formula-title">Method, inputs and scope</h4>
                <dl className="bt-legend-list">
                    <div><dt>Inputs</dt><dd>Daily SKU net POS sales (units), the holiday calendar and the {comparison.historyYears.join(' / ')} seasonal screen. Snapshot: {comparison.snapshot.firstDay} to {comparison.snapshot.lastDay}. The same SKU rows and actuals are used on both sides.</dd></div>
                    <div><dt>Old / new</dt><dd>Old: uniform P75 of the three historical window totals. New: for each weekday, average sales in the {comparison.recentDays} days before the window (zero-sale days counted; event days excluded), then multiply by that weekday's count in the target window and sum. Neither side applies growth, unit rounding, price filters or inventory adjustments.</dd></div>
                    <div><dt>Scoring</dt><dd>Error = Σ |forecast − actual| ÷ Σ actual. Total error = |Σ forecast − Σ actual| ÷ Σ actual. The means give each complete holiday equal weight; signed bias and under-forecast share above use summed units.</dd></div>
                    <div><dt>Precision</dt><dd id="bt-compare-precision">The original table keeps its stored whole-unit and whole-percent display. This table recomputes both sides from unrounded SKU forecasts and source sales, then rounds only for display. Totals include {comparison.overlappingDates} calendar dates shared by multiple windows; units are not deduplicated across holidays.</dd></div>
                </dl>
            </div>
            {comparison.avoidance && <BacktestAvoidance config={comparison.avoidance} rows={comparison.rows} />}
        </section>
    )
}
