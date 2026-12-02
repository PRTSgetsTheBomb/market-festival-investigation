import '../styles/App.css';

interface Props {
    text: string
    years: number[]
    current: number
    onPick: (yr: number) => void
}

/**
 * 空状态：与其让用户自己去找哪个年份有数据，不如把有数据的年份直接做成按钮。
 */
export default function YearFallback({ text, years, current, onPick }: Props) {
    const others = years.filter((y) => y !== current)
    return (
        <div className="year-fallback">
            <p>{text}</p>
            {others.length > 0 && (
                <div className="year-fallback-actions">
                    <span>Try</span>
                    {others.map((y) => (
                        <button key={y} type="button" className="year-chip" onClick={() => onPick(y)}>
                            {y}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}
