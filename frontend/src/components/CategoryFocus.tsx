import { useEffect, useState } from 'react'
import { api, type ComparisonRow, type TrendRow } from '../api'
import { money } from '../format'
import BoardPhasePanel from './BoardPhasePanel'
import BoardTopProductsPanel from './BoardTopProductsPanel'

/** 分类下钻：一个节日 × 一个品类。
 *
 *  分类层的数据（指数 / 窗口金额）已经由 Board 从 c_index_dow 拿到，这里不重复请求；
 *  日曲线用 /api/trend?biz_group=（c_calendar + c_daily_group），
 *  商品清单用 /api/top-products?biz_group=（c_sku_lift）。
 *  两层的分组名都来自同一套 biz_group 映射，所以「分类合计」与「商品合计」能对上。 */

interface Props {
    holiday: string
    yr: number
    row: ComparisonRow
    /** 全店窗口总额，用来算这个品类的占比 */
    storeTotal: number
    onClose: () => void
}

export default function CategoryFocus({ holiday, yr, row, storeTotal, onClose }: Props) {
    const [rows, setRows] = useState<TrendRow[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(null)
        api.trend(holiday, row.biz_group, yr)
            .then((res) => {
                if (!cancelled) setRows(res.data)
            })
            .catch((e: unknown) => {
                if (!cancelled) {
                    setRows([])
                    setError(e instanceof Error ? e.message : 'Could not load this category')
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [holiday, yr, row.biz_group])

    const total = row.sales_day * row.days
    const share = storeTotal > 0 ? (total / storeTotal) * 100 : 0
    const shareText = share >= 10 ? String(Math.round(share)) : share >= 0.1 ? share.toFixed(1) : '<0.1'

    return (
        <section className="board-focus" aria-label={`${row.biz_group} in ${holiday} ${yr}`}>
            <header className="board-focus-head">
                <div>
                    <h3 className="board-focus-title">
                        {row.biz_group}
                        <span className="board-focus-sep">·</span>
                        <span className="board-focus-holiday">{holiday} {yr}</span>
                    </h3>
                    <p className="board-focus-stats">
                        <b>{money(row.sales_day)}</b>/day during
                        <span className="board-focus-sep">·</span>
                        <b>{money(row.expect_day)}</b> on a normal weekday
                        <span className="board-focus-sep">·</span>
                        weekday-matched index <b>{row.idx.toFixed(2)}</b>
                        <span className="board-focus-sep">·</span>
                        <b>{money(total)}</b> over {row.days} {row.days === 1 ? 'day' : 'days'}
                        <span className="board-focus-sep">·</span>
                        {shareText}% of the store
                    </p>
                </div>
                <button type="button" className="board-focus-close" onClick={onClose} aria-label="Close the category view">
                    ×
                </button>
            </header>

            <div className="board-focus-block">
                <h4 className="board-focus-sub">
                    Daily sales
                    <span className="board-focus-hint">
                        {' '}— this category only. Before / during / after are raw averages of the
                        window, so they will not match the weekday-matched index above.
                    </span>
                </h4>
                <BoardPhasePanel
                    holiday={`${row.biz_group} · ${holiday}`}
                    yr={yr}
                    rows={rows}
                    loading={loading}
                    error={error}
                />
            </div>

            <div className="board-focus-block">
                <h4 className="board-focus-sub">
                    Products to watch
                    <span className="board-focus-hint"> — ranked by extra dollars against a normal weekday</span>
                </h4>
                <BoardTopProductsPanel holiday={holiday} yr={yr} bizGroup={row.biz_group} />
            </div>
        </section>
    )
}
