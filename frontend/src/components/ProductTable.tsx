import type { TopProductRow } from "../api";
import '../styles/ProductTable.css';

const FLAG_RATIO = [
    { flag: 'spike', desc: '≥ 2× the normal weekdays' },
    { flag: 'up', desc: '1.2–2×' },
    { flag: 'flat', desc: '0.8–1.2×' },
    { flag: 'down', desc: '< 0.8×' },
]

const FLAG_SPECIAL = [
    { flag: 'small', desc: 'under $100 in the window, sample too small' },
    { flag: 'seasonal', desc: 'barely sells outside the holiday' },
    { flag: 'new', desc: 'never sold before the holiday' },
]

const HEAD_TIP = {
    category: 'Business group, the same taxonomy the Category index chart uses.',
    during: 'Sales of the holiday window, in dollars.',
    expected: 'What those same days sold in the normal weeks outside the holiday, scaled to the same number of days.',
    uplift: 'Extra dollars the holiday brought in = during − expected',
    ratio: 'during ÷ expected. — means it never sold outside the holiday, so the ratio is undefined.',
}

const num = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 0 })

/** 分类 → CSS 类名；颜色定义在 ProductTable.css，组件内不写内联样式 */
const groupSlug = (group: string) => group.toLowerCase().replace(/[^a-z]+/g, '-')

/** 列头说明：复用 App.css 的 .tip，悬停或键盘聚焦时显示 */
function Head({ tip, right, children }: { tip: string; right?: boolean; children: string }) {
    return (
        <th className={right ? 'num' : undefined}>
            {/* 右对齐的列靠近页面右边缘，提示框也要右对齐，否则会被裁掉 */}
            <span className={right ? 'tip tip--end' : 'tip'} data-tip={tip} tabIndex={0}>{children}</span>
        </th>
    )
}

export default function ProductTable({ rows }: { rows: TopProductRow[] }) {
    if (!rows.length) return <p className="table-empty">No products for this selection</p>

    return (
        <table className="product-table">
            <thead>
                <tr>
                    <th className="col-rank">#</th>
                    <th className="col-code">code</th>
                    <th className="col-name">product</th>
                    <Head tip={HEAD_TIP.category}>category</Head>
                    <Head tip={HEAD_TIP.during} right>during</Head>
                    <Head tip={HEAD_TIP.expected} right>expected</Head>
                    <Head tip={HEAD_TIP.uplift} right>uplift</Head>
                    <Head tip={HEAD_TIP.ratio} right>ratio</Head>
                    <th>flag</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((r, i) => {
                    const placeholder = r.product_code === '291874'
                    return (
                        <tr key={r.product_code} className={placeholder ? 'is-placeholder' : undefined}>
                            <td className="col-rank">{i + 1}</td>
                            <td className="col-code">{r.product_code}</td>
                            <td className="col-name">{r.name ?? '—'}</td>
                            <td>
                                <span className={`cat-pill cat-${groupSlug(r.category)}`}>{r.category}</span>
                            </td>
                            <td className="num">{num(r.during_sales)}</td>
                            <td className="num muted">{num(r.expect_sales)}</td>
                            <td className="num strong">{num(r.uplift)}</td>
                            <td className="num muted">{r.ratio === null ? '—' : r.ratio.toFixed(2)}</td>
                            <td className="muted">{r.flag}</td>
                        </tr>
                    )
                })}
            </tbody>
            <tfoot>
                <tr>
                    <td colSpan={9} className="flag-note">
                        <div className="flag-note-title">
                            flag — ratio = during ÷ expected (same weekdays)
                        </div>
                        <div className="flag-note-groups">
                            <ul className="flag-note-list">
                                {FLAG_RATIO.map(({ flag, desc }) => (
                                    <li key={flag}><b>{flag}</b> {desc}</li>
                                ))}
                            </ul>
                            <ul className="flag-note-list">
                                {FLAG_SPECIAL.map(({ flag, desc }) => (
                                    <li key={flag}><b>{flag}</b> {desc}</li>
                                ))}
                            </ul>
                        </div>
                    </td>
                </tr>
            </tfoot>
        </table>
    )
}
