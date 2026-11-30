import { BIZ_GROUPS } from '../api'

interface Props {
    bizGroup: string
    onBizGroup: (v: string) => void
}

export default function CategorySelect({ bizGroup, onBizGroup }: Props) {
    return (
        <label className="inline-select">
            Category
            <select value={bizGroup} onChange={(e) => onBizGroup(e.target.value)}>
                <option value="">Store total</option>
                {BIZ_GROUPS.map((g) => (
                    <option key={g} value={g}>{g}</option>
                ))}
            </select>
        </label>
    )
}
