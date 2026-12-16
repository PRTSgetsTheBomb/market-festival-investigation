import { useState } from 'react'
import type { ForecastGroup, ForecastRow } from '../api'
import { money, num, initialOf } from '../format'
import '../styles/RestockCards.css'
import '../styles/ThumbPreview.css'

/**
 * 产品图片存在门店的 POS 机（product.ImageLoadPath = /images/<guid>_blob），
 * 数据库里只有路径、没有文件。配上 VITE_IMAGE_BASE 就能显示真图，
 * 没配或者加载失败时退回到品类色块 + 首字母，版式不会塌。
 */
const IMAGE_BASE = ((import.meta.env.VITE_IMAGE_BASE as string | undefined) ?? '').replace(/\/+$/, '')

/** 品类配色：同一个业务组在所有卡片、分区标题里是同一个色 */
const GROUP_SLUG: Record<string, string> = {
    'Asian Grocery': 'asian-grocery',
    'Baby': 'baby',
    'Bakery & Festive': 'bakery',
    'Fresh & Frozen': 'fresh',
    'Health & Supplements': 'health',
    'Household': 'household',
    'In-store Food & Wholesale': 'wholesale',
    'Manual Price': 'manual',
    'Personal Care': 'care',
    'Snacks Drinks Liquor': 'snacks',
}

const slug = (bizGroup: string) => GROUP_SLUG[bizGroup] ?? 'other'

/** POS 的品类名带序号前缀（09.LIQUOR），卡片上只留可读部分 */
const cleanCategory = (c: string | null) => (c ? c.replace(/^\d+\s*\.\s*/, '').trim() || c : null)

/** 弹层尺寸：220 图 + 左右各 6px 内边距 + 1px 边框（与 ThumbPreview 一致） */
const POP = 234

function Thumb({ row, size = 'md' }: { row: ForecastRow; size?: 'sm' | 'md' }) {
    const [broken, setBroken] = useState(false)
    // 悬停放大：定位逻辑与 ThumbPreview 相同——弹层用 fixed 坐标，
    // 水平居中于缩略图、贴边内收，顶部放不下翻到下方。
    // 弹层必须渲染成缩略图的兄弟节点：放进 .sku-thumb 里的话，
    // `.sku-thumb img { width:100% }` 会连弹层图一起命中，尺寸就炸了
    const [pop, setPop] = useState<{ left: number; top: number } | null>(null)
    const src = IMAGE_BASE && row.image ? `${IMAGE_BASE}${row.image}` : null
    const letter = initialOf(row.name, row.product_code)
    const zoomable = src != null && !broken
    return (
        <>
            <div
                className={`sku-thumb sku-thumb--${slug(row.biz_group)} sku-thumb--${size}`}
                title={zoomable ? '' : 'No product photo available'}
                onMouseEnter={
                    zoomable
                        ? (e) => {
                              const r = e.currentTarget.getBoundingClientRect()
                              const left = Math.min(Math.max(r.left + r.width / 2 - POP / 2, 8), window.innerWidth - POP - 8)
                              let top = r.top - POP - 8
                              if (top < 8) top = r.bottom + 8
                              setPop({ left, top })
                          }
                        : undefined
                }
                onMouseLeave={() => setPop(null)}
            >
                {zoomable ? (
                    <img src={src as string} alt="" loading="lazy" onError={() => setBroken(true)} />
                ) : (
                    <span aria-hidden="true">{letter}</span>
                )}
            </div>
            {pop && zoomable && (
                <div className="thumb-pop" style={{ left: `${pop.left}px`, top: `${pop.top}px` }}>
                    <img src={src as string} alt={row.name ?? ''} />
                </div>
            )}
        </>
    )
}

function Flags({ row, historyYears }: { row: ForecastRow; historyYears: number }) {
    return (
        <>
            {/* 「per unit」chip 已删：现在所有商品都按件下单，每张卡都挂一个等于没有信息 */}
            {/* 两年历史时每个 SKU 都"样本不足"，只有真的比同批次更少才值得标出来 */}
            {row.confidence === 'low' && row.hist.length < historyYears && (
                <span className="sku-chip" title="Fewer past years than the rest of this list, so the forecast is weaker.">
                    low sample
                </span>
            )}
            {row.outlier && (
                <span className="sku-chip" title="One past year is far above the others; the median ignores it.">
                    outlier
                </span>
            )}
            {row.volatile && (
                <span
                    className="sku-chip sku-chip--warn"
                    title="Past windows swing by 2x or more, so the quantile is a weak guide. Check the shelf and the supplier before ordering."
                >
                    volatile
                </span>
            )}
            {row.method === 'last_year' && (
                <span className="sku-chip" title="Only two years of history: the estimate is last year's window.">
                    last year basis
                </span>
            )}
            {row.method === 'recent' && (
                <span className="sku-chip" title="Base is the weekday run-rate of the 56 days before the order date.">
                    recent 56d
                </span>
            )}
        </>
    )
}

