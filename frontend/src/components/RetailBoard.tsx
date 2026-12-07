import '../styles/RetailBoard.css'

interface BoardTab {
    id: string
    label: string
    ready: boolean
}

/** 参照 COO / STC 给的参考版面：顶部标题 + 分区 tab，一行 KPI，2×2 面板。
 *  目前只有骨架，四个面板的内容按红框标注逐个补。 */
const BOARD_TABS: BoardTab[] = [
    { id: 'revenue', label: 'Revenue & Profit/Loss Performance', ready: true },
    { id: 'returns', label: 'Returns & Revenue Leakage', ready: false },
    { id: 'promotions', label: 'Promotions Effectiveness', ready: false },
    { id: 'delivery', label: 'Shipment & Delivery Analysis', ready: false },
]

const KPIS = [
    { key: 'revenue', label: 'Total revenue' },
    { key: 'profit', label: 'Gross profit' },
    { key: 'orders', label: 'Total orders' },
    { key: 'customers', label: 'Total customers' },
    { key: 'units', label: 'Total units' },
]

interface Panel {
    id: string
    title: string
    note: string
}

const PANELS: Panel[] = [
    { id: 'phase', title: 'Before / during / after the holiday', note: 'daily sales aligned on the holiday day (c_calendar + c_daily_store)' },
    { id: 'category', title: 'Revenue by category', note: 'holiday index per business group (c_index_dow)' },
    { id: 'movers', title: 'Top movers', note: 'SKU uplift against the weekday baseline (c_sku_lift)' },
    { id: 'restock', title: 'Restock summary', note: 'order quantities and cost from the restock plan' },
]

export default function RetailBoard() {
    return (
        <div className="board">
            <header className="board-head">
                <div className="board-headline">
                    <h2 className="board-title">Christmas Retail Sales &amp; Marketing Analysis</h2>
                    <p className="board-sub">
                        skeleton layout · 2022-12-01 – 2026-10-22 · figures are placeholders until wired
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
                    <span className="board-range">2022-12-01 → 2026-10-22</span>
                </div>
            </header>

            <section className="board-kpis" aria-label="Headline figures">
                {KPIS.map((k) => (
                    <div key={k.key} className="board-kpi">
                        <div className="board-kpi-value">—</div>
                        <div className="board-kpi-label">{k.label}</div>
                    </div>
                ))}
            </section>

            <section className="board-grid">
                {PANELS.map((p) => (
                    <article key={p.id} className="board-panel">
                        <h3 className="board-panel-title">{p.title}</h3>
                        <div className="board-placeholder">
                            <span className="board-placeholder-dot" aria-hidden="true" />
                            <span>{p.note}</span>
                        </div>
                    </article>
                ))}
            </section>
        </div>
    )
}
