interface Score {
    forecast: number
    error: number
    totalError: number
    over: number
    under: number
}

interface Trial {
    selection: {
        source: 'current' | 'prior_year' | 'unavailable'
        start: string | null
        end: string | null
        backshift: number | null
        blockingHolidays: string[]
        fallbackBlockingHolidays: string[]
        fallbackCovered: boolean
    }
    metrics: Score | null
}

type Modes = { majorOnly: Trial; allEvents: Trial }
export interface AvoidanceConfig {
    days: number
    maxBackshift: number
    majorHolidays: string[]
    calendarEvents: string[]
}

const pct = (n: number) => `${n.toFixed(2)}%`
const units = new Intl.NumberFormat('en-AU')
const pp = (n: number) => `${n >= 0.005 ? '+' : ''}${Math.abs(n) < 0.005 ? '0.00' : n.toFixed(2)} pp`

function describe(trial: Trial) {
    const s = trial.selection
    if (s.source === 'current') return `${s.start} – ${s.end} · ${s.backshift ? `${s.backshift} days earlier` : 'no shift'}`
    if (s.source === 'prior_year') return `${s.start} – ${s.end} · prior year`
    const reasons = [s.fallbackBlockingHolidays.length ? `overlap: ${s.fallbackBlockingHolidays.join(', ')}` : '', !s.fallbackCovered ? 'incomplete data' : ''].filter(Boolean)
    return `No baseline · prior year ${reasons.join('; ') || 'unavailable'}`
}

export default function BacktestAvoidance({ config, rows }: { config: AvoidanceConfig; rows: { holiday: string; skus: number; actual: number; avoidance?: Modes }[] }) {
    const tested = rows.flatMap(r => r.avoidance ? [{ ...r, avoidance: r.avoidance }] : [])
    if (!tested.length) return null
    const paired = tested.filter(r => r.avoidance.majorOnly.metrics && r.avoidance.allEvents.metrics)
    const keys = ['majorOnly', 'allEvents'] as const
    const coverage = keys.map(key => tested.filter(r => r.avoidance[key].metrics).length)
    const sum = (value: (row: typeof tested[number]) => number) => paired.reduce((s, r) => s + value(r), 0)
    const actual = sum(r => r.actual)
    const numbers = paired.length && actual > 0 ? keys.map(key => ({
        error: sum(r => r.avoidance[key].metrics!.error) / paired.length,
        total: sum(r => r.avoidance[key].metrics!.totalError) / paired.length,
        over: 100 * sum(r => r.avoidance[key].metrics!.over) / actual,
        under: 100 * sum(r => r.avoidance[key].metrics!.under) / actual,
    })) : null
    return (
        <section className="bt-compare" aria-labelledby="bt-avoidance-title">
            <h3 id="bt-avoidance-title" className="bt-compare-title">{config.days}-day trial · major holidays only vs all events</h3>
            <p className="bt-formula-note">
                Both methods keep the same 2026 scoring windows and SKU sample. Only the list of blocked full event windows changes.
                {' '}Major only: {config.majorHolidays.join(', ')}. All events: {config.calendarEvents.length} events in the project calendar.
            </p>
            <p className="bt-formula-note">
                Take the nearest clean {config.days} days before the target window, shifting the whole block up to {config.maxBackshift} days earlier.
                {' '}Otherwise try the {config.days} days before last year's corresponding window. If that also overlaps or lacks data, leave the result unscored.
                {' '}The forecast still matches weekdays; no holiday uplift or purchase rules are applied.
            </p>
            <p className="bt-formula-note">
                Coverage: major only {coverage[0]}/{tested.length}; all events {coverage[1]}/{tested.length}. Paired comparison: {paired.length}/{tested.length} holidays
                {paired.length > 0 ? ` (${units.format(sum(r => r.skus))} SKU–holiday rows)` : ''}. Unavailable rows are not treated as zero forecasts.
            </p>
            {numbers && <dl className="bt-compare-stats bt-avoidance-stats">
                <div><dt>Paired mean Error</dt><dd>{pct(numbers[0].error)} vs {pct(numbers[1].error)}</dd></div>
                <div><dt>Paired mean Total error</dt><dd>{pct(numbers[0].total)} vs {pct(numbers[1].total)}</dd></div>
                <div><dt>Paired over-forecast share</dt><dd>{pct(numbers[0].over)} vs {pct(numbers[1].over)}</dd></div>
                <div><dt>Paired under-forecast share</dt><dd>{pct(numbers[0].under)} vs {pct(numbers[1].under)}</dd></div>
            </dl>}
            {paired.length === 0 && <p className="bt-msg">No common scorable holidays. Error averages cannot be compared.</p>}
            <div className="bt-table-wrap bt-compare-scroll" tabIndex={0} role="region" aria-label="Scrollable holiday avoidance comparison">
                <table className="bt-table bt-compare-table bt-avoidance-table">
                    <caption className="bt-compare-caption">Selected input dates and errors by holiday</caption>
                    <thead><tr><th scope="col">Holiday</th><th scope="col">Major-only baseline</th><th scope="col" className="num">Error</th>
                        <th scope="col">All-events baseline</th><th scope="col" className="num">Error</th><th scope="col" className="num">Major − all (pp)</th></tr></thead>
                    <tbody>{tested.map(({ holiday, avoidance }) => {
                        const { majorOnly, allEvents } = avoidance
                        return <tr key={holiday}>
                            <th scope="row">{holiday}</th><td>{describe(majorOnly)}</td><td className="num">{majorOnly.metrics ? pct(majorOnly.metrics.error) : '—'}</td>
                            <td>{describe(allEvents)}</td><td className="num">{allEvents.metrics ? pct(allEvents.metrics.error) : '—'}</td>
                            <td className="num">{majorOnly.metrics && allEvents.metrics ? pp(majorOnly.metrics.error - allEvents.metrics.error) : '—'}</td>
                        </tr>
                    })}</tbody>
                </table>
            </div>
        </section>
    )
}
