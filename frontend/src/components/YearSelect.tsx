import { YEARS } from '../api'

interface Props {
    yr: number
    onYear: (v: number) => void
}

export default function YearSelect({ yr, onYear }: Props) {
    return (
        <label className="inline-select">
            Year
            <select value={yr} onChange={(e) => onYear(Number(e.target.value))}>
                {YEARS.map((y) => (
                    <option key={y} value={y}>{y}</option>
                ))}
            </select>
        </label>
    )
}
