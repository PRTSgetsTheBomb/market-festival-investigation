import { useEffect, useMemo, useState } from 'react'
import { api, type ComparisonRow } from '../api'
import { money } from '../format'

/** 面板 2：圣诞窗口里各品类的表现，指数 = 窗口日均 ÷ 平常同星期几的日均。
 *  数据来自 /api/comparison（c_index_dow），各品类 sales_day × days 加起来就是面板 1 的 during 总额。
 *
 *  只画指数会误导：Baby 指数 1.67 但一天只卖 $26，所以金额与占比必须同时在场，
 *  排序默认按窗口收入（钱从哪来），可切到按指数（谁反应最大）。 */

const HOLIDAY = 'Christmas & New Year'

/** 与 ComparisonChart 同一套三档语义，两个视图对同一组数字的说法要一致 */
function tone(idx: number): 'hot' | 'warm' | 'cold' {
    return idx >= 1.2 ? 'hot' : idx >= 1 ? 'warm' : 'cold'
}

/** 条形以 1.00 为中心左右展开：右 = 高于平常，左 = 低于平常。
 *  相对 1.00 的偏差满格算 0.75 倍，否则 1.14 与 1.21 在 0–2 的轴上肉眼分不出来。 */
const MAX_DEV = 0.75

function bar(idx: number): { left: number; width: number } {
    const dev = Math.max(-MAX_DEV, Math.min(MAX_DEV, idx - 1))
    const width = (Math.abs(dev) / MAX_DEV) * 50
    return { left: dev >= 0 ? 50 : 50 - width, width }
}

type SortKey = 'sales' | 'index'

interface Props {
    yr: number
}

export default function BoardCategoryPanel({ yr }: Props) {
    const [rows, setRows] = useState<ComparisonRow[]>([])
    const [sort, setSort] = useState<SortKey>('sales')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(null)
        api.comparison(HOLIDAY, yr)
            .then((res) => {
                if (!cancelled) setRows(res.data)
            })
            .catch((e: unknown) => {
                if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load the category index')
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [yr])

    const view = useMemo(() => {
        const withTotal = rows.map((r) => ({ ...r, total: r.sales_day * r.days }))
        const total = withTotal.reduce((s, r) => s + r.total, 0)
        const maxDays = withTotal.reduce((m, r) => Math.max(m, r.days), 0)
        // 未指定排序时按金额：先说钱从哪来，再看谁涨得多
        const sorted = [...withTotal].sort((a, b) => (sort === 'sales' ? b.total - a.total : b.idx - a.idx))
        // 只有部分日期有销售的品类：指数是拿更少的天数平均出来的
        const partial = sorted.filter((r) => r.days < maxDays)
        return { sorted, total, maxDays, partial }
    }, [rows, sort])

    const { sorted, total, maxDays, partial } = view

    return (
        <div className="board-cat">
            <div className="board-cat-head">
                <span className="board-cat-sub">
                    {loading && rows.length === 0
                        ? 'loading…'
                        : `${rows.length} categories · ${money(total)} during the window`}
                </span>
                <span className="board-years" role="group" aria-label="Sort categories">
                    <button
                        type="button"
                        className={sort === 'sales' ? 'board-year is-active' : 'board-year'}
                        aria-pressed={sort === 'sales'}
                        onClick={() => setSort('sales')}
                    >
                        $
                    </button>
                    <button
                        type="button"
                        className={sort === 'index' ? 'board-year is-active' : 'board-year'}
                        aria-pressed={sort === 'index'}
                        onClick={() => setSort('index')}
                    >
                        index
                    </button>
                </span>
            </div>

            {error && <p className="board-phase-error">{error}</p>}

            {rows.length > 0 && (
                <table className="board-cat-table" aria-label={`Category performance for the ${yr} Christmas window, ordered by ${sort === 'sales' ? 'window revenue' : 'index'}`}>
                    <thead>
                        <tr>
                            <th scope="col">Category</th>
                            <th scope="col">vs a normal day</th>
                            <th scope="col" className="board-cat-num">$/day</th>
                            <th scope="col" className="board-cat-num">Share</th>
                        </tr>
                    </thead>
                    <tbody>
                        {sorted.map((r) => {
                            const share = total > 0 ? (r.total / total) * 100 : 0
                            const shareText =
                                share >= 10 ? String(Math.round(share))
                                : share >= 0.1 ? share.toFixed(1)
                                : share > 0 ? '<0.1'
                                : '0'
                            const { left, width } = bar(r.idx)
                            return (
                                <tr
                                    key={r.biz_group}
                                    title={`${r.biz_group}: ${money(r.sales_day)}/day vs ${money(r.expect_day)} on a normal weekday · ${money(r.total)} over ${r.days} day(s)`}
                                >
                                    <th scope="row">
                                        {r.biz_group}
                                        {/* 该品类只有部分日期有销售（如 In-store Food 只在节中卖过 1 天），指数参考价值打折 */}
                                        {r.days < maxDays && (
                                            <span className="board-cat-partial" title={`only ${r.days} of ${maxDays} days have sales`}>
                                                †
                                            </span>
                                        )}
                                    </th>
                                    <td className="board-cat-bar-cell">
                                        <span className="board-cat-bar">
                                            <span className="board-cat-track" aria-hidden="true">
                                                <span
                                                    className={`board-cat-fill is-${tone(r.idx)}`}
                                                    style={{ left: `${left}%`, width: `${width}%` }}
                                                />
                                            </span>
                                            <span className="board-cat-idx">{r.idx.toFixed(2)}</span>
                                        </span>
                                    </td>
                                    <td className="board-cat-num">{money(r.sales_day)}</td>
                                    <td className="board-cat-num board-cat-share">{shareText}%</td>
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            )}

            {/* 只有 hover 才看得懂的符号等于没解释，所以把有问题的品类逐个点名 */}
            {partial.length > 0 && (
                <p className="board-cat-note">
                    <span className="board-cat-mark" aria-hidden="true">†</span>{' '}
                    {partial.map((r) => `${r.biz_group} ${r.days}/${maxDays}`).join(', ')} — no sales on the other days,
                    so the index averages fewer days and is only indicative.
                </p>
            )}
        </div>
    )
}
