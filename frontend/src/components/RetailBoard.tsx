import { useEffect, useState } from 'react'
import { api, type SummaryRow } from '../api'
import { money, num } from '../format'
import BoardPhasePanel from './BoardPhasePanel'
import '../styles/RetailBoard.css'

interface BoardTab {
    id: string
    label: string
    ready: boolean
}

/** 参照 COO / STC 给的参考版面：顶部标题 + 分区 tab，一行 KPI，2×2 面板。
 *  面板 1 已接 /api/trend，其余三个仍是占位。 */
const BOARD_TABS: BoardTab[] = [
    { id: 'revenue', label: 'Revenue & Profit/Loss Performance', ready: true },
    { id: 'returns', label: 'Returns & Revenue Leakage', ready: false },
    { id: 'promotions', label: 'Promotions Effectiveness', ready: false },
    { id: 'delivery', label: 'Shipment & Delivery Analysis', ready: false },
]

const PANELS = [
    { id: 'phase', title: 'Before / during / after the holiday', note: 'daily sales aligned on the holiday day (c_calendar + c_daily_store)' },
    { id: 'category', title: 'Revenue by category', note: 'holiday index per business group (c_index_dow)' },
    { id: 'movers', title: 'Top movers', note: 'SKU uplift against the weekday baseline (c_sku_lift)' },
    { id: 'restock', title: 'Restock summary', note: 'order quantities and cost from the restock plan' },
]

export default function RetailBoard() {
    const [summary, setSummary] = useState<SummaryRow | null>(null)

    useEffect(() => {
        let cancelled = false
        api.summary()
            .then((res) => {
                if (!cancelled) setSummary(res.data[0] ?? null)
            })
            .catch(() => {
                // 接口挂了就保持占位，不把整页打断
            })
        return () => {
            cancelled = true
        }
    }, [])

    const basket =
        summary && summary.orders > 0 && summary.revenue > 0
            ? `$${(summary.revenue / summary.orders).toFixed(2)}`
            : '—'

    const kpis = [
        { key: 'revenue', label: 'Total revenue', value: money(summary?.revenue), hint: 'Net sales in the snapshot, refunds already netted out.' },
        {
            key: 'profit',
            label: 'Gross margin',
            value: summary?.margin_pct == null ? '—' : `${summary.margin_pct.toFixed(1)}%`,
            // 成本只有 88% 的销售额能对上，外推到全店会是编数字，所以只报毛利率
            hint: summary?.gross_profit == null
                ? 'No purchase price found for the sold SKUs.'
                : `Gross profit ${money(summary.gross_profit)} on ${money(summary.covered_sales)} of sales whose cost is known (${summary.cost_coverage_pct}% of revenue). COGS = units × latest purchase price; MANKEUMI in-house meat has no purchase records, so this is not extrapolated to the whole store.`,
        },
        { key: 'orders', label: 'Total invoices', value: num(summary?.orders), hint: 'One invoice per basket, not per line.' },
        { key: 'basket', label: 'Average basket', value: basket, hint: 'Revenue ÷ invoices. Includes wholesale invoices, so it is not a typical shopper basket.' },
        { key: 'units', label: 'Total units', value: num(summary?.units), hint: 'Units sold, not cartons.' },
    ]

    return (
        <div className="board">
            <header className="board-head">
                <div className="board-headline">
                    <h2 className="board-title">Christmas Retail Sales &amp; Marketing Analysis</h2>
                    <p className="board-sub">
                        {summary
                            ? `snapshot ${summary.d_start} – ${summary.d_end} · 3 of 4 panels still placeholders`
                            : 'skeleton layout · 2022-12-01 – 2026-10-22 · 3 of 4 panels still placeholders'}
                    </p>
                </div>
                <div className="board-head-right">
                    <nav className="board-nav" aria-label="Board sections">
                        {BOARD_TABS.map((t) => (
                            <button
                                key={t.id}
                                type="button"
                                className={t.ready ? 'board-pill board-pill--on' : 'board-pill'}
                                disabled={!t.ready}
                                title={t.ready ? undefined : 'Not built yet'}
                            >
                                {t.label}
                            </button>
                        ))}
                    </nav>
                    <span className="board-range">
                        {summary ? `${summary.d_start} → ${summary.d_end}` : '2022-12-01 → 2026-10-22'}
                    </span>
                </div>
            </header>

            <section className="board-kpis" aria-label="Headline figures">
                {kpis.map((k) => (
                    <div key={k.key} className="board-kpi" title={k.hint}>
                        <div className="board-kpi-value">{k.value}</div>
                        <div className="board-kpi-label">{k.label}</div>
                    </div>
                ))}
            </section>

            <section className="board-grid">
                {PANELS.map((p) => (
                    <article key={p.id} className="board-panel">
                        <h3 className="board-panel-title">{p.title}</h3>
                        {p.id === 'phase' ? (
                            <BoardPhasePanel />
                        ) : (
                            <div className="board-placeholder">
                                <span className="board-placeholder-dot" aria-hidden="true" />
                                <span>{p.note}</span>
                            </div>
                        )}
                    </article>
                ))}
            </section>
        </div>
    )
}
