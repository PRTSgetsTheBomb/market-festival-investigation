import { useEffect, useState } from 'react'
import { api, imageUrl, type TopProductRow, type UpliftTotals } from '../api'
import ThumbPreview from './ThumbPreview'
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

/** 商品表的 during/expected 只覆盖「节中」几天，跟 KPI 卡的整段窗口不是同一段时间，
 *  所以提示里要把天数写出来，不然两个数字看起来像是同一份统计的两层。 */
const headTips = (duringDays?: number) => ({
    category: 'Business group, the same taxonomy the Revenue by category panel uses.',
    during: duringDays
        ? `Sales on the ${duringDays} holiday days themselves, in AUD (GST-inclusive) — not the wider window (lead-up + tail) the KPI cards cover.`
        : 'Sales on the holiday days themselves, in AUD (GST-inclusive), not the wider window the KPI cards cover.',
    expected: 'What those same weekday days earn in normal weeks outside the holiday, in AUD (GST-inclusive), scaled to the same number of days.',
    uplift: 'Extra dollars the holiday brought in = during − expected, in AUD (GST-inclusive).',
    ratio: 'during ÷ expected. — means it never sold outside the holiday, so the ratio is undefined.',
})

/** 分类 → CSS 类名；配色沿用 ProductTable.css 的 .cat-* */
const groupSlug = (group: string) => group.toLowerCase().replace(/[^a-z]+/g, '-')

function Head({ tip, right, children, unit }: { tip: string; right?: boolean; children: string; unit?: string }) {
    return (
        <th className={right ? 'num' : undefined}>
            <span className={right ? 'tip tip--end' : 'tip'} data-tip={tip} tabIndex={0}>
                {children}{unit && <small className="th-unit">{unit}</small>}
            </span>
        </th>
    )
}