/** 毛利率 + 毛利的合成文案，缺一个就只显示有的那个 */
function marginLabel(r: ForecastRow): string {
    const base = r.margin == null ? 'no shelf price' : Math.round(r.margin * 100) + '% margin'
    return r.gross_profit == null ? base : base + ' · ' + money(r.gross_profit) + ' profit'
}

/** 三年历史的小折线：涨绿跌红，比读两行数字快 */
function Spark({ values }: { values: number[] }) {
    if (values.length < 2) return null
    const w = 52
    const h = 16
    const max = Math.max(...values, 1)
    const step = w / (values.length - 1)
    const points = values
        .map((v, i) => (i * step).toFixed(1) + "," + (h - (v / max) * h).toFixed(1))
        .join(' ')
    const up = values[values.length - 1] >= values[values.length - 2]
    return (
        <svg className="sku-spark" width={w} height={h} aria-hidden="true">
            <polyline
                points={points}
                fill="none"
                stroke={up ? '#0f8a5f' : '#d9480f'}
                strokeWidth="1.5"
                strokeLinejoin="round"
            />
        </svg>
    )
}

interface Props {
    rows: ForecastRow[]
    /** 本次预测可用的历史年数，用来判断某个 SKU 是不是"比同批次样本更少" */
    historyYears: number
    /** 全量分类小计（不受 Products 上限影响），用来标出卡片墙只显示了其中一部分 */
    groups: ForecastGroup[]
    /** 当前排序的说明，写进提示行 */
    sortLabel: string
    onSwitchToTable: () => void
}

