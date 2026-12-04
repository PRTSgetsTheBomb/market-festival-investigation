export const num = (v: number | null | undefined, digits = 0) =>
    v == null
        ? '—'
        : v.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 })

export const money = (v: number | null | undefined) =>
    v == null ? '—' : `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
