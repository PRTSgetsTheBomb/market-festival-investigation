import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import Chart from './Chart';
import type { TrendRow, YoyRow } from '../api';

type Props =
    | { rows: YoyRow[]; mode?: 'yoy' }
    | { rows: TrendRow[]; mode: 'window' }

export default function TrendChart(props: Props) {
    const option = useMemo<EChartsOption>(() => {
        return props.mode === 'window' ? windowOption(props.rows) : yoyOption(props.rows)
    }, [props])

    return <Chart option={option} height={360} />
}

const num = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 0 })

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function weekday(d: string): string {
    return WEEKDAY[new Date(`${d}T00:00:00`).getDay()]
}

// 轴名统一放在轴外侧，避免和顶部图例、绘图区重叠
const NAME_TEXT = { color: '#666', fontSize: 12 }

const yAxis = {
    type: 'value' as const,
    name: 'sales / day',
    nameLocation: 'middle' as const,
    nameRotate: 90,
    nameGap: 62,
    nameTextStyle: NAME_TEXT,
}

/** 同一节日逐年对比：x 是相对节日的天数偏移，每年一条线 */
function yoyOption(rows: YoyRow[]): EChartsOption {
    const years = Array.from(new Set(rows.map(r => r.yr))).sort()

    return {
        tooltip: {
            trigger: 'axis',
            formatter: (params: any) => {
                const list: any[] = Array.isArray(params) ? params : [params]
                if (!list.length) return ''
                const offset = list[0].value?.[0]
                const head = `<b>day ${offset > 0 ? `+${offset}` : offset}</b> (0 = holiday)`
                const lines = list.map(
                    (p) => `${p.marker}${p.seriesName} &nbsp; ${num(p.value?.[1])} sales/day`,
                )
                return [head, ...lines].join('<br/>')
            },
        },
        legend: { data: years.map(String), top: 0, left: 'center' },
        grid: { left: 88, right: 24, top: 40, bottom: 52 },
        xAxis: {
            type: 'value',
            name: 'days from holiday',
            nameLocation: 'middle',
            nameGap: 30,
            nameTextStyle: NAME_TEXT,
        },
        yAxis,
        series: years.map((y) => ({
            name: String(y),
            type: 'line',
            smooth: true,
            symbolSize: 4,
            data: rows.filter(r => (r.yr === y)).map(r => [r.day_offset, r.sales]),
        })),
    }
}

/** 单一年份的真实日历序列：x 是具体日期 */
function windowOption(rows: TrendRow[]): EChartsOption {
    const sorted = [...rows].sort((a, b) => a.d.localeCompare(b.d))
    const labels = sorted.map((r) => `${r.d.slice(5)} ${weekday(r.d)}`)

    const series: any = {
        name: 'sales',
        type: 'line',
        symbolSize: 4,
        data: sorted.map((r) => r.sales),
    }
    // 用类目索引定位节期，避免依赖标签文字格式
    const duringIdx = sorted.flatMap((r, i) => (r.holiday_phase === 'during' ? [i] : []))
    if (duringIdx.length) {
        series.markArea = {
            silent: true,
            itemStyle: { color: 'rgba(255, 170, 0, 0.18)' },
            data: [[
                { xAxis: duringIdx[0] },
                { xAxis: duringIdx[duringIdx.length - 1] },
            ]],
            label: { show: true, position: 'insideTop', formatter: 'holiday', color: '#b06f00', fontSize: 11 },
        }
    }

    return {
        tooltip: {
            trigger: 'axis',
            formatter: (params: any) => {
                const p = Array.isArray(params) ? params[0] : params
                const row = sorted[p.dataIndex]
                if (!row) return ''
                return [
                    `<b>${row.d} (${weekday(row.d)})</b> · ${row.holiday_phase}`,
                    `sales ${num(row.sales)} / day`,
                    `qty ${num(row.qty)}`,
                ].join('<br/>')
            },
        },
        grid: { left: 88, right: 24, top: 32, bottom: 72 },
        xAxis: {
            type: 'category',
            data: labels,
            name: 'date',
            nameLocation: 'middle',
            nameGap: 50,
            nameTextStyle: NAME_TEXT,
            axisLabel: { fontSize: 10, rotate: 45, color: '#666' },
        },
        yAxis,
        series: [series],
    }
}
