import { useEffect, useMemo, useState } from 'react'
import { api, HOLIDAYS, type Baseline, type ForecastMeta, type ForecastRow } from '../api'
import { money, num } from '../format'
import { basisName, currency, isRecent, line, summary, type Draft, type Forecast, type Line } from '../restock'
import RestockCards, { columns, recentColumns, compare, type Sort, type SortKey } from './RestockCards'
import RestockReview, { ExportPreview } from './RestockReview'
import ForecastVsActualChart from './ForecastVsActualChart'
import '../styles/RestockPlan.css'

const years = [2027, 2028]
const pageSize = 50
const paramsKey = 'restock.params'
const filters = { all: 'All', attention: 'Needs review', price: 'Check price', gap: 'Large gap', stock: 'Default stock', ready: 'Ready', confirmed: 'Confirmed', skipped: 'Skipped' }
type Filter = keyof typeof filters
type Plans = { recent?: Forecast; p75?: Forecast; notice?: string }
type Selection = { holiday: string; targetYr: number; basis: Baseline; sellThrough: number }

function read<T>(key: string, fallback: T): T {
    try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? fallback } catch { return fallback }
}

// P1-2: drafts live under restock.v3 (holiday + year + cutoff, no basis) so stock,
// regular cover and decisions survive recent ↔ p75 switches. Old per-basis v2 drafts
// are migrated once (source fingerprint stripped so line() accepts them).
function readDrafts(scope: string, legacyScope: string): Record<string, Draft> {
    try {
        const current = sessionStorage.getItem(scope)
        if (current) return JSON.parse(current) ?? {}
        const legacy = sessionStorage.getItem(legacyScope)
        if (legacy) {
            const parsed = JSON.parse(legacy) ?? {}
            const migrated: Record<string, Draft> = {}
            for (const [code, draft] of Object.entries(parsed as Record<string, Draft>)) {
                const { source: _source, ...rest } = draft ?? {}
                migrated[code] = rest
            }
            sessionStorage.setItem(scope, JSON.stringify(migrated))
            return migrated
        }
    } catch { /* Optional UI storage. */ }
    return {}
}

function initialSelection(): Selection {
    const saved = read<Partial<Selection>>(paramsKey, {})
    return {
        holiday: HOLIDAYS.find(h => h === saved.holiday) ?? 'Christmas & New Year',
        targetYr: years.find(y => y === saved.targetYr) ?? years[0],
        basis: saved.basis === 'p75' ? 'p75' : 'recent',
        sellThrough: saved.sellThrough && saved.sellThrough >= 1 && saved.sellThrough <= 100 ? Math.round(saved.sellThrough) : 70,
    }
}

async function load(holiday: string, year: number, basis: Baseline): Promise<Forecast> {
    const res = await api.forecast(holiday, year, 0, 100, 70, 100, 'cost', 'desc', undefined, true, basis)
    const meta = res.meta as unknown as ForecastMeta
    if (!meta?.supported) throw new Error(meta?.reason || 'No complete historical windows available.')
    if (meta.holiday !== holiday || meta.target_yr !== year || meta.totals?.skus !== res.data.length) throw new Error('Incomplete forecast. Refresh before reviewing orders.')
    return { meta, rows: res.data }
}

async function loadPlans(holiday: string, year: number): Promise<Plans> {
    const [recent, history] = await Promise.allSettled([load(holiday, year, 'recent'), load(holiday, year, 'p75')])
    const result: Plans = {}
    for (const response of [recent, history]) {
        if (response.status !== 'fulfilled') continue
        const data = response.value
        if (isRecent(data)) result.recent = data
        else if (data.rows.every(r => r.method === 'last_year' || r.method === 'quantile')) result.p75 = data
    }
    if (!result.recent && !result.p75) throw new Error(history.status === 'rejected' ? history.reason.message : 'Could not verify the forecast basis.')
    if (!result.recent) result.notice = '56-day forecast unavailable. Showing historical holiday sales only.'
    if (!result.p75) result.notice = 'Historical comparison unavailable. Showing recent sales only.'
    return result
}