function signedMoney(v: number): string {
    return `${v < 0 ? '−' : '+'}$${Math.abs(v).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function money2(v: number): string {
    return `$${v.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function signedQty(v: number | null | undefined): string {
    if (v == null) return '—'
    const abs = Math.abs(v)
    const text = abs >= 100 ? num(abs) : abs.toLocaleString('en-AU', { maximumFractionDigits: 1 })
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${text}`
}

interface Props {
    holiday: string
    yr: number
    /** 只看这个品类（分类下钻）；不传则全店 */
    bizGroup?: string
    /** 窗口里「节中」的天数，只用于把口径写在表头和提示里 */
    duringDays?: number
}

export default function BoardTopProductsPanel({ holiday, yr, bizGroup, duringDays }: Props) {
    const [mode, setMode] = useState<'up' | 'down' | 'pre'>('up')
    const dir: 'asc' | 'desc' = mode === 'down' ? 'asc' : 'desc'
    const status = mode === 'pre' ? 'pre_stock' : undefined
    const minDuring = mode === 'pre' ? 0 : MIN_DURING
    const [rows, setRows] = useState<TopProductRow[]>([])
    const [totals, setTotals] = useState<UpliftTotals | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const tips = headTips(duringDays)
    const span = duringDays ? `the ${duringDays} holiday days` : 'the holiday days'

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setError(null)
        api.topProducts(holiday, yr, bizGroup ? LIMIT_FOCUS : LIMIT, dir, minDuring, bizGroup, status)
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
    }, [holiday, yr, mode, bizGroup])

    return (
        <div className="board-movers">
            <div className="board-cat-head">
                <span className="board-cat-sub">
                    {loading && rows.length === 0
                        ? 'loading…'
                        : mode === 'pre'
                            ? `Pre-stock candidates · ranked by lead-up units · ${num(rows.length)} SKUs`
                            : totals
                                ? `${signedMoney(totals.net_uplift)} net across ${span} · ${num(totals.skus_up)} SKUs up / ${num(totals.skus_down)} down · ${num(totals.skus)} SKUs above $${MIN_DURING}`
                                : `${rows.length} SKUs`}
                </span>
                <span className="board-years" role="group" aria-label="Direction">
                    {(['up', 'down', 'pre'] as const).map((key) => (
                        <button
                            key={key}
                            type="button"
                            className={mode === key ? 'board-year is-active' : 'board-year'}
                            aria-pressed={mode === key}
                            onClick={() => setMode(key)}
                        >
                            {key === 'pre' ? 'pre-stock' : key}
                        </button>
                    ))}
                </span>
            </div>

            {error && <p className="board-phase-error">{error}</p>}

            {rows.length > 0 && (
                <>
                    <div className="board-mover-scroll" tabIndex={0} role="region" aria-label="Scrollable product ranking">
                        <table
                        className="board-mover-table"
                        aria-label={`Top ${rows.length} products moving ${dir === 'desc' ? 'up' : 'down'} during ${span} of the ${yr} ${holiday} holiday`}
                    >
                        <thead>
                            <tr>
                                <th className="col-rank">#</th>
                                <th className="col-code">code</th>
                                <th className="col-name">product</th>
                                {/* 下钻时每行都是同一个品类，这一列只是重复 */}
                                {!bizGroup && <Head tip={tips.category}>category</Head>}
                                <Head tip="Units sold in the lead-up / holiday core / tail phases (c_sku_phase)." right unit="units">B / D / A</Head>
                                <Head tip="Extra units the holiday brought in = during units − expected units (normal-day baseline × holiday days)." right unit="units">QTY Δ</Head>
                                <Head tip={tips.during} right>DURING $</Head>
                                <Head tip={tips.expected} right>EXPECTED $</Head>
                                <Head tip={tips.uplift} right>UPLIFT $</Head>
                                <Head tip={tips.ratio} right>RATIO</Head>
                                <th>evidence</th>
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
                                                {thumb && <ThumbPreview src={thumb} alt={shown} />}
                                                <span className="board-mover-name" title={shown}>{shown}</span>
                                            </span>
                                        </td>
                                        {!bizGroup && (
                                            <td>
                                                <span className={`cat-pill cat-${groupSlug(r.category)}`}>{r.category}</span>
                                            </td>
                                        )}
                                        <td className="num muted">
                                            {r.qty_before == null ? '—' : `${num(r.qty_before)} / ${num(r.qty_during ?? 0)} / ${num(r.qty_after ?? 0)}`}
                                        </td>
                                        <td className={r.qty_uplift == null ? 'num muted' : r.qty_uplift < 0 ? 'num strong is-down' : r.qty_uplift > 0 ? 'num strong is-up' : 'num muted'}>
                                            {signedQty(r.qty_uplift)}
                                        </td>
                                        <td className="num">{money2(r.during_sales)}</td>
                                        <td className="num muted">{money2(r.expect_sales)}</td>
                                        <td className={r.uplift < 0 ? 'num strong is-down' : 'num strong is-up'}>
                                            {signedMoney(r.uplift)}
                                        </td>
                                        <td className="num muted">{r.ratio == null ? '—' : r.ratio.toFixed(2)}</td>
                                        <td>
                                            <span className={`ev-badge ev-${r.evidence_status ?? 'manual_review'}`}>
                                                {r.evidence_status ?? '—'}
                                            </span>
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                    </div>
                    <p className="board-mover-note">
                        B / D / A = units in lead-up / holiday core / tail · QTY Δ = during units − expected units (normal-day baseline × holiday days).
                        DURING $ / EXPECTED $ / UPLIFT $ are AUD (GST-inclusive) sales, not units.
                        Evidence: <b>ok</b> both units & sales ≥ 1.2× · <b>pre_stock</b> lead-up above baseline while core stays low ·
                        <b>price_up</b> sales up but units flat (price rise) · <b>zero_baseline</b> no normal-day baseline ·
                        <b>manual_price</b> placeholder excluded from candidates. ratio = during ÷ expected, matched on weekday.
                        SKUs under ${MIN_DURING} across {span} are hidden — too small to rank.
                    </p>
                </>
            )}
        </div>
    )
}
