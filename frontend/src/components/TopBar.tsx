import { BIZ_GROUPS, HOLIDAYS, YEARS } from "../api";
import '../styles/TopBar.css';

interface Props {
    holiday: string
    bizGroup: string
    yr: number
    onHoliday: (v: string) => void
    onBizGroup: (v: string) => void
    onYear: (v: number) => void
}

export default function TopBar({
    holiday,
    bizGroup,
    yr,
    onHoliday,
    onBizGroup,
    onYear,
}: Props) {
    return (
        <div className="topbar">
            <label className="label">
                <span className="tip" data-tip="Choose the holiday you want to look at." tabIndex={0}>
                    Holiday
                </span>
                <select value={holiday} onChange={(e) => onHoliday(e.target.value)} className="select" aria-label="Holiday">
                    {HOLIDAYS.map((h) => (
                        <option key={h} value={h}>{h}</option>
                    ))}
                </select>
            </label>

            <label className="label">
                <span className="tip" data-tip="Filter by business group, or keep Store total for the whole store." tabIndex={0}>
                    Category
                </span>
                <select value={bizGroup} onChange={(e) => onBizGroup(e.target.value)} className="select" aria-label="Category">
                    <option value="">Store total</option>
                    {BIZ_GROUPS.map((g) => (
                        <option key={g} value={g}>{g}</option>
                    ))}
                </select>
            </label>

            <label className="label">
                <span className="tip" data-tip="The year to inspect. Some holidays do not have a complete window yet." tabIndex={0}>
                    Year
                </span>
                <select value={yr} onChange={(e) => onYear(Number(e.target.value))} className="select" aria-label="Year">
                    {YEARS.map((y) => (
                        <option key={y} value={y}>{y}</option>
                    ))}
                </select>
            </label>
        </div>
    )
}