export default function RestockPlan() {
    const [settings, setSettings] = useState(initialSelection)
    const { holiday, targetYr, sellThrough } = settings
    const [version, setVersion] = useState(0)
    const [plans, setPlans] = useState<Plans>()
    const [error, setError] = useState('')
    useEffect(() => {
        try { sessionStorage.setItem(paramsKey, JSON.stringify(settings)) } catch { /* Optional UI preference. */ }
    }, [settings])
    useEffect(() => {
        let active = true
        loadPlans(holiday, targetYr).then(value => { if (active) setPlans(value) })
            .catch(e => { if (active) setError(e.message || 'Could not load forecasts.') })
        return () => { active = false }
    }, [holiday, targetYr, version])
    function refresh(next: Selection) {
        setPlans(undefined)
        setError('')
        setSettings(next)
        setVersion(v => v + 1)
    }
    const basis = plans && !plans[settings.basis] ? (plans.recent ? 'recent' : 'p75') : settings.basis
    const active = plans?.[basis]
    const other = basis === 'recent' ? plans?.p75 : plans?.recent
    const win = active?.meta.window
    const info = plans?.recent?.meta.baseline
    const early = info && info.cutoff !== win?.d_window_start
    const scope = `restock.v3:${holiday}:${targetYr}:${info?.cutoff ?? 'history'}`
    const legacyScope = `restock.v2:${holiday}:${targetYr}:${basis}:${info?.cutoff ?? 'history'}`
    return <section className="rp" aria-label="Restock plan">
        <header className="rp-between rp-head">
            <div><p className="workspace-kicker">Inventory planning · AUD</p><h2>Restock plan</h2></div>
            <div className="rp-actions">
                <label>Holiday<select value={holiday} onChange={e => refresh({ ...settings, holiday: e.target.value })}>{HOLIDAYS.map(h => <option key={h}>{h}</option>)}</select></label>
                <label>Target year<select value={targetYr} onChange={e => refresh({ ...settings, targetYr: Number(e.target.value) })}>{years.map(y => <option key={y}>{y}</option>)}</select></label>
                <label>Forecast method<select value={basis} onChange={e => setSettings({ ...settings, basis: e.target.value as Baseline })}>
                    {(['recent', 'p75'] as const).map(key => <option key={key} value={key} disabled={!!plans && !plans[key]}>{basisName(key)}</option>)}
                </select></label>
                <button onClick={() => refresh(settings)} disabled={!plans && !error}>Refresh</button>
            </div>
        </header>
        {error ? <p role="alert" className="rp-note">{error} <button onClick={() => refresh(settings)}>Retry</button></p> : !active ? <p role="status" className="rp-box">Loading forecasts for {holiday} {targetYr}…</p> : <>
            <div className="rp-context">
                {win && <span><b>Sales window</b> {win.d_window_start} – {win.d_window_end}{win.estimated && ' (estimated)'}</span>}
                {basis === 'recent' && info ? <span><b>{early ? 'Early estimate · latest snapshot' : 'Pre-window baseline'}</b> {info.recent_start} – {info.recent_end} · {info.observed_days}/56 days used</span>
                    : <span><b>Historical windows</b> {active.meta.history_years?.join(' / ')}</span>}
            </div>
            {plans?.notice && <p role="status" className="rp-note">{plans.notice}</p>}
            <Workspace key={scope} {...{ active, other, scope, legacyScope, basis }} rate={sellThrough} changeRate={rate => setSettings({ ...settings, sellThrough: rate })} />
        </>}
    </section>
}

function matches(item: Line, filter: Filter) {
    switch (filter) {
        case 'attention': return item.pending && item.rank < 3
        case 'price': return item.pending && item.price == null
        case 'gap': return item.pending && item.gap
        case 'stock': return item.stockAssumed && !item.edit.skipped
        case 'ready': return item.status === 'Ready'
        case 'confirmed': return item.confirmed
        case 'skipped': return item.edit.skipped
        default: return true
    }
}

