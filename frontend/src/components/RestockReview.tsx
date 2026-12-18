import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Baseline, ForecastMeta } from '../api'
import { basisName, csv, currency, line, summary, type Draft, type Line } from '../restock'
import { num } from '../format'

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
    const ref = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        const dialog = ref.current!
        dialog.showModal()
        return () => dialog.close()
    }, [])
    return <dialog ref={ref} className="rp-panel" aria-label={title} onCancel={close}>
        <header className="rp-between"><h3>{title}</h3><button type="button" onClick={close}>Close</button></header>
        {children}
    </dialog>
}

interface ReviewProps {
    item: Line
    basis: Baseline
    rate: number
    showSplit: boolean
    save: (draft: Draft) => void
    close: () => void
}

export default function RestockReview({ item, basis, rate, showSplit, save, close }: ReviewProps) {
    const { row, other, edit } = item
    const [stock, setStock] = useState(String(item.stock))
    const [stockEdited, setStockEdited] = useState(false)
    const stockValid = stock !== '' && Number.isInteger(Number(stock)) && Number(stock) >= 0 && Number(stock) <= 9999999
    const [cover, setCover] = useState(String(item.regularCover))
    const coverValid = cover === '' || (Number.isInteger(Number(cover)) && Number(cover) >= 0 && Number(cover) <= 9999999)
    const [price, setPrice] = useState(String(edit.price ?? ''))
    const [manual, setManual] = useState(String(edit.quantity ?? ''))
    const draft = {
        source: edit.source, stock: stockValid && (stockEdited || !item.stockAssumed) ? Number(stock) : undefined,
        regular_cover_qty: coverValid && cover !== '' ? Number(cover) : undefined,
        price: price === '' ? undefined : Number(price), quantity: manual === '' ? undefined : Number(manual),
    }
    const next = line(row, other, draft, rate)
    const badPrice = row.price_check !== 'ok' || !row.unit_price || row.unit_price < 0
    const history = basis === 'p75' ? row : other
    const weeks = (basis === 'recent' ? row : other)?.recent_weekly
    const alternate = basis === 'recent' ? 'p75' : 'recent'
    return <Panel close={close} title="Review product">
        <form onSubmit={e => { e.preventDefault(); if (stockValid && next.canConfirm) save({ ...draft, confirmed: true }) }}>
            <div className="rp-body">
                <h2>{row.name ?? row.product_code}</h2>
                <small>{row.product_code} · {row.biz_group} · {row.category}</small>
                {row.evidence_status && <p className="rp-note">
                    Phase evidence (latest history year): <b>{row.evidence_status}</b>
                    {row.qty_before != null && ` · lead-up ${num(row.qty_before)} / core ${num(row.qty_during ?? 0)} / tail ${num(row.qty_after ?? 0)} units`}
                    {row.base_qty_per_day != null && ` · normal day ${num(row.base_qty_per_day, 1)} units`}
                </p>}
                <div className="rp-pair">
                    <div><small>{basisName(basis)}</small><strong>{num(item.demand)} units</strong></div>
                    <div><small>{basisName(alternate)}</small><strong>{other ? `${num(other.order_qty)} units` : 'Not listed'}</strong></div>
                </div>
                {showSplit && <p className="rp-note">
                    Demand split: {num(item.demand)} total = {num(item.baseline)} regular + {num(item.increment)} holiday increment
                    {item.belowNormal && item.normalBaseline != null && ` · below normal run-rate (${num(item.normalBaseline)})`}.
                </p>}
                {next.delta != null ? <p>Alternative: {next.delta > 0 ? '+' : ''}{num(next.delta)} units{next.impact != null && ` · ${currency(next.impact)} difference before stock`}.</p>
                    : <p>No matching recommendation. Missing results are not zero demand.</p>}
                {item.volatile && <p className="rp-note">Check past sales: limited history, an outlier or a large swing between years.</p>}
                <h4>Sales history · units</h4>
                <p>{row.hist.map(h => `${h.yr}: ${num(h.qty, 2)}`).join('  /  ') || 'No historical sales'}</p>
                {history && <small>Historical basis: {history.method === 'last_year' ? 'last complete year' : `category P${Math.round(history.quantile * 100)}`}.</small>}
                {weeks?.length ? <p>Recent weeks, oldest first<br />{weeks.map(v => num(v, 2)).join(' · ')}</p> : null}
                <h4>Purchase decision</h4>
                <p>Unit cost: {currency(row.unit_price)} · Retail: {currency(row.retail_price)}</p>
                {badPrice && <label className="rp-note">Verify unit cost (AUD)
                    <input type="number" min="0.01" max={row.retail_price ?? 1000000} step="0.01" required value={price} onChange={e => setPrice(e.target.value)} />
                    <small>Enter a positive unit cost no higher than retail. This changes the draft only.</small>
                </label>}
                <label>Available units including timely deliveries
                    <input type="number" required min="0" max="9999999" step="1" value={stock} onChange={e => { setStock(e.target.value); setStockEdited(true); setManual('') }} />
                    <small>Inventory is not synced. The plan assumes zero unless you enter a count.</small>
                </label>
                <label>Regular replenishment cover
                    <input type="number" min="0" max="9999999" step="1" value={cover} onChange={e => { setCover(e.target.value); setManual('') }} />
                    <small>Units already covered by the store's normal replenishment plan. Default 0; deducted from the suggestion.</small>
                </label>
                <p>{stockValid && coverValid ? `Net replenish: ${num(next.demand)} total − ${num(next.stock)} available − ${num(next.regularCover)} regular cover → ${num(next.suggestion)} units` : 'Enter whole stock and regular cover counts of zero or more.'}</p>
                <label>Order quantity
                    <input type="number" min="0" max="9999999" step="1" disabled={!stockValid} value={manual} placeholder={stockValid ? `Use suggestion (${next.suggestion})` : 'Enter a valid stock count'} onChange={e => setManual(e.target.value)} />
                </label>
                <div className="rp-actions">
                    <button type="button" onClick={() => setManual('')}>Use suggestion</button>
                    {other && <button type="button" disabled={!stockValid} onClick={() => setManual(String(Math.max(0, other.order_qty - next.stock - next.regularCover)))}>Use {alternate === 'recent' ? '56 days' : 'history'} less stock</button>}
                </div>
                <div className="rp-pair"><div><small>Order cost</small><strong>{currency(stockValid ? next.cost : null)}</strong></div>
                    <div><small>Left over at {rate}% sold</small><strong>{stockValid ? `${num(next.leftover)} units` : '—'}</strong></div></div>
                {stockValid && next.quantity === 0 && <p>No purchase needed. Skip this item to remove it from the queue.</p>}
            </div>
            <footer className="rp-actions">
                <button type="button" onClick={() => save({ ...edit, confirmed: false, skipped: true })}>Skip item</button>
                <button type="button" disabled={!stockValid || !coverValid || next.price == null} onClick={e => { if (e.currentTarget.form?.reportValidity()) save(draft) }}>Save draft</button>
                <button className="rp-primary" disabled={!stockValid || !coverValid || !next.canConfirm}>Confirm {num(next.quantity)} units</button>
            </footer>
        </form>
    </Panel>
}

export function ExportPreview({ lines, meta, rate, basis, confirmedOnly, close }: {
    lines: Line[]; meta: ForecastMeta; rate: number; basis: Baseline; confirmedOnly: boolean; close: () => void
}) {
    const totals = summary(lines)
    const download = () => {
        const file = new Blob(['\uFEFF', csv(lines, meta, basis, rate, confirmedOnly)], { type: 'text/csv;charset=utf-8' })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(file)
        a.download = `${confirmedOnly ? 'confirmed' : 'planning'}-${meta.holiday}-${meta.target_yr}-${basis}.csv`
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(a.href), 1000)
        close()
    }
    return <Panel close={close} title={confirmedOnly ? 'Confirmed orders' : 'All recommendations'}>
        <div className="rp-body">
            <h3>{meta.holiday} · {meta.target_yr}</h3><p>{basisName(basis)} · All categories</p>
            <p className="rp-note">{confirmedOnly ? 'Confirmed products only, across all pages and filters. This does not submit an order.' : 'Planning only. Includes unreviewed and skipped products across all filters. Unverified prices are excluded from cost.'}</p>
            <h3>{num(lines.length)} SKUs · {num(totals.units)} units · {currency(totals.cost)}</h3>
            {lines.map(l => <div className="rp-preview" key={l.row.product_code}><div>{l.row.name ?? l.row.product_code}<small>{l.row.product_code} · {l.status}</small></div><span>{num(l.quantity)} × {currency(l.price)}</span></div>)}
        </div>
        <footer><button className="rp-primary" disabled={!lines.length} onClick={download}>Download CSV</button></footer>
    </Panel>
}
