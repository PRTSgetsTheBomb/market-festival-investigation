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

    return <Chart option={option} height={340} />
}

// 轴名统一放在轴外侧，避免和顶部图例、绘图区重叠
const NAME_TEXT = { color: '#666', fontSize: 12 }

const grid = { left: 88, right: 24, top: 40, bottom: 52 }

const xAxis = {
    type: 'value' as const,
    name: 'day offset',
    nameLocation: 'middle' as const,
    nameGap: 30,
    nameTextStyle: NAME_TEXT,
}

const yAxis = {
    type: 'value' as const,
    name: 'sales / day',
    nameLocation: 'middle' as const,
    nameRotate: 90,
    nameGap: 62,
    nameTextStyle: NAME_TEXT,
}

function yoyOption(rows: YoyRow[]): EChartsOption {
    const years = Array.from(new Set(rows.map(r => r.yr))).sort()

    return {
        tooltip: { trigger: 'axis' },
        legend: { data: years.map(String), top: 0, left: 'center' },
        grid,
        xAxis: xAxis,
        yAxis: yAxis,
        series: years.map((y) => ({
            name: String(y),
            type: 'line',
            smooth: true,
            symbolSize: 4,
            data: rows.filter(r => (r.yr === y)).map(r => [r.day_offset, r.sales]),
        })),
    }
}

function windowOption(rows: TrendRow[]): EChartsOption {
    const points = rows.map((r) => [r.day_offset, r.sales])
    const during = rows.filter((r) => r.holiday_phase === 'during').map((r) => r.day_offset)
    const lo = during.length ? Math.min(...during) : null
    const hi = during.length ? Math.max(...during) : null

    const series: any = {
        type: 'line',
        symbolSize: 4,
        data: points,
    }
    if (lo !== null && hi !== null) {
        series.markArea = {
            silent: true,
            itemStyle: { color: 'rgba(255, 170, 0, 0.18)' },
            data: [[{ xAxis: lo }, { xAxis: hi }]],
        }
    }

    return {
        tooltip: { trigger: 'axis' },
        grid,
        xAxis: xAxis,
        yAxis: yAxis,
        series: [series],
    }
}
