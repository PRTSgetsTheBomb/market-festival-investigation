import { HOLIDAYS } from '../api'

interface Props {
    holiday: string
    onHoliday: (v: string) => void
}

export default function HolidaySelect({ holiday, onHoliday }: Props) {
    return (
        <label className="inline-select">
            Holiday
            <select value={holiday} onChange={(e) => onHoliday(e.target.value)}>
                {HOLIDAYS.map((h) => (
                    <option key={h} value={h}>{h}</option>
                ))}
            </select>
        </label>
    )
}
