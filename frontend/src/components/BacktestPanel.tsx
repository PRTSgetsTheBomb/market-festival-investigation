import { useEffect, useState } from 'react'
import BacktestComparison, { type Comparison } from './BacktestComparison'
import '../styles/BacktestPanel.css'

interface Metric {
    pred: number
    actual: number
    bias: number
    err: number
    w20: number
    /** 订多的量占实际的百分比 */
    over?: number
    /** 订少的量占实际的百分比 */
    under?: number
}

interface Row {
    holiday: string
    skus: number
    status: 'ok' | 'partial' | 'no_data'
    note?: string
    p75?: Metric
    p50?: Metric
}

interface Result {
    generated_at: string
    basis: string
    rows: Row[]
    comparison?: Comparison | null
}

/** 临时页面：把 2023–2025 当历史、2026 当实际，比较两种分位口径的偏差 */
export default function BacktestPanel() {
    const [data, setData] = useState<Result | null>(null)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        fetch('/api/backtest')
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
            .then((j: Result) => {
                if (!cancelled) setData(j)
            })
            .catch((e: unknown) => {
                if (!cancelled) setError(e instanceof Error ? e.message : 'failed to load')
            })
        return () => {
            cancelled = true
        }
    }, [])

    if (error) return <p className="bt-msg">Could not load the backtest: {error}</p>
    if (!data) return <p className="bt-msg">Loading backtest…</p>

    const ok = data.rows.filter((r) => r.status === 'ok' && r.p75 && r.p50)
    const avg = (k: 'p75' | 'p50') =>
        ok.length === 0 ? 0 : Math.round(ok.reduce((s, r) => s + r[k]!.err, 0) / ok.length)

    return (
        <section className="bt">
            <header className="bt-head">
                <h2 className="bt-title">Recommendation backtest · 2026</h2>
                <p className="bt-sub">{data.basis}</p>
            </header>

            <div className="bt-summary">
                <div className="bt-card">
                    <span className="bt-card-value">{ok.length}</span>
                    <span className="bt-card-label">holidays with a complete 2026 window</span>
                </div>
                <div className="bt-card">
                    <span className="bt-card-value">
                        {ok.reduce((s, r) => s + r.p75!.pred, 0).toLocaleString()} /{' '}
                        {ok.reduce((s, r) => s + r.p75!.actual, 0).toLocaleString()}
                    </span>
                    <span className="bt-card-label">recommended vs actual units, all holidays</span>
                </div>
                <div className="bt-card">
                    <span className="bt-card-value">{avg('p75')}%</span>
                    <span className="bt-card-label">average error · archived P75</span>
                </div>
            </div>

            <div className="bt-table-wrap">
                <table className="bt-table">
                    <thead>
                        <tr>
                            <th>Holiday</th>
                            <th className="num">SKUs</th>
                            <th className="num">Actual sold</th>
                            <th className="num">Recommended</th>
                            <th className="num">Difference</th>
                            <th
                                className="num bt-th-help"
                                title="Error = Σ |recommended − actual| ÷ Σ actual. Every miss counts, so over-orders and shortages cannot cancel each other out. 52% means the plan was off by 52 units for every 100 units actually sold."
                            >
                                Error
                            </th>
                            <th
                                className="num bt-th-help"
                                title="Total error = |Σ recommended − Σ actual| ÷ Σ actual. The net gap of the whole holiday, where over-orders and shortages cancel out."
                            >
                                Total error
                            </th>
                            <th
                                className="bt-th-help"
                                title="ok = the 2026 window is fully covered by the snapshot. partial window = the window runs past the snapshot, so the actual is only the first days. no 2026 data = the holiday has not happened yet."
                            >
                                Status
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {data.rows.map((r) => (
                            <tr key={r.holiday}>
                                <td>{r.holiday}</td>
                                <td className="num">{r.skus || '—'}</td>
                                <td className="num">{r.p75 ? r.p75.actual.toLocaleString() : '—'}</td>
                                <td className="num">{r.p75 ? r.p75.pred.toLocaleString() : '—'}</td>
                                <td className="num">
                                    {r.p75
                                        ? `${r.p75.pred - r.p75.actual >= 0 ? '+' : '−'}${Math.abs(
                                              r.p75.pred - r.p75.actual,
                                          ).toLocaleString()}`
                                        : '—'}
                                </td>
                                <td className="num bt-good">{r.p75 ? `${r.p75.err}%` : '—'}</td>
                                <td className="num">
                                    {r.p75 && r.p75.actual > 0
                                        ? `${Math.round((Math.abs(r.p75.pred - r.p75.actual) / r.p75.actual) * 100)}%`
                                        : '—'}
                                </td>
                                <td>
                                    {r.status === 'ok' ? (
                                        <span className="bt-badge bt-badge--ok">ok</span>
                                    ) : (
                                        <span className="bt-badge bt-badge--warn" title={r.note}>
                                            {r.status === 'no_data' ? 'no 2026 data' : 'partial window'}
                                        </span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <BacktestComparison comparison={data.comparison} archiveRows={data.rows} />

            <section className="bt-legend" aria-label="What each number means">
                <h3 className="bt-formula-title">What each column means</h3>
                <dl className="bt-legend-list">
                    <div><dt>SKUs</dt><dd>Products compared: passed the historical holiday screen and had positive net sales in the 2026 window.</dd></div>
                    <div><dt>Actual sold</dt><dd>Units sold inside the 2026 window (lead days + holiday + trail days), not money.</dd></div>
                    <div><dt>Recommended</dt><dd>Archived forecast units: uniform P75 of the 2023–2025 windows, not the live purchase recommendation.</dd></div>
                    <div><dt>Difference</dt><dd>Recommended − actual. Positive means over-ordered, negative means short.</dd></div>
                    <div><dt>Error</dt><dd>Σ |recommended − actual| ÷ Σ actual. Every miss counts, so over- and under-orders do not cancel.</dd></div>
                    <div><dt>Total error</dt><dd>|Σ recommended − Σ actual| ÷ Σ actual. Only the net gap of the whole holiday, where over- and under-orders cancel. Compare it with Error to see how much of the gap is hidden by cancellations.</dd></div>
                    <div><dt>Status</dt><dd>ok = full 2026 window; partial window = the window runs past the data snapshot; no 2026 data = the holiday has not happened in the snapshot yet.</dd></div>
                </dl>
            </section>

            <section className="bt-formula" aria-label="How the error is calculated">
                <h3 className="bt-formula-title">How the error is calculated</h3>
                <pre className="bt-formula-code">{'error = Σ |recommended − actual| ÷ Σ actual'}</pre>
                <p className="bt-formula-note">
                    Every SKU contributes the absolute size of its miss, so an over-order and a shortfall never cancel.
                </p>
                <div className="bt-example">
                    <h4 className="bt-example-title">Example · Easter 2026</h4>
                    <div className="bt-table-wrap bt-table-wrap--narrow">
                        <table className="bt-table">
                            <tbody>
                                <tr>
                                    <td>Σ actual sold</td>
                                    <td className="num">125,155</td>
                                </tr>
                                <tr>
                                    <td>Σ recommended</td>
                                    <td className="num">168,927</td>
                                </tr>
                                <tr>
                                    <td>net difference</td>
                                    <td className="num">+43,772 (+35%)</td>
                                </tr>
                                <tr className="bt-example-key">
                                    <td>Σ |recommended − actual|</td>
                                    <td className="num">64,789</td>
                                </tr>
                                <tr className="bt-example-key">
                                    <td>error = 64,789 ÷ 125,155</td>
                                    <td className="num">52%</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <p className="bt-formula-note">
                        1,263 SKUs were compared and 1,253 of them missed — on average by 51 units each. The 10 worst
                        SKUs account for only 15% of the total, so this is a broad bias rather than a few broken rows.
                        The net difference is smaller than the absolute one because over-orders and shortages cancel in
                        the net figure but not in the error.
                    </p>
                </div>

                <div className="bt-example">
                    <h4 className="bt-example-title">How Σ |diff| is built · step by step</h4>
                    <ol className="bt-steps">
                        <li>
                            Per SKU: <code>diff = recommended − actual</code> (can be negative)
                        </li>
                        <li>
                            Drop the sign: <code>|diff|</code> — over-orders and shortages now add up instead of
                            cancelling
                        </li>
                        <li>
                            Sum over every SKU: <code>Σ |diff|</code> = 64,789
                        </li>
                    </ol>
                    <div className="bt-table-wrap bt-table-wrap--mid">
                        <table className="bt-table">
                            <thead>
                                <tr>
                                    <th>SKU</th>
                                    <th className="num">actual</th>
                                    <th className="num">recommended</th>
                                    <th className="num">diff</th>
                                    <th className="num">|diff|</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr><td>021655</td><td className="num">52</td><td className="num">2,549</td><td className="num">+2,497</td><td className="num">2,497</td></tr>
                                <tr><td>000377</td><td className="num">6,075</td><td className="num">7,577</td><td className="num">+1,502</td><td className="num">1,502</td></tr>
                                <tr><td>000375</td><td className="num">1,292</td><td className="num">446</td><td className="num">−846</td><td className="num">846</td></tr>
                                <tr><td>024054</td><td className="num">450</td><td className="num">1,248</td><td className="num">+798</td><td className="num">798</td></tr>
                                <tr><td>004223</td><td className="num">2,051</td><td className="num">2,821</td><td className="num">+770</td><td className="num">770</td></tr>
                                <tr><td>… 1,258 more SKUs</td><td className="num">—</td><td className="num">—</td><td className="num">—</td><td className="num">58,376</td></tr>
                                <tr className="bt-example-key"><td>Σ all SKUs</td><td className="num">125,155</td><td className="num">168,927</td><td className="num">+43,772</td><td className="num">64,789</td></tr>
                            </tbody>
                        </table>
                    </div>
                    <p className="bt-formula-note">
                        Note the two columns under the same table: the signed <code>diff</code> column cancels to +43,772
                        (35%), while the absolute column keeps every miss and grows to 64,789 (52% of actual).
                    </p>
                </div>
            </section>

            <p className="bt-foot">
                The original table uses the archived uniform P75 forecast, based on the 2023–2025 windows. Difference = forecast − actual in units.
                Error is the absolute gap summed across SKUs as a share of actual units. Only SKUs with positive net sales in the 2026 window are compared.
            </p>
        </section>
    )
}
