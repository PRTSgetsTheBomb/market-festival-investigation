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

const num = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 0 })

export default function ProductTable({ rows }: { rows: TopProductRow[] }) {
    if (!rows.length) return <p style={{ color: '#888' }}>No data for this selection</p>

    return (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
                <tr style={{ background: '#f5f5f5', textAlign: 'left' }}>
                    <th style={th}>#</th>
                    <th style={th}>code</th>
                    <th style={th}>product</th>
                    <th style={th}>category</th>
                    <th style={{ ...th, textAlign: 'right' }}>during</th>
                    <th style={{ ...th, textAlign: 'right' }}>expected</th>
                    <th style={{ ...th, textAlign: 'right' }}>uplift</th>
                    <th style={{ ...th, textAlign: 'right' }}>ratio</th>
                    <th style={th}>flag</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((r, i) => {
                    const placeholder = r.product_code === '291874'
                    return (
                        <tr
                            key={r.product_code}
                            style={{
                                borderBottom: '1px solid #eee',
                                opacity: placeholder ? 0.5 : 1,
                                fontStyle: placeholder ? 'italic' : 'normal',
                            }}
                        >
                            <td style={td}>{i + 1}</td>
                            <td style={td}>{r.product_code}</td>
                            <td style={td}>{r.name ?? '—'}</td>
                            <td style={{ ...td, color: '#666' }}>{r.category ?? '—'}</td>
                            <td style={{ ...td, textAlign: 'right' }}>{num(r.during_sales)}</td>
                            <td style={{ ...td, textAlign: 'right' }}>{num(r.expect_sales)}</td>
                            <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{num(r.uplift)}</td>
                            <td style={{ ...td, textAlign: 'right' }}>{r.ratio === null ? '—' : r.ratio.toFixed(2)}</td>
                            <td style={{ ...td, color: '#666' }}>{r.flag}</td>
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

const th: React.CSSProperties = { padding: '8px 10px', fontWeight: 600, borderBottom: '2px solid #ddd' }
const td: React.CSSProperties = { padding: '7px 10px' }