import { useEffect, useState } from 'react'
import { api, type TopProductRow, type UpliftTotals } from '../api'
import { money, num } from '../format'

/** 面板 3：窗口内销量变动最大的 SKU。
 *  数据来自 /api/top-products（c_sku_lift），uplift = 窗口销售额 − 平常同期的应得销售额。
 *
 *  默认「涨」是补货名单，「跌」是不该再压货的名单——后者现有 Restock 页面完全看不到。 */

const HOLIDAY = 'Christmas & New Year'

/** c_sku_lift 里 flag='small' 就是窗口内销售额 ≤ $100 的 SKU（2025 圣诞 8,810 行里占 5,949 行）。
 *  按绝对增量排序时它们只会把榜单塞满，所以直接用同一门槛挡掉。 */
const MIN_DURING = 100
const LIMIT = 10

function signed(v: number): string {
    const abs = Math.abs(v)
    return `${v < 0 ? '−' : '+'}${money(abs)}`
}

/** 比率：seasonal 那批能到 ×400，直接写出来会撑爆一列。
 *  ratio 为 null 表示平常同期零销售（没有基线），交给 flag 说明是新品还是只在节期卖。 */
function ratioText(ratio: number | null): string {
    if (ratio == null) return '—'
    if (ratio >= 10) return '×10+'
    return `×${ratio < 0.1 ? ratio.toFixed(2) : ratio.toFixed(1)}`
}

/** 有些商品档案的 name 是占位符 "."，退回商品编码 */
function labelOf(r: TopProductRow): string {
    const name = (r.name ?? '').trim()
    return name && /[^\s.]/.test(name) ? name : r.product_code
}

interface Props {
    yr: number
}

export default function BoardMoversPanel({ yr }: Props) {
    const [dir, setDir] = useState<'desc' | 'asc'>('desc')
    const [rows, setRows] = useState<TopProductRow[]>([])
    const [totals, setTotals] = useState<UpliftTotals | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(null)
        api.topProducts(HOLIDAY, yr, LIMIT, dir, MIN_DURING)
            .then((res) => {
                if (cancelled) return
                setRows(res.data)
                setTotals((res.meta as { totals?: UpliftTotals }).totals ?? null)
            })
            .catch((e: unknown) => {
                if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load the movers')
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [yr, dir])

    return (
        <div className="board-movers">
            <div className="board-cat-head">
                <span className="board-cat-sub">
                    {loading && rows.length === 0
                        ? 'loading…'
                        : totals
                          ? `${signed(totals.net_uplift)} net · ${num(totals.skus_up)} SKUs up / ${num(totals.skus_down)} down`
                          : `${rows.length} SKUs`}
                </span>
                <span className="board-years" role="group" aria-label="Direction">
                    <button
                        type="button"
                        className={dir === 'desc' ? 'board-year is-active' : 'board-year'}
                        aria-pressed={dir === 'desc'}
                        onClick={() => setDir('desc')}
                    >
                        up
                    </button>
                    <button
                        type="button"
                        className={dir === 'asc' ? 'board-year is-active' : 'board-year'}
                        aria-pressed={dir === 'asc'}
                        onClick={() => setDir('asc')}
                    >
                        down
                    </button>
                </span>
            </div>

            {error && <p className="board-phase-error">{error}</p>}

            {rows.length > 0 && (
                <ul className="board-mover-list" aria-label={`Top ${rows.length} products moving ${dir === 'desc' ? 'up' : 'down'} during the ${yr} Christmas window`}>
                    {rows.map((r) => (
                        <li key={r.product_code} className="board-mover-row" title={`${r.product_code} · ${money(r.during_sales)} during vs ${money(r.expect_sales)} expected · ${r.category}`}>
                            <span className="board-mover-name">{labelOf(r)}</span>
                            <span className={r.uplift < 0 ? 'board-mover-value is-down' : 'board-mover-value is-up'}>
                                {signed(r.uplift)}
                            </span>
                            <span className="board-mover-meta">
                                {ratioText(r.ratio)}
                                <span className="board-mover-flag"> {r.flag}</span>
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
