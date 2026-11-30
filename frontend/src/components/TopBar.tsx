import { BIZ_GROUPS, HOLIDAYS } from "../api";
import '../styles/TopBar.css';

interface Props {
    holiday: string
    bizGroup: string
    onHoliday: (v: string) => void
    onBizGroup: (v: string) => void
}

export default function TopBar({ holiday, bizGroup, onHoliday, onBizGroup }: Props) {
    return (
        <div className="div">
            <label className="label">
                Holiday
                <select value={holiday} onChange={((e) => onHoliday(e.target.value))} className="select">
                    {HOLIDAYS.map((h) => (
                        <option key={h} value={h}>{h}</option>
                    ))}
                </select>
            </label>

            <label className="label">
                Category
                <select value={bizGroup} onChange={((e) => onBizGroup(e.target.value))} className="select">
                    {BIZ_GROUPS.map((g) => (
                        <option key={g} value={g}>{g}</option>
                    ))}
                </select>
            </label>
        </div>
    )
}