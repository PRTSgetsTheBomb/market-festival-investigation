export const num = (v: number | null | undefined, digits = 0) =>
    v == null
        ? '—'
        : v.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 })

/** 负数写成 −$134.00 而不是 $-134：利润现在可能为负（成本按整单扣）；所有金额统一保留两位小数 */
export const money = (v: number | null | undefined) =>
    v == null
        ? '—'
        : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** 中文/韩文取一个字，拉丁字母取首字母大写 */
export function initialOf(name: string | null, code: string): string {
    const s = (name ?? code).trim()
    if(!s) return '?'
    const first = Array.from(s)[0]
    return /[\u4e00-\u9fff\uac00-\ud7af]/.test(first) ? first : first.toUpperCase()
}