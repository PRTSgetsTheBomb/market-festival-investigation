import { useEffect, useState } from 'react'
import {
    api,
    HOLIDAYS,
    type ForecastMeta,
    type ForecastRow,
} from '../api'
import '../styles/RestockPlan.css'

const TARGET_YEARS = [2027, 2026, 2025] as const
const LIMITS = [50, 100, 200, 500] as const

const num = (v: number | null | undefined, digits = 0) =>
    v == null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 })

const money = (v: number | null | undefined) =>
    v == null ? '—' : `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`

/** 短保品类（P50 备货）与耐储品类（P75）用不同颜色区分，与说明文字的口径一致。 */
const isChilled = (bizGroup: string) =>
    bizGroup === 'Fresh & Frozen' || bizGroup === 'Bakery & Festive'

/** 小占比不要显示成 0%，否则看起来像没有备货。 */
const formatShare = (share: number) =>
    share > 0 && share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`

interface Params {
    holiday: string
    targetYr: number
    growthPct: number
    minAmount: number
    limit: number
}

interface State {
    rows: ForecastRow[]
    meta: ForecastMeta | null
    loading: boolean
    error: string | null
}

function toCsv(rows: ForecastRow[], meta: ForecastMeta): string {
    const years = meta.history_years ?? []
    const header = [
        'product_code', 'name', 'biz_group', 'category',
        ...years.map((y) => `qty_${y}`),
        'quantile', 'predicted_qty', 'order_qty', 'pack_unit', 'packs',
        'unit_price', 'cost', 'retail_price', 'revenue', 'gross_profit', 'margin_pct',
        'confidence', 'outlier', 'actual_qty',
    ]
    const esc = (v: unknown) => {
        const s = v == null ? '' : String(v)
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [header.join(',')]
    for (const r of rows) {
        const histMap = new Map(r.hist.map((h) => [h.yr, h.qty]))
        lines.push([
            r.product_code, r.name ?? '', r.biz_group, r.category ?? '',
            ...years.map((y) => histMap.get(y) ?? 0),
            r.quantile, r.predicted_qty, r.order_qty, r.pack_unit ?? '', r.packs ?? '',
            r.unit_price ?? '', r.cost ?? '', r.retail_price ?? '', r.revenue ?? '',
            r.gross_profit ?? '', r.margin == null ? '' : Math.round(r.margin * 1000) / 10,
            r.confidence, r.outlier ? 'outlier' : '', r.actual_qty ?? '',
        ].map(esc).join(','))
    }
    return lines.join('\n')
}

const DEFAULT_PARAMS: Params = {
    holiday: 'Easter',
    targetYr: 2027,
    growthPct: 0,
    minAmount: 100,
    limit: 100,
}

const PACK_KEY = 'restock.packOverrides'

/**
 * 人工填写的箱规存在 localStorage：供应商报价里 2.5% 的 SKU 拿不到箱规，
 * 而报价历史、采购行描述、单价÷成本三者互相矛盾（一致率 16–44%），不能自动推断。
 */
function loadPackOverrides(): Record<string, number> {
    try {
        const raw = localStorage.getItem(PACK_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw) as unknown
        if (!parsed || typeof parsed !== 'object') return {}
        const out: Record<string, number> = {}
        for (const [code, unit] of Object.entries(parsed as Record<string, unknown>)) {
            const n = Number(unit)
            if (Number.isInteger(n) && n >= 2 && n <= 240) out[code] = n
        }
        return out
    } catch {
        return {}
    }
}

function savePackOverrides(next: Record<string, number>) {
    try {
        localStorage.setItem(PACK_KEY, JSON.stringify(next))
    } catch {
        // 隐私模式下 localStorage 可能不可写，静默降级为仅本次会话有效
    }
}

export default function RestockPlan() {
    // draft 是界面上正在编辑的值；applied 是真正发起请求的值，点 Inspect 才同步
    const [draft, setDraft] = useState<Params>(DEFAULT_PARAMS)
    const [applied, setApplied] = useState<Params>(DEFAULT_PARAMS)
    const [nonce, setNonce] = useState(0)
    const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'order_qty', dir: 'desc' })
    const [state, setState] = useState<State>({ rows: [], meta: null, loading: true, error: null })
    const [overrides, setOverrides] = useState<Record<string, number>>(loadPackOverrides)

    const dirty =
        draft.holiday !== applied.holiday ||
        draft.targetYr !== applied.targetYr ||
        draft.growthPct !== applied.growthPct ||
        draft.minAmount !== applied.minAmount ||
        draft.limit !== applied.limit

    const inspect = () => {
        setApplied({ ...draft })
        setNonce((n) => n + 1)
    }

    useEffect(() => {
        let cancelled = false
        setState((prev) => ({ ...prev, loading: true, error: null }))
        api
            .forecast(
                applied.holiday,
                applied.targetYr,
                applied.growthPct / 100,
                applied.minAmount,
                applied.limit,
                sort.key,
                sort.dir,
                overrides,
            )
            .then((res) => {
                if (cancelled) return
                setState({ rows: res.data, meta: res.meta as unknown as ForecastMeta, loading: false, error: null })
            })
            .catch((e: unknown) => {
                if (cancelled) return
                setState({ rows: [], meta: null, loading: false, error: e instanceof Error ? e.message : 'Unknown error' })
            })
        return () => {
            cancelled = true
        }
    }, [applied, nonce, sort, overrides])

    // 提交一条人工箱规：清空则删除覆盖，回落到报价表/按件
    const commitPack = (code: string, raw: string) => {
        const text = raw.trim()
        const next = { ...overrides }
        if (text === '') {
            if (!(code in next)) return
            delete next[code]
        } else {
            const n = Number(text)
            if (!Number.isInteger(n) || n < 2 || n > 240) return
            if (next[code] === n) return
            next[code] = n
        }
        setOverrides(next)
        savePackOverrides(next)
    }

    const resetPacks = () => {
        setOverrides({})
        savePackOverrides({})
    }

    const setParams = (next: Params) => setDraft(next)
    const params = draft

    const meta = state.meta
    const totals = meta?.totals
    const window = meta?.window
    const backtest = meta?.backtest
    const groups = meta?.groups ?? []
    const years = meta?.history_years ?? []
    const insights = meta?.insights ?? []
    const growth = meta?.params?.growth ?? 0
    // 增长是"假设值"：正增长用绿色（备货加码）、负增长用红色（收紧）、持平用中性灰
    const growthTone = growth > 0 ? 'restock-card--up' : growth < 0 ? 'restock-card--down' : 'restock-card--flat'

    // 点击表头排序：同一列再点切换升降序；数值列默认降序，文本列默认升序
    const toggleSort = (key: string, kind: 'text' | 'num') => {
        setSort((prev) =>
            prev.key === key
                ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
                : { key, dir: kind === 'num' ? 'desc' : 'asc' },
        )
    }

    const renderSortTh = (key: string, label: string, kind: 'text' | 'num') => {
        const active = sort.key === key
        const className = kind === 'num' ? 'num sort-th' : 'sort-th'
        return (
            <th
                key={key}
                className={active ? `${className} sort-th--active` : className}
                onClick={() => toggleSort(key, kind)}
                title={key === 'unit_price'
                    ? 'Sort by unit cost (purchase price per unit, not retail)'
                    : `Sort by ${label}`}
            >
                {label}
                <span className="sort-ind">{active ? (sort.dir === 'desc' ? '▼' : '▲') : '↕'}</span>
            </th>
        )
    }

    const download = () => {        if (!meta || state.rows.length === 0) return
        const blob = new Blob([toCsv(state.rows, meta)], { type: 'text/csv;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `restock-${meta.holiday.replace(/\s+/g, '-')}-${meta.target_yr}.csv`
        a.click()
        URL.revokeObjectURL(url)
    }

    return (
        <section className="restock">
            <div className="restock-params">
                <label className="restock-field">
                    <span className="tip" data-tip="Choose the holiday you are ordering stock for." tabIndex={0}>
                        Holiday
                    </span>
                    <select aria-label="Holiday" value={params.holiday} onChange={(e) => setParams({ ...params, holiday: e.target.value })}>
                        {HOLIDAYS.map((h) => (
                            <option key={h} value={h}>{h}</option>
                        ))}
                    </select>
                </label>
                <label className="restock-field">
                    <span className="tip" data-tip="The year you are ordering for. The forecast uses the complete years before it." tabIndex={0}>
                        Target year
                    </span>
                    <select aria-label="Target year" value={params.targetYr} onChange={(e) => setParams({ ...params, targetYr: Number(e.target.value) })}>
                        {TARGET_YEARS.map((y) => (
                            <option key={y} value={y}>{y}</option>
                        ))}
                    </select>
                </label>
                <label className="restock-field">
                    <span className="tip" data-tip="Extra demand you expect on top of history. 0% plans flat; a positive value stocks up more." tabIndex={0}>
                        Growth %
                    </span>
                    <input
                        aria-label="Growth %"
                        type="number"
                        step={5}
                        min={-50}
                        max={100}
                        value={params.growthPct}
                        onChange={(e) => setParams({ ...params, growthPct: Number(e.target.value) })}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') inspect()
                        }}
                    />
                </label>
                <label className="restock-field">
                    <span className="tip" data-tip="Hide SKUs whose order value is below this amount so the list stays actionable." tabIndex={0}>
                        Min amount $
                    </span>
                    <input
                        aria-label="Min amount"
                        type="number"
                        step={50}
                        min={0}
                        value={params.minAmount}
                        onChange={(e) => setParams({ ...params, minAmount: Number(e.target.value) })}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') inspect()
                        }}
                    />
                </label>
                <label className="restock-field">
                    <span className="tip" data-tip="How many SKU rows to show. Totals and the CSV still cover every SKU." tabIndex={0}>
                        Rows
                    </span>
                    <select aria-label="Rows" value={params.limit} onChange={(e) => setParams({ ...params, limit: Number(e.target.value) })}>
                        {LIMITS.map((l) => (
                            <option key={l} value={l}>{l}</option>
                        ))}
                    </select>
                </label>
                <div className="restock-apply">
                    <button
                        type="button"
                        className={dirty ? 'restock-inspect restock-inspect--pending' : 'restock-inspect'}
                        onClick={inspect}
                        disabled={state.loading}
                        title="Apply these settings and re-run the forecast"
                    >
                        {state.loading ? 'Inspecting…' : 'Inspect'}
                    </button>
                    {dirty && !state.loading && <span className="restock-dirty">settings changed</span>}
                </div>
            </div>

            {window && (
                <p className="restock-window">
                    Window <b>{window.d_window_start}</b> → <b>{window.d_window_end}</b>
                    {' '}({window.lead_days} days lead + holiday + {window.trail_days} days trail)
                    {' · '}history <b>{years.join(', ')}</b>
                </p>
            )}

            {state.error && <div className="error-message">{state.error}</div>}
            {state.loading && <div className="loading">loading...</div>}

            {!state.loading && meta && !meta.supported && (
                <p className="restock-warn">{meta.reason ?? 'This holiday cannot be forecast automatically.'}</p>
            )}

            {!state.loading && totals && (
                <>
                    <div className="restock-cards">
                        <div className="restock-card restock-card--units">
                            <div className="restock-card-label">Recommended units</div>
                            <div className="restock-card-value">{num(totals.order_qty)}</div>
                            <div className="restock-card-sub">{totals.skus} SKUs · {totals.groups} categories</div>
                        </div>
                        <div className="restock-card restock-card--cartons">
                            <div className="restock-card-label">Recommended cartons</div>
                            <div className="restock-card-value">{num(totals.packs, 0)}</div>
                            <div className="restock-card-sub">
                                {totals.without_pack} SKUs ordered per unit ({money(totals.no_pack_cost)})
                                {totals.manual_pack > 0 &&
                                    ` · ${totals.manual_pack} pack size${totals.manual_pack === 1 ? '' : 's'} typed in`}
                            </div>
                        </div>
                        <div className="restock-card restock-card--cost">
                            <div className="restock-card-label">Estimated cost</div>
                            <div className="restock-card-value">{money(totals.cost)}</div>
                            <div className="restock-card-sub">
                                {totals.cost_known_skus} SKUs with a quote
                                {totals.cost_unverified_skus > 0 && ` · ${totals.cost_unverified_skus} priced above retail, excluded`}
                            </div>
                        </div>
                        <div className="restock-card restock-card--profit">
                            <div className="restock-card-label">
                                <span
                                    className="tip"
                                    data-tip="order qty × retail shelf price − purchase cost. Both sides are GST-inclusive, so the margin % is exact but the dollar figure still contains the GST on the margin."
                                    tabIndex={0}
                                >
                                    Expected gross profit
                                </span>
                            </div>
                            <div className="restock-card-value">{money(totals.gross_profit)}</div>
                            <div className="restock-card-sub">
                                {totals.margin_pct == null ? 'no revenue basis' : `${totals.margin_pct}% margin`}
                                {' · '}{totals.profit_known_skus} SKUs priced
                            </div>
                        </div>
                        <div className={`restock-card restock-card--growth ${growthTone}`}>
                            <div className="restock-card-label">Growth assumption</div>
                            <div className="restock-card-value">
                                {(meta.params?.growth ?? 0) > 0 ? '+' : ''}
                                {Math.round((meta.params?.growth ?? 0) * 1000) / 10}%
                            </div>
                            <div className="restock-card-sub">gross demand, stock not deducted</div>
                        </div>
                    </div>

                    {Object.keys(overrides).length > 0 && (
                        <p className="restock-packs">
                            {Object.keys(overrides).length} pack size
                            {Object.keys(overrides).length === 1 ? '' : 's'} typed in and stored in this browser.{' '}
                            <button type="button" className="restock-link" onClick={resetPacks}>
                                Reset to the supplier quotes
                            </button>
                        </p>
                    )}

                    {backtest && (
                        <div className="restock-backtest">
                            <div className="restock-backtest-title">
                                Backtest: forecast {meta.target_yr} from {years.join(' / ')}, compared with the actual window
                            </div>
                            <div className="restock-backtest-grid">
                                <div className="restock-backtest-item">
                                    <div className="restock-card-label">Shortage rate</div>
                                    <div className="restock-backtest-value">{backtest.shortage_rate}%</div>
                                    <div className="restock-card-sub">{backtest.shortage_skus} / {backtest.compared_skus} SKUs sold more than recommended</div>
                                </div>
                                <div className="restock-backtest-item">
                                    <div className="restock-card-label">Overstock rate</div>
                                    <div className="restock-backtest-value">{backtest.overstock_rate}%</div>
                                    <div className="restock-card-sub">{backtest.overstock_skus} SKUs recommended &gt; actual ×1.3</div>
                                </div>
                                <div className="restock-backtest-item">
                                    <div className="restock-card-label">Recommended ÷ actual</div>
                                    <div className="restock-backtest-value">{backtest.qty_ratio}</div>
                                    <div className="restock-card-sub">{num(backtest.order_total_qty)} vs {num(backtest.actual_total_qty)} units</div>
                                </div>
                            </div>
                        </div>
                    )}

                    {insights.length > 0 && (
                        <section className="restock-insights">
                            <div className="restock-insights-head">
                                <span className="restock-insights-title">Why this order</span>
                                <span className="restock-insights-badge">auto-generated from this result</span>
                            </div>
                            {insights.map((it) => (
                                <article key={it.title} className={`restock-insight restock-insight--${it.tone}`}>
                                    <h4 className="restock-insight-title">{it.title}</h4>
                                    <p className="restock-insight-body">{it.body}</p>
                                </article>
                            ))}
                        </section>
                    )}

                    <h3 className="restock-section-title">Summary by category</h3>
                    <table className="restock-table restock-table--summary">
                        <thead>
                            <tr>
                                <th>Category</th>
                                <th className="num">SKUs</th>
                                <th className="num">Units</th>
                                <th className="num">Cost</th>
                            </tr>
                        </thead>
                        <tbody>
                            {groups.map((g) => {
                                const unitShare = totals.order_qty > 0 ? g.order_qty / totals.order_qty : 0
                                const costShare = totals.cost > 0 ? g.cost / totals.cost : 0
                                return (
                                    <tr key={g.biz_group}>
                                        <td>
                                            <span
                                                className={`cat-dot ${isChilled(g.biz_group) ? 'cat-dot--chill' : 'cat-dot--ambient'}`}
                                                aria-hidden="true"
                                            />
                                            {g.biz_group}
                                        </td>
                                        <td className="num">{g.skus}</td>
                                        <td className="num">
                                            {num(g.order_qty)}
                                            <span className="cell-pct">{formatShare(unitShare)}</span>
                                        </td>
                                        <td className="num">
                                            {money(g.cost)}
                                            <span className="cell-pct">{formatShare(costShare)}</span>
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                        <tfoot>
                            <tr className="summary-total">
                                <td>Total</td>
                                <td className="num">{totals.skus}</td>
                                <td className="num">{num(totals.order_qty)}</td>
                                <td className="num">{money(totals.cost)}</td>
                            </tr>
                        </tfoot>
                    </table>
                    <p className="restock-legend">
                        <span className="cat-dot cat-dot--chill" aria-hidden="true" /> short shelf life, ordered at the
                        median year (P50) · <span className="cat-dot cat-dot--ambient" aria-hidden="true" /> shelf-stable,
                        ordered at P75. The percentage next to each number is that category&rsquo;s share of the Units
                        column and of the Cost column respectively.
                    </p>

                    <h3 className="restock-section-title">
                        SKU restock detail
                        <span className="restock-range"> · showing {state.rows.length} of {totals.skus}</span>
                    </h3>
                    {state.rows.length === 0 ? (
                        <p className="restock-empty">No SKU matches these filters — try lowering the minimum amount.</p>
                    ) : (
                        <div className="restock-table-wrap">
                            <table className="restock-table restock-table--sku">
                                <colgroup>
                                    <col className="col-rank" />
                                    <col className="col-code" />
                                    <col className="col-name" />
                                    <col className="col-category" />
                                    {years.map((y) => <col key={y} className="col-hist" />)}
                                    <col className="col-quantile" />
                                    <col className="col-order" />
                                    <col className="col-pack" />
                                    <col className="col-carton" />
                                    <col className="col-unit" />
                                    <col className="col-cost" />
                                    <col className="col-retail" />
                                    <col className="col-profit" />
                                    <col className="col-margin" />
                                    <col className="col-flags" />
                                    {backtest && <col className="col-actual" />}
                                </colgroup>
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        {renderSortTh('code', 'code', 'text')}
                                        {renderSortTh('name', 'product', 'text')}
                                        {renderSortTh('biz_group', 'category', 'text')}
                                        {years.map((y) => renderSortTh(`hist_${y}`, String(y), 'num'))}
                                        {renderSortTh('quantile', 'quantile', 'num')}
                                        {renderSortTh('order_qty', 'recommended', 'num')}
                                        {renderSortTh('pack_unit', 'pack size', 'num')}
                                        {renderSortTh('packs', 'cartons', 'num')}
                                        {renderSortTh('unit_price', 'unit cost', 'num')}
                                        {renderSortTh('cost', 'cost', 'num')}
                                        {renderSortTh('retail_price', 'retail', 'num')}
                                        {renderSortTh('gross_profit', 'profit', 'num')}
                                        {renderSortTh('margin', 'margin', 'num')}
                                        <th>flags</th>
                                        {backtest && renderSortTh('actual_qty', 'actual', 'num')}
                                    </tr>
                                </thead>
                            <tbody>
                                {state.rows.map((r, i) => {
                                    const histMap = new Map(r.hist.map((h) => [h.yr, h.qty]))
                                    return (
                                        <tr key={r.product_code}>
                                            <td>{i + 1}</td>
                                            <td>{r.product_code}</td>
                                            <td><span className="sku-name">{r.name ?? '—'}</span></td>
                                            <td>{r.biz_group}</td>
                                            {years.map((y) => (
                                                <td key={y} className="num">{num(histMap.get(y) ?? 0)}</td>
                                            ))}
                                            <td className="num">P{r.quantile * 100}</td>
                                            <td className="num"><b>{num(r.order_qty)}</b></td>
                                            <td className="num">
                                                <input
                                                    className={r.pack_source === 'manual' ? 'pack-input pack-input--manual' : 'pack-input'}
                                                    type="number"
                                                    min={2}
                                                    max={240}
                                                    step={1}
                                                    defaultValue={r.pack_unit ?? ''}
                                                    placeholder="per unit"
                                                    aria-label={`Pack size for ${r.product_code}`}
                                                    title="Set the units per carton. Blank means one unit at a time. Saved in this browser."
                                                    onBlur={(e) => commitPack(r.product_code, e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                                                    }}
                                                />
                                            </td>
                                            <td className="num">{num(r.packs, 2)}</td>
                                            <td className="num">{r.unit_price == null ? '—' : `$${r.unit_price.toFixed(2)}`}</td>
                                            <td className="num">{money(r.cost)}</td>
                                            <td className="num">{r.retail_price == null ? '—' : `$${r.retail_price.toFixed(2)}`}</td>
                                            <td className="num">{money(r.gross_profit)}</td>
                                            <td className="num">{r.margin == null ? '—' : `${Math.round(r.margin * 100)}%`}</td>
                                            <td>
                                                {r.confidence === 'low' && <span className="restock-badge restock-badge-low">low sample</span>}
                                                {r.outlier && <span className="restock-badge restock-badge-outlier">outlier</span>}
                                                {!r.pack_unit && (
                                                    <span className="restock-badge restock-badge-price" title="No reliable pack size from the supplier quote, so this line is ordered per unit. Type the units per carton into the pack size cell to fix it.">
                                                        per unit
                                                    </span>
                                                )}
                                                {r.pack_source === 'manual' && (
                                                    <span className="restock-badge restock-badge-manual" title="Pack size typed in by hand and saved in this browser; it overrides the supplier quote.">
                                                        manual pack
                                                    </span>
                                                )}
                                                {r.price_check === 'unverified' && (
                                                    <span className="restock-badge restock-badge-price" title="Unit cost still exceeds the retail price after dividing by pack size; cost is left out of the total">
                                                        price?
                                                    </span>
                                                )}
                                                {r.price_check === 'fixed' && (
                                                    <span className="restock-badge restock-badge-price" title="Unit cost was divided by the pack size because the stored price looked like a carton price">
                                                        price adj.
                                                    </span>
                                                )}
                                            </td>
                                            {backtest && (
                                                <td className="num">{num(r.actual_qty)}</td>
                                            )}
                                        </tr>
                                    )
                                })}
                            </tbody>
                            </table>
                        </div>
                    )}

                    <div className="restock-actions">
                        <button className="restock-button" onClick={download} disabled={state.rows.length === 0}>
                            Export CSV
                        </button>
                        <span className="restock-range">
                            excluded: {num(meta.excluded?.not_significant)} not holiday-sensitive ·{' '}
                            {num(meta.excluded?.not_sold_last_year)} not sold last year ·{' '}
                            {num(meta.excluded?.below_min_amount)} below threshold
                        </span>
                    </div>

                    <p className="restock-legend">
                        Basis: net units sold inside the window from <code>c_daily_sku</code> (refunds netted out,
                        non-product lines excluded). Recommended = category quantile (Fresh/Bakery P50 · shelf-stable P75
                        · festive gift P90) × (1 + growth), then rounded up to whole cartons — this is a purchase
                        quantity, so a small demand can become one full carton. SKUs without a reliable pack size are
                        ordered per unit. Current stock is not deducted because the <code>stock</code> table is
                        unreliable.{' '}
                        <b>Unit cost</b> is the purchase price per unit — the latest supplier quote, falling back to{' '}
                        <code>product.LastOrderPrice</code>; it is not the retail price, so cost = unit cost × units
                        ordered. When that price exceeds the retail price the stored value is likely a carton price, so it
                        is divided by the pack size (<i>price adj.</i>); if it is still above retail the row is marked{' '}
                        <i>price?</i> and left out of the cost total.
                    </p>
                </>
            )}
        </section>
    )
}
