import { imageUrl } from '../api'
import { num, initialOf } from '../format'
import { currency, type Line } from '../restock'
import ThumbPreview from './ThumbPreview'
import '../styles/RestockCards.css'

export const columns = {
    name: 'Product', demand: 'Forecast', stock: 'Available', suggestion: 'Suggested',
    quantity: 'Order qty', cost: 'Plan cost', rank: 'Status',
}
export type SortKey = keyof typeof columns
export interface Sort { key: SortKey; desc: boolean }

export function compare(sort: Sort) {
    return (a: Line, b: Line) => {
        const key = sort.key
        const left = key === 'name' ? a.row.name ?? a.row.product_code : a[key]
        const right = key === 'name' ? b.row.name ?? b.row.product_code : b[key]
        if (left == null || right == null) return Number(left == null) - Number(right == null)
        const diff = typeof left === 'string' ? left.localeCompare(String(right)) : left - Number(right)
        return diff * (sort.desc ? -1 : 1) || (b.cost ?? 0) - (a.cost ?? 0) || a.row.product_code.localeCompare(b.row.product_code)
    }
}

interface Props {
    lines: Line[]
    cards: boolean
    sort: Sort
    onSort: (key: SortKey) => void
    onReview: (item: Line) => void
}

// Both layouts share the same page, sort order, amounts and review actions.
export default function RestockCards({ lines, cards, sort, onSort, onReview }: Props) {
    return <div className={cards ? 'rp-cards' : 'rp-table'}>
        <table aria-label="Purchase list">
            <thead><tr>{(Object.keys(columns) as SortKey[]).map(key =>
                <th key={key} scope="col" aria-sort={key !== sort.key ? undefined : sort.desc ? 'descending' : 'ascending'}>
                    <button onClick={() => onSort(key)}>{columns[key]} {key === sort.key && (sort.desc ? '↓' : '↑')}</button>
                </th>)}<th scope="col">Action</th></tr></thead>
            <tbody>{lines.map(item => {
                const { row, stock, demand, suggestion, quantity, cost, status, confirmed, edit } = item
                const src = imageUrl(row.image)
                return <tr key={row.product_code}>
                    <td><div className="rp-product">
                        {src ? <ThumbPreview src={src} alt={row.name ?? row.product_code} /> : <span aria-hidden="true">{initialOf(row.name, row.product_code)}</span>}
                        <button onClick={() => onReview(item)}><strong title={row.name ?? row.product_code}>{row.name ?? row.product_code}</strong>
                            <small>{row.product_code} · {row.biz_group}{row.evidence_status && <> · <span className={`rp-ev rp-ev-${row.evidence_status}`}>{row.evidence_status}</span></>}</small></button>
                    </div></td>
                    <td data-label="Forecast">{num(demand)}{item.gap && <small>Alt. {num(item.other?.order_qty)}</small>}</td>
                    <td data-label="Available"><button className="rp-text" aria-label={`Edit stock for ${row.product_code}`} onClick={() => onReview(item)}>{num(stock)}</button>
                        {item.stockAssumed && <small>Assumed</small>}</td>
                    <td data-label="Suggested">{num(suggestion)}</td>
                    <td data-label="Order qty"><button className="rp-qty" aria-label={`Edit quantity for ${row.product_code}`} onClick={() => onReview(item)}>{num(quantity)}</button>
                        {edit.quantity != null && !edit.skipped && <small>Adjusted</small>}</td>
                    <td data-label="Plan cost"><strong>{currency(cost)}</strong></td>
                    <td><span className={`rp-tag ${confirmed ? 'rp-good' : item.rank < 3 ? 'rp-warn' : ''}`}>{status}</span></td>
                    <td><button onClick={() => onReview(item)}>{confirmed || edit.skipped ? 'Edit' : 'Review'}</button></td>
                </tr>
            })}</tbody>
        </table>
    </div>
}
