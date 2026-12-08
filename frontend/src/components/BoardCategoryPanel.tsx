import { useEffect, useMemo, useState } from 'react'
import { api, type ComparisonRow } from '../api'
import { money } from '../format'

/** 面板 2：窗口里各品类的表现，指数 = 窗口日均 ÷ 平常同星期几的日均。
 *  数据来自 /api/comparison（c_index_dow），各品类 sales_day × days 加起来就是面板 1 的 during 总额。
 *
 *  只画指数会误导：Baby 指数 1.67 但一天只卖 $26，所以金额与占比必须同时在场，
 *  排序默认按窗口收入（钱从哪来），可切到按指数（谁反应最大）。 */

/** 与 ComparisonChart 同一套三档语义，两个视图对同一组数字的说法要一致 */
function tone(idx: number): 'hot' | 'warm' | 'cold' {
    return idx >= 1.2 ? 'hot' : idx >= 1 ? 'warm' : 'cold'
}

/** 条形以 1.00 为中心左右展开：右 = 高于平常，左 = 低于平常。
 *
 *  刻度按当前数据自适应。写死上限会把 1.93、2.38、4.17 画成三条一样长的满格条
 *  —— 指数的全部信息就在「比 1 高多少」上，饱和等于把数据抹平。
 *  取 0.5 的整数倍做上限，既留出可读的最小刻度，也保证不同年份之间不会因为
 *  一个异常值就把其余各组压成一条线。 */
const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]

function niceCeil(v: number): number {
    for (const s of STEPS) if (v <= s) return s
    return STEPS[STEPS.length - 1]
}

function bar(idx: number, maxDev: number): { left: number; width: number } {
    const dev = Math.max(-maxDev, Math.min(maxDev, idx - 1))
    const width = (Math.abs(dev) / maxDev) * 50
    return { left: dev >= 0 ? 50 : 50 - width, width }
}

/** 占窗口收入的百分比；表里的行和脚注用同一个格式，避免两处说法不一致 */
function shareText(part: number, whole: number): string {
    const pct = whole > 0 ? (part / whole) * 100 : 0
    if (pct >= 10) return String(Math.round(pct))
    if (pct >= 0.1) return pct.toFixed(1)
    return pct > 0 ? '<0.1' : '0'
}

/** 窗口总额低于这个数的品类，指数基本是噪音：一天几包货，多卖一包指数就跳十几个点。
 *  $205 的盘子涨 67% 仍然只有 $205，和 $278k 的 Fresh & Frozen 涨 21% 不是一回事。 */
const SMALL_BASE = 1000

type SortKey = 'sales' | 'index'

interface Props {
    holiday: string
    yr: number
    /** 点品类名时回传整行数据与该节日全店窗口总额，由 Board 打开这个品类的下钻视图 */
    onPick?: (row: ComparisonRow, storeTotal: number) => void
                /** 当前下钻中的品类，用于高亮 */
    activeGroup?: string | null
}

export default function BoardCategoryPanel({ holiday, yr, onPick, activeGroup }: Props) {
    const [rows, setRows] = useState<ComparisonRow[]>([])
    const [sort, setSort] = useState<SortKey>('sales')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(null)
        api.comparison(holiday, yr)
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
    }, [holiday, yr])

    const view = useMemo(() => {
        // 条形和打印的数字必须同源：直接用原始 idx 会出现两行都写 1.40、条形却不一样长
        const withTotal = rows.map((r) => ({
            ...r,
            idx: Math.round(r.idx * 100) / 100,
            total: r.sales_day * r.days,
        }))
        const total = withTotal.reduce((s, r) => s + r.total, 0)
        const maxDays = withTotal.reduce((m, r) => Math.max(m, r.days), 0)
        // 未指定排序时按金额：先说钱从哪来，再看谁涨得多
        const sorted = [...withTotal].sort((a, b) => (sort === 'sales' ? b.total - a.total : b.idx - a.idx))
        // 只有部分日期有销售的品类：指数是拿更少的天数平均出来的
        const partial = sorted.filter((r) => r.days < maxDays)
        // 盘子太小、指数不可信的品类
        const small = sorted.filter((r) => r.total > 0 && r.total < SMALL_BASE)
        // 条形刻度跟着数据走，两侧对称（0.5 起，避免 1.1 被拉伸得像 3 倍）
        const maxDev = niceCeil(
            withTotal.reduce((m, r) => Math.max(m, Math.abs(r.idx - 1)), 0),
        )
        return { sorted, total, maxDays, partial, small, maxDev }
    }, [rows, sort])

    const { sorted, total, maxDays, partial, small, maxDev } = view

    return (
        <div className="board-cat">
            <div className="board-cat-head">
                <span className="board-cat-sub">
                    {loading && rows.length === 0
                        ? 'loading…'
                        : `${rows.length} categories · ${money(total)} during the window`}
                    {onPick && !loading && rows.length > 0 && (
                        <span className="board-cat-hint"> · click a category to drill in</span>
                    )}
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
                <table className="board-cat-table" aria-label={`Category performance for the ${yr} ${holiday} window, ordered by ${sort === 'sales' ? 'window revenue' : 'index'}`}>
                    <thead>
                        <tr>
                            <th scope="col">Category</th>
                            <th scope="col">vs a normal day</th>
                            <th scope="col" className="board-cat-num">$/day</th>
                            <th scope="col" className="board-cat-num">Share</th>
                        </tr>
                        {/* 刻度跟着数据变，必须标出来，否则换一年就看不出条形长度是否可比 */}
                        <tr className="board-cat-scale" aria-hidden="true">
                            <td />
                            <td>
                                <span className="board-cat-scale-row">
                                    <span>−{maxDev.toFixed(1)}</span>
                                    <span>1.00</span>
                                    <span>+{maxDev.toFixed(1)}</span>
                                </span>
                            </td>
                            <td className="board-cat-num" />
                            <td className="board-cat-num" />
                        </tr>
                    </thead>
                    <tbody>
                        {sorted.map((r) => {
                            const { left, width } = bar(r.idx, maxDev)
                            return (
                                <tr
                                    key={r.biz_group}
                                    title={`${r.biz_group}: ${money(r.sales_day)}/day vs ${money(r.expect_day)} on a normal weekday · ${money(r.total)} over ${r.days} day(s)`}
                                >
                                    <th scope="row">
                                        {onPick ? (
                                            <button
                                                type="button"
                                                className={
                                                    r.biz_group === activeGroup
                                                        ? 'board-cat-pick is-active'
                                                        : 'board-cat-pick'
                                                }
                                                aria-pressed={r.biz_group === activeGroup}
                                                title={`Open ${r.biz_group} for ${holiday} ${yr}`}
                                                onClick={() => onPick(r, total)}
                                            >
                                                {r.biz_group}
                                            </button>
                                        ) : (
                                            r.biz_group
                                        )}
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
                                    <td className="board-cat-num board-cat-share">{shareText(r.total, total)}%</td>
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

            {/* 指数是「相对自己」的比例，盘子太小就失去意义，必须和 Share 分开说清楚 */}
            {small.length > 0 && (
                <p className="board-cat-note">
                    Index is relative to the category's own normal weekdays, Share is relative to the whole store.
                    {' '}
                    {small
                        .map((r) => `${r.biz_group} (${money(r.total)}, ${shareText(r.total, total)}%)`)
                        .join(', ')}{' '}
                    are under {money(SMALL_BASE)} in the window, so their index rests on a handful of baskets —
                    read the money column, not the index.
                </p>
            )}
        </div>
    )
}
