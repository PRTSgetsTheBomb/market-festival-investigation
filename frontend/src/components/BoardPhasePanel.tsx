import { useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import type { TrendRow } from '../api'
import Chart from './Chart'
import { money, num } from '../format'

/** 面板 1：节前 / 节中 / 节后的每日销售额，按 day_offset 对齐到节日。
 *  数据来自 /api/trend（c_calendar + c_daily_group 按天汇总成全店）。
 *  行数据由 Board 统一取（它要拿同一批数据算可选年份），这里只管画。 */

const PHASES = [
    { key: 'before', label: 'Before', color: '#94a3b8' },
    { key: 'during', label: 'During', color: '#b45309' },
    { key: 'after', label: 'After', color: '#cbd5e1' },
] as const

type Phase = (typeof PHASES)[number]['key']

const phaseColor = (p: string) => PHASES.find((x) => x.key === p)?.color ?? '#cbd5e1'

interface PhaseStat {
    key: Phase
    label: string
    days: number
    avg: number
    total: number
}

function summarise(rows: TrendRow[]): PhaseStat[] {
    return PHASES.map(({ key, label }) => {
        const hit = rows.filter((r) => r.holiday_phase === key)
        const total = hit.reduce((s, r) => s + r.sales, 0)
        return { key, label, days: hit.length, total, avg: hit.length ? total / hit.length : 0 }
    })
}

interface Props {
    holiday: string
    yr: number
    rows: TrendRow[]
    loading: boolean
    error: string | null
}

export default function BoardPhasePanel({ holiday, yr, rows, loading, error }: Props) {
    const stats = useMemo(() => summarise(rows), [rows])

    const option = useMemo<EChartsOption>(() => {
        const offsets = rows.map((r) => r.day_offset)
        return {
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                formatter: (params: unknown) => {
                    const p = (Array.isArray(params) ? params[0] : params) as
                        | { dataIndex: number; value: number }
                        | undefined
                    if (!p) return ''
                    const row = rows[p.dataIndex]
                    if (!row) return ''
                    // T00:00:00 强制按本地时区解析，避免 UTC 偏移把星期算错一天
                    const weekday = new Date(`${row.d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' })
                    return [
                        `<b>${row.d}</b> ${weekday} · ${row.holiday_phase}`,
                        `day ${row.day_offset}`,
                        `sales ${money(row.sales)} / day`,
                        `qty ${num(row.qty)}`,
                    ].join('<br/>')
                },
            },
            grid: { left: 8, right: 12, top: 16, bottom: 26, containLabel: true },
            xAxis: {
                type: 'category',
                data: offsets.map(String),
                axisLabel: {
                    fontSize: 10,
                    color: '#8b949e',
                    // 58 天全标会糊成一片，只留每 7 天一个刻度
                    interval: (i: number) => i % 7 === 0,
                },
                axisTick: { show: false },
                axisLine: { lineStyle: { color: '#e3e6e9' } },
            },
            yAxis: {
                type: 'value',
                axisLabel: {
                    fontSize: 10,
                    color: '#8b949e',
                    formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)),
                },
                splitLine: { lineStyle: { color: '#f1f3f5' } },
            },
            series: [
                {
                    type: 'bar',
                    data: rows.map((r) => ({
                        value: Math.round(r.sales),
                        itemStyle: { color: phaseColor(r.holiday_phase) },
                    })),
                    barCategoryGap: '15%',
                    // 节日当天画一条竖线：颜色已经区分阶段，这里不再加文字标签，避免压住柱子
                    markLine: {
                        silent: true,
                        symbol: 'none',
                        data: [{ xAxis: '0' }],
                        lineStyle: { color: '#b45309', type: 'dashed', width: 1 },
                        label: { show: false },
                    },
                },
            ],
        }
    }, [rows])

    const during = stats.find((s) => s.key === 'during')
    const before = stats.find((s) => s.key === 'before')
    const uplift = before && during && before.avg > 0 ? during.avg / before.avg - 1 : null

    return (
        <div className="board-phase">
            <span className="board-phase-sub">
                {holiday} {yr} · {rows.length} days
            </span>

            {error && <p className="board-phase-error">{error}</p>}
            {loading && rows.length === 0 && <p className="board-phase-loading">loading…</p>}
            {!loading && !error && rows.length === 0 && (
                <p className="board-phase-loading">No daily sales for {holiday} {yr}.</p>
            )}

            {rows.length > 0 && (
                <>
                    <Chart
                        option={option}
                        height={210}
                        label={`Daily sales for the ${yr} ${holiday} window, aligned on the holiday day. ${rows.length} days from day ${rows[0].day_offset} to day ${rows[rows.length - 1].day_offset}, bars coloured by before, during and after the holiday.`}
                    />
                    <ul className="board-phase-stats">
                        {stats.map((s) => (
                            <li key={s.key} className="board-phase-stat">
                                <span className="board-phase-swatch" style={{ background: phaseColor(s.key) }} aria-hidden="true" />
                                <span className="board-phase-stat-label">{s.label}</span>
                                <span className="board-phase-stat-value">{money(s.avg)}<span className="board-phase-stat-unit">/day</span></span>
                                <span className="board-phase-stat-sub">{s.days} {s.days === 1 ? 'day' : 'days'}</span>
                            </li>
                        ))}
                        {uplift != null && (
                            <li className="board-phase-stat board-phase-stat--uplift">
                                <span className="board-phase-stat-label">During vs before</span>
                                <span className="board-phase-stat-value">
                                    {uplift === 0 ? '0%' : `${uplift > 0 ? '+' : '−'}${Math.abs(uplift * 100).toFixed(0)}%`}
                                </span>
                            </li>
                        )}
                    </ul>
                </>
            )}
        </div>
    )
}
