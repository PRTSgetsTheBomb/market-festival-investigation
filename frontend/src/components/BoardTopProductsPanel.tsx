import { useEffect, useState } from 'react'
import { api, imageUrl, type TopProductRow, type UpliftTotals } from '../api'
import { num } from '../format'

/** 面板 3：窗口内销量变动最大的 SKU，沿用上一版 Top products 的表格形态（code + 商品名 + 分类）。
 *  数据来自 /api/top-products（c_sku_lift），uplift = 窗口销售额 − 平常同期的应得销售额。
 *
 *  默认「涨」是补货名单，「跌」是不该再压货的名单——后者现有 Restock 页面完全看不到。
 *  传了 bizGroup 就只在这个品类里排，供分类下钻使用。 */

/** c_sku_lift 里 flag='small' 就是窗口内销售额 ≤ $100 的 SKU（圣诞 8,810 行里占 5,949 行）。
 *  按绝对增量排序时它们只会把榜单填满，所以直接用同一门槛挡掉。 */
const MIN_DURING = 100
const LIMIT = 10

/** 下钻到单个品类时列本来就长，多给几行 */
const LIMIT_FOCUS = 15

const HEAD_TIP = {
    category: 'Business group, the same taxonomy the Revenue by category panel uses.',
    during: 'Sales of the holiday window, in dollars.',
    expected: 'What those same days sold in the normal weeks outside the holiday, scaled to the same number of days.',
    uplift: 'Extra dollars the holiday brought in = during − expected',
    ratio: 'during ÷ expected. — means it never sold outside the holiday, so the ratio is undefined.',
}

/** 分类 → CSS 类名；配色沿用 ProductTable.css 的 .cat-* */
const groupSlug = (group: string) => group.toLowerCase().replace(/[^a-z]+/g, '-')

function Head({ tip, right, children }: { tip: string; right?: boolean; children: string }) {
    return (
        <th className={right ? 'num' : undefined}>
            <span className={right ? 'tip tip--end' : 'tip'} data-tip={tip} tabIndex={0}>{children}</span>
        </th>
    )
}

function signedMoney(v: number): string {
    return `${v < 0 ? '−' : '+'}$${num(Math.abs(v))}`
}

interface Props {
    holiday: string
    yr: number
    /** 只看这个品类（分类下钻）；不传则全店 */
    bizGroup?: string
}

export default function BoardTopProductsPanel({ holiday, yr, bizGroup }: Props) {
    const [dir, setDir] = useState<'desc' | 'asc'>('desc')
    const [rows, setRows] = useState<TopProductRow[]>([])
    const [totals, setTotals] = useState<UpliftTotals | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(null)
        api.topProducts(holiday, yr, bizGroup ? LIMIT_FOCUS : LIMIT, dir, MIN_DURING, bizGroup)
            .then((res) => {
                if (cancelled) return
                setRows(res.data)
                setTotals((res.meta as { totals?: UpliftTotals }).totals ?? null)
            })
            .catch((e: unknown) => {
                if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load the products')
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [holiday, yr, dir, bizGroup])

    return (
        <div className="board-movers">
            <div className="board-cat-head">
                <span className="board-cat-sub">
                    {loading && rows.length === 0
                        ? 'loading…'
                        : totals
                          ? `${signedMoney(totals.net_uplift)} net · ${num(totals.skus_up)} SKUs up / ${num(totals.skus_down)} down · ${num(totals.skus)} SKUs above $${MIN_DURING}`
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
                <div className="board-mover-scroll">
                    <table
                        className="board-mover-table"
                        aria-label={`Top ${rows.length} products moving ${dir === 'desc' ? 'up' : 'down'} during the ${yr} ${holiday} window`}
                    >
                        <thead>
                            <tr>
                                <th className="col-rank">#</th>
                                <th className="col-code">code</th>
                                <th className="col-name">product</th>
                                {/* 下钻时每行都是同一个品类，这一列只是重复 */}
                                {!bizGroup && <Head tip={HEAD_TIP.category}>category</Head>}
                                <Head tip={HEAD_TIP.during} right>during</Head>
                                <Head tip={HEAD_TIP.expected} right>expected</Head>
                                <Head tip={HEAD_TIP.uplift} right>uplift</Head>
                                <Head tip={HEAD_TIP.ratio} right>ratio</Head>
                                <th>flag</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r, i) => {
                                // 291874 是 POS 里的手工改价占位商品，不是真实 SKU
                                const placeholder = r.product_code === '291874'
                                const name = (r.name ?? '').trim()
                                const shown = name && /[^\s.]/.test(name) ? name : '—'
                                const thumb = imageUrl(r.image_path)
                                return (
                                    <tr key={r.product_code} className={placeholder ? 'is-placeholder' : undefined}>
                                        <td className="col-rank">{i + 1}</td>
                                        <td className="col-code">{r.product_code}</td>
                                        <td className="col-name">
                                            <span className="board-mover-namecell">
                                                {thumb && (
                                                    <img
                                                        className="board-mover-thumb"
                                                        src={thumb}
                                                        alt=""
                                                        loading="lazy"
                                                        // 图片可能 404 或服务器抖动，加载失败就收起缩略图，不留破图标
                                                        onError={(e) => { e.currentTarget.style.visibility = 'hidden' }}
                                                    />
                                                )}
                                                <span className="board-mover-name" title={shown}>{shown}</span>
                                            </span>
                                        </td>
                                        {!bizGroup && (
                                            <td>
                                                <span className={`cat-pill cat-${groupSlug(r.category)}`}>{r.category}</span>
                                            </td>
                                        )}
                                        <td className="num">{num(r.during_sales)}</td>
                                        <td className="num muted">{num(r.expect_sales)}</td>
                                        <td className={r.uplift < 0 ? 'num strong is-down' : 'num strong is-up'}>
                                            {signedMoney(r.uplift)}
                                        </td>
                                        <td className="num muted">{r.ratio == null ? '—' : r.ratio.toFixed(2)}</td>
                                        <td className="muted">{r.flag}</td>
                                    </tr>
                                )
                            })}
                        </tbody>
                        <tfoot>
                            <tr>
                                <td colSpan={bizGroup ? 8 : 9} className="board-mover-note">
                                    ratio = during ÷ expected, matched on weekday. flag:
                                    {' '}<b>spike</b> ≥ 2× · <b>up</b> 1.2–2× · <b>flat</b> 0.8–1.2× · <b>down</b> &lt; 0.8× ·
                                    {' '}<b>seasonal</b> barely sells outside the holiday · <b>new</b> never sold before it.
                                    SKUs under ${MIN_DURING} in the window are hidden — too small to rank.
                                </td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            )}
        </div>
    )
}