function Workspace({ active, other, basis, scope, legacyScope, rate, changeRate }: {
    active: Forecast; other?: Forecast; basis: Baseline; scope: string; legacyScope: string; rate: number; changeRate: (rate: number) => void
}) {
    const { rows, meta } = active
    const [drafts, setDrafts] = useState(() => readDrafts(scope, legacyScope))
    const [storageError, setStorageError] = useState(false)
    const [filter, setFilter] = useState<Filter>('all')
    const [category, setCategory] = useState('all')
    const [query, setQuery] = useState('')
    const [sort, setSort] = useState<Sort>({ key: 'rank', desc: false })
    const showSplit = basis !== 'recent'
    useEffect(() => {
        if (!showSplit && (sort.key === 'baseline' || sort.key === 'increment')) setSort({ key: 'rank', desc: false })
    }, [showSplit, sort.key])
    const [cards, setCards] = useState(() => window.matchMedia('(max-width: 680px)').matches)
    const [page, setPage] = useState(1)
    const [selected, setSelected] = useState<Line>()
    const [preview, setPreview] = useState<'all' | 'confirmed'>()
    const [insights, setInsights] = useState(false)
    const [compareOpen, setCompareOpen] = useState(false)
    const [batch, setBatch] = useState(false)
    const [feedback, setFeedback] = useState('')
    const alternates = useMemo(() => new Map(other?.rows.map(row => [row.product_code, row])), [other])
    const lines = useMemo(() => rows.map(r => line(r, alternates.get(r.product_code), drafts[r.product_code], rate)), [rows, alternates, drafts, rate])
    const categories = [...new Set(rows.map(r => r.biz_group))].sort()
    const totals = summary(lines)
    const confirmed = lines.filter(l => l.confirmed)
    const order = summary(confirmed)
    const needle = query.trim().toLowerCase()
    const scoped = lines.filter(({ row }) => (category === 'all' || row.biz_group === category) && `${row.name ?? ''} ${row.product_code}`.toLowerCase().includes(needle))
    const shown = scoped.filter(l => matches(l, filter)).sort(compare(sort))
    const pages = Math.max(1, Math.ceil(shown.length / pageSize))
    const current = Math.min(page, pages)
    const start = (current - 1) * pageSize
    const visible = shown.slice(start, start + pageSize)
    const ready = visible.filter(l => l.status === 'Ready' && l.canConfirm)
    const attention = lines.filter(l => matches(l, 'attention'))
    const paired = lines.filter(l => l.other != null)
    const gaps = lines.filter(l => matches(l, 'gap'))
    function save(changes: Record<string, Draft>) {
        const updated = { ...drafts, ...changes }
        setDrafts(updated)
        try { sessionStorage.setItem(scope, JSON.stringify(updated)); setStorageError(false) } catch { setStorageError(true) }
        setSelected(undefined)
        setBatch(false)
    }
    function showFilter(next: Filter, reset = false) {
        if (reset) { setCategory('all'); setQuery('') }
        setFilter(next); setPage(1); setFeedback(''); setBatch(false)
    }
    function sortBy(key: SortKey) {
        setSort({ key, desc: key === sort.key ? !sort.desc : key !== 'rank' && key !== 'name' })
        setPage(1); setBatch(false)
    }
    return <>
        <div className="rp-metrics">
            <div><span>Estimated purchase cost</span><strong>{totals.priced ? money(totals.cost) : '—'}</strong><small>{num(totals.priced)} priced · {totals.unpriced} unpriced</small></div>
            <div><span>Planned units</span><strong>{num(totals.units)}</strong><small>Across {num(lines.length)} listed SKUs</small></div>
            <button onClick={() => showFilter('attention', true)}><span>Needs review →</span><strong>{num(attention.length)}</strong><small>Price, large gap or history</small></button>
            <div><span>Leftover value</span><strong>{totals.priced ? money(totals.balance) : '—'}</strong><small>At {rate}% sold · priced lines</small></div>
        </div>
        <div className="rp-between rp-strip">
            <span>{showSplit
                ? `Whole plan · Regular ${num(totals.regular)} + Holiday increment ${num(totals.increment)} units · ${num(totals.assumed)} SKUs assume 0 available units. Click Available or Regular cover to edit. Unverified costs excluded.`
                : `Whole plan · ${num(totals.assumed)} SKUs assume 0 available units. Click Available or Regular cover to edit. Unverified costs excluded.`}</span>
            <div className="rp-actions"><button aria-expanded={compareOpen} disabled={!other} onClick={() => setCompareOpen(!compareOpen)}>Compare methods</button>
                <details className="rp-scenario"><summary>Sell-through · {rate}%</summary><div className="rp-box">
                    <label>Share sold · {rate}%<input type="range" min="1" max="100" value={rate} onChange={e => changeRate(Number(e.target.value))} /></label>
                    <div className="rp-actions">{[60, 70, 85, 100].map(n => <button key={n} aria-pressed={n === rate} onClick={() => changeRate(n)}>{n}%</button>)}</div>
                    <p>Changes the scenario, not the order. {num(totals.comparable)} SKUs with both prices.</p>
                    <div className="rp-between">Expected sales <b>{currency(totals.sales)}</b></div>
                    <div className="rp-between">Gross profit on sold units <b>{currency(totals.profit)}</b></div>
                    <div className="rp-between">Sales less full purchase cost <b>{currency(totals.cash)}</b></div>
                </div></details>
            </div>
        </div>
        {compareOpen && other && <div className="rp-box rp-compare">
            <div className="rp-between"><h3>Demand before stock · {num(paired.length)} shared SKUs</h3><button onClick={() => showFilter('gap', true)}>Review {gaps.length} large gaps</button></div>
            <div className="rp-pair"><div><small>{basisName(basis)}</small><strong>{num(paired.reduce((s, l) => s + l.demand, 0))} units</strong>{num(rows.length - paired.length)} only in this list</div>
                <div><small>{basisName(basis === 'recent' ? 'p75' : 'recent')}</small><strong>{num(paired.reduce((s, l) => s + l.other!.order_qty, 0))} units</strong>{num(other.rows.length - paired.length)} only in this list</div></div>
            <small>Each list has a $100 minimum per SKU. A missing SKU is not zero sales. Large gaps are ≥25% of the higher forecast and ≥$100. Stock, regular cover and decisions are shared across methods.</small>
            {other.meta.baseline && <small>Recent data: {other.meta.baseline.recent_start} – {other.meta.baseline.recent_end} · {other.meta.baseline.observed_days} days used.</small>}
        </div>}
        <section className="rp-box rp-list">
            <div className="rp-between"><h3>Purchase list <small>{num(shown.length)} of {num(lines.length)} SKUs</small></h3>
                <div className="rp-actions"><input type="search" aria-label="Search products" placeholder="Product name or code" value={query} onChange={e => { setQuery(e.target.value); showFilter(filter) }} />
                    <select aria-label="Category" value={category} onChange={e => { setCategory(e.target.value); showFilter(filter) }}><option value="all">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select>
                    <div className="rp-switch"><button aria-pressed={!cards} onClick={() => setCards(false)}>Table</button><button aria-pressed={cards} onClick={() => setCards(true)}>Cards</button></div>
                </div>
            </div>
            <div className="rp-between rp-tools"><div className="rp-actions">{(Object.keys(filters) as Filter[]).map(key =>
                <button key={key} aria-pressed={key === filter} onClick={() => showFilter(key)}>{filters[key]} <b>{num(scoped.filter(l => matches(l, key)).length)}</b></button>)}</div>
                {cards && <div className="rp-actions"><select value={sort.key} aria-label="Sort by" onChange={e => sortBy(e.target.value as SortKey)}>{Object.entries(showSplit ? columns : recentColumns).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><button aria-label="Reverse order" onClick={() => sortBy(sort.key)}>{sort.desc ? '↓' : '↑'}</button></div>}
            </div>
            {ready.length > 0 && <p className="rp-actions">{batch ? <><span>Confirm {ready.length} ready items on this page for {currency(summary(ready).cost)}?</span><button onClick={() => save(Object.fromEntries(ready.map(l => [l.row.product_code, { ...l.edit, confirmed: true }])))}>Confirm batch</button><button onClick={() => setBatch(false)}>Cancel</button></> : <button onClick={() => setBatch(true)}>Confirm ready on this page ({ready.length})</button>}</p>}
            {visible.length ? <RestockCards key={`${current}:${filter}:${category}:${query}:${showSplit}`} lines={visible} cards={cards} sort={sort} showSplit={showSplit} onSort={sortBy} onReview={setSelected} /> : <p className="rp-empty">No matching products. <button onClick={() => showFilter('all', true)}>Clear filters</button></p>}
            <div className="rp-between rp-pagination"><span>{shown.length ? `${num(start + 1)}–${num(start + visible.length)} of ${num(shown.length)}` : 'No results'} · List filters do not change plan totals</span>
                <div className="rp-actions"><button disabled={current <= 1} onClick={() => { setPage(current - 1); setBatch(false) }}>Previous</button>{current} / {pages}<button disabled={current >= pages} onClick={() => { setPage(current + 1); setBatch(false) }}>Next</button></div>
            </div>
        </section>
        <details className="rp-box" onToggle={e => setInsights(e.currentTarget.open)}><summary>Forecast insights · previous holiday and exclusions</summary>
            {insights && <Insights meta={meta} basis={basis} onSelect={code => {
                const item = lines.find(l => l.row.product_code === code)
                setFeedback(item ? '' : `${code} is not listed for this plan.`); setSelected(item)
            }} />}
            {feedback && <p role="status">{feedback}</p>}
        </details>
        <footer className="rp-between rp-bar">
            <div aria-live="polite"><b>{num(confirmed.length)} confirmed · {num(order.units)} units · {currency(order.cost)}</b><small>{storageError ? 'Storage unavailable. Export before changing plans.' : 'This tab only · All categories and pages'}</small></div>
            <div className="rp-actions"><button disabled={!lines.length} onClick={() => setPreview('all')}>All recommendations</button><button className="rp-primary" disabled={!confirmed.length} onClick={() => setPreview('confirmed')}>Preview confirmed CSV</button></div>
        </footer>
        {selected && <RestockReview item={selected} basis={basis} rate={rate} showSplit={showSplit} close={() => setSelected(undefined)} save={draft => save({ [selected.row.product_code]: draft })} />}
        {preview && <ExportPreview lines={preview === 'confirmed' ? confirmed : lines} meta={meta} basis={basis} rate={rate} confirmedOnly={preview === 'confirmed'} close={() => setPreview(undefined)} />}
    </>
}

function Insights({ meta, basis, onSelect }: { meta: ForecastMeta; basis: Baseline; onSelect: (code: string) => void }) {
    const year = Math.max(...(meta.history_years ?? []))
    const [rows, setRows] = useState<ForecastRow[]>()
    const [label, setLabel] = useState('')
    useEffect(() => {
        if (!Number.isFinite(year)) return
        let active = true
        load(meta.holiday, year, basis).then(data => {
            if (!active) return
            setRows(data.rows.filter(r => (r.actual_qty ?? 0) > 0))
            setLabel(basisName(isRecent(data) ? 'recent' : 'p75'))
        }).catch(() => { if (active) setRows([]) })
        return () => { active = false }
    }, [meta.holiday, year, basis])
    const excluded = meta.excluded
    return <>
        {excluded && <p>Excluded: {num(excluded.no_purchase_price)} without purchase price · {num(excluded.below_min_amount)} below $100 · {num(excluded.not_significant)} without a stable seasonal signal · {num(excluded.not_sold_last_year)} not sold last year.</p>}
        {!Number.isFinite(year) || (rows && rows.length < 2) ? <p>Previous-window comparison unavailable.</p> : !rows ? <p>Loading comparison…</p> : <>
            <h3>{year} forecast vs actual · {label}</h3><ForecastVsActualChart rows={rows} onSelect={onSelect} />
        </>}
    </>
}