export default function RestockCards({ rows, historyYears, groups, sortLabel, onSwitchToTable }: Props) {
    if (rows.length === 0) {
        return <p className="restock-empty">No SKU matches these filters — try lowering the minimum amount.</p>
    }

    // 卡片和分区的顺序都直接沿用接口返回的顺序：接口已经按同一个键在全量候选里排过并取了 Top-N。
    // 在这里再排一次，等于先拿旧数据"预览"一遍新的排序，等响应回来再整体变一次 —— 看起来就是渲染了两次。
    const totalByGroup = new Map(groups.map((g) => [g.biz_group, g]))
    const byGroup = new Map<string, ForecastRow[]>()
    for (const r of rows) {
        const list = byGroup.get(r.biz_group)
        if (list) list.push(r)
        else byGroup.set(r.biz_group, [r])
    }
    const sections = [...byGroup.entries()].map(([group, list]) => ({
        group,
        list,
        cost: list.reduce((s, r) => s + (r.cost ?? 0), 0),
        units: list.reduce((s, r) => s + r.order_qty, 0),
    }))

    return (
        <div className="sku-board">
            <p className="sku-board-hint">
                {sortLabel} first, grouped by category.{' '}
                <button type="button" className="restock-link" onClick={onSwitchToTable}>
                    Open the table
                </button>{' '}
                for shelf prices and column sorting.
            </p>

            {sections.map(({ group, list, cost, units }) => {
                const all = totalByGroup.get(group)
                const capped = all != null && list.length < all.skus
                return (
                    <section key={group} className={`sku-group sku-group--${slug(group)}`}>
                        <header className="sku-group-head">
                            <h4 className="sku-group-title">
                                <span className="sku-group-dot" aria-hidden="true" />
                                {group}
                            </h4>
                            <span className="sku-group-meta">
                                {capped
                                    ? `${list.length} of ${all.skus} · ${money(cost)} of ${money(all.cost)}`
                                    : `${list.length} · ${num(units)} units · ${money(cost)}`}
                            </span>
                        </header>

                        <div className="sku-grid">
                            {list.map((r) => (
                                <article
                                    key={r.product_code}
                                    id={`sku-card-${r.product_code}`}
                                    className={r.price_check === 'unverified' ? 'sku-card is-price-warn' : 'sku-card'}
                                >
                                    <div className="sku-card-head">
                                        <Thumb row={r} />
                                        <div className="sku-card-title">
                                            <h5 title={r.name ?? r.product_code}>{r.name ?? r.product_code}</h5>
                                            <p>
                                                {r.product_code}
                                                {cleanCategory(r.category) ? ` · ${cleanCategory(r.category)}` : ''}
                                            </p>
                                        </div>
                                        {/* 进价高于零售价时成本不进汇总，卡片上要能一眼看出来 */}
                                        {r.price_check === 'unverified' && (
                                            <span
                                                className="sku-card-price-warn"
                                                title="The purchase price on file is above the retail price — usually a carton price entered as a unit price. Cost, revenue and profit are left out of the totals for this line."
                                            >
                                                check price
                                            </span>
                                        )}
                                    </div>

                                    {/* 五个数字一行放不下（300px 卡片的内容区只有 268px，18px × 5 组要 318px），
                                        拆两行但保持原顺序：units → unit cost → total cost → unit price → revenue */}
                                    <div className="sku-money">
                                        <div className="sku-money-row">
                                            <div className="sku-money-cell sku-money-cell--units">
                                                <span className="sku-money-value">{num(r.order_qty)}</span>
                                                <span className="sku-money-label">units</span>
                                            </div>
                                            <div className="sku-money-cell sku-money-cell--unit">
                                                <span className="sku-money-value">
                                                    {r.unit_price == null ? '—' : `$${r.unit_price.toFixed(2)}`}
                                                </span>
                                                <span className="sku-money-label">unit cost</span>
                                            </div>
                                            <div className="sku-money-cell sku-money-cell--cost">
                                                <span
                                                    className="sku-money-value"
                                                    title={
                                                        r.cost == null
                                                            ? 'No usable purchase price for this line, so it is excluded from the cost total.'
                                                            : undefined
                                                    }
                                                >
                                                    {money(r.cost)}
                                                </span>
                                                <span className="sku-money-label">total cost</span>
                                            </div>
                                        </div>
                                        <div className="sku-money-row">
                                            <div className="sku-money-cell sku-money-cell--price">
                                                <span
                                                    className="sku-money-value"
                                                    title="Shelf price per unit (product.SalesPrice1)."
                                                >
                                                    {r.retail_price == null ? '—' : `$${r.retail_price.toFixed(2)}`}
                                                </span>
                                                <span className="sku-money-label">unit price</span>
                                            </div>
                                            <div className="sku-money-cell sku-money-cell--rev">
                                                <span className="sku-money-value">{money(r.revenue)}</span>
                                                <span className="sku-money-label">revenue</span>
                                            </div>
                                        </div>
                                    </div>

                                    <p className="sku-margin-text">{marginLabel(r)}</p>

                                    {r.leftover_qty > 0 && (
                                        <p className="sku-leftover">
                                            sold {num(r.sold_qty)} units · leftover {num(r.leftover_qty)} units ·{' '}
                                            {money(r.leftover_cost)}
                                        </p>
                                    )}

                                    <p className="sku-card-hist">
                                        {r.method === 'recent' && r.recent_weekly && r.recent_weekly.length > 0 ? (
                                            <>
                                                <span className="sku-trend-label">sales trend</span>
                                                <Spark values={r.recent_weekly} />
                                                <span>
                                                    recent 56d <b>{num(r.recent_weekly.reduce((a, b) => a + b, 0))}</b>
                                                </span>
                                            </>
                                        ) : r.hist.length === 0 ? (
                                            'not sold in this window before'
                                        ) : (
                                            <>
                                                {r.hist.length >= 2 && <span className="sku-trend-label">sales trend</span>}
                                                <Spark values={r.hist.map((h) => h.qty)} />
                                                {r.hist.map((h) => (
                                                    <span key={h.yr}>
                                                        {h.yr} <b>{num(h.qty)}</b>
                                                    </span>
                                                ))}
                                            </>
                                        )}
                                    </p>

                                    <p className="sku-card-flags">
                                        <Flags row={r} historyYears={historyYears} />
                                    </p>
                                </article>
                            ))}
                        </div>
                    </section>
                )
            })}
        </div>
    )
}