import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import Chart from './Chart';
import type { TrendRow, YoyRow } from '../api';

type Base = { offsets: number[]; duringOffsets: number[] }

type Props =
    | (Base & { rows: YoyRow[]; mode?: 'yoy' })
    | (Base & { rows: TrendRow[]; mode: 'window' })

export default function TrendChart(props: Props) {
    const option = useMemo<EChartsOption>(() => {
        return props.mode === 'window'
            ? windowOption(props.rows, props.offsets, props.duringOffsets)
            : yoyOption(props.rows, props.offsets, props.duringOffsets)
    }, [props])

    return <Chart option={option} height={360} />
}

const num = (v: number | null | undefined) =>
    v == null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 0 })

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function weekday(d: string): string {
    return WEEKDAY[new Date(`${d}T00:00:00`).getDay()]
}

// 轴名统一放在轴外侧，避免和顶部图例、绘图区重叠
const NAME_TEXT = { color: '#666', fontSize: 12 }

const yAxisMain = {
    type: 'value' as const,
    name: 'sales / day',
    nameLocation: 'middle' as const,
    nameRotate: 90,
    nameGap: 62,
    nameTextStyle: NAME_TEXT,
}

const BAND_NAME = '__holiday'

type GridRect = { x: number; y: number; width: number; height: number }

/**
 * 节期高光带。
 * 单日节日只有一格宽，左右各外扩半格才看得见；多日节日取首尾两天的中点连线，
 * 不外扩，避免吃到 before / after 的头一天。
 * 类目轴上分数索引会被 ECharts 取整（27.5 → 28），所以用 custom 系列
 * 按绘图区宽度自己换算像素，不经过坐标轴。
 */
function bandSeries(offsets: number[], duringOffsets: number[]) {
    const during = new Set(duringOffsets)
    const hits: number[] = []
    offsets.forEach((o, i) => {
        if (during.has(o)) hits.push(i)
    })
    if (!hits.length) return null

    const first = hits[0]
    const last = hits[hits.length - 1]
    const single = first === last

    return {
        name: BAND_NAME,
        type: 'custom' as const,
        z: 0,
        silent: true,
        tooltip: { show: false },
        data: [0],
        renderItem: (params: { coordSys: GridRect }) => {
            const slot = params.coordSys.width / offsets.length
            const from = single ? first : first + 0.5
            const to = single ? first + 1 : last + 0.5
            const x = params.coordSys.x + from * slot
            const width = (to - from) * slot

            return {
                type: 'group',
                children: [
                    {
                        type: 'rect',
                        shape: { x, y: params.coordSys.y, width, height: params.coordSys.height },
                        style: { fill: 'rgba(255, 170, 0, 0.18)' },
                    },
                    {
                        type: 'text',
                        style: {
                            text: 'holiday',
                            x: x + width / 2,
                            y: params.coordSys.y + 4,
                            fill: '#b06f00',
                            font: '11px sans-serif',
                            align: 'center',
                            verticalAlign: 'top',
                        },
                    },
                ],
            }
        },
    }
}

const isBand = (p: { seriesName?: string }) => p.seriesName === BAND_NAME

const realPoints = (params: unknown): any[] =>
    (Array.isArray(params) ? params : [params]).filter((p) => !isBand(p))

/**
 * YoY tooltip 标题：星期 + 阶段描述。
 * 节期内不叫「after」—— 用 during 的首尾两天（duringOffsets）判断归属，
 * 「节后 N 天」也是从节期最后一天数，而不是从 day 0 数。
 * 星期仅在四年同一天时显示：阳历节日（Easter、Anzac Day）每年落在同一星期，
 * 阴历节日（Zhongqiu、Lunar New Year）每年不同，就不显示，免得给出并不存在的共性。
 */
function yoyHead(
    offset: number,
    years: number[],
    rowOf: Map<string, YoyRow>,
    during: number[],
): string {
    const dows = new Set<string>()
    years.forEach((y) => {
        const row = rowOf.get(`${y}:${offset}`)
        if (row) dows.add(weekday(row.d))
    })
    const dow = dows.size === 1 ? `${[...dows][0]} · ` : ''

    const first = during[0]
    const last = during[during.length - 1]
    const count = during.length
    const k = during.indexOf(offset) + 1

    let phrase: string
    if (k > 0) {
        phrase = count === 1 ? 'holiday' : `holiday day ${k} of ${count}`
    } else if (first !== undefined && offset < first) {
        const n = first - offset
        phrase = `${n} day${n === 1 ? '' : 's'} before holiday`
    } else {
        const n = last !== undefined ? offset - last : offset
        phrase = `${n} day${n === 1 ? '' : 's'} after holiday`
    }
    return `<b>${dow}${phrase}</b>`
}

/** 同一节日逐年对比：x 是相对节日的天数偏移，每年一条线 */
function yoyOption(rows: YoyRow[], offsets: number[], duringOffsets: number[]): EChartsOption {
    const years = Array.from(new Set(rows.map(r => r.yr))).sort()
    const rowOf = new Map(rows.map((r) => [`${r.yr}:${r.day_offset}`, r]))
    const during = [...duringOffsets].sort((a, b) => a - b)

    return {
        tooltip: {
            trigger: 'axis',
            formatter: (params: unknown) => {
                const list = realPoints(params)
                if (!list.length) return ''
                const offset = Number(list[0].axisValue)
                const head = yoyHead(offset, years, rowOf, during)
                const lines = list.map((p) => {
                    const row = rowOf.get(`${p.seriesName}:${offset}`)
                    const when = row ? `${row.d} ${weekday(row.d)}` : '—'
                    return `${p.marker}${p.seriesName} &nbsp;<span style="color:#999">${when}</span>&nbsp; ${num(p.value)} sales/day`
                })
                return [head, ...lines].join('<br/>')
            },
        },
        legend: { data: years.map(String), top: 0, left: 'center' },
        grid: { left: 88, right: 24, top: 40, bottom: 52 },
        xAxis: {
            type: 'category',
            data: offsets.map(String),
            name: 'days from holiday',
            nameLocation: 'middle',
            nameGap: 30,
            nameTextStyle: NAME_TEXT,
            axisLabel: { fontSize: 10, color: '#666' },
        },
        yAxis: yAxisMain,
        series: [
            ...years.map((y) => ({
                name: String(y),
                type: 'line' as const,
                smooth: true,
                symbolSize: 4,
                z: 3,
                data: offsets.map((o) => rowOf.get(`${y}:${o}`)?.sales ?? null),
            })),
            bandSeries(offsets, duringOffsets),
        ].filter(Boolean) as EChartsOption['series'],
    }
}

/**
 * 单一年份的真实日历序列。
 * x 轴沿用该节日的 day_offset 类目，数量与 YoY 图完全相同，两张图的折线因此逐点对齐；
 * 该年没有数据的日子留空，不会把曲线拉伸变形。
 */
function windowOption(rows: TrendRow[], offsets: number[], duringOffsets: number[]): EChartsOption {
    const byOffset = new Map(rows.map((r) => [r.day_offset, r]))
    const labels = offsets.map((o) => {
        const row = byOffset.get(o)
        return row ? `${row.d.slice(5)} ${weekday(row.d)}` : ''
    })

    return {
        tooltip: {
            trigger: 'axis',
            formatter: (params: unknown) => {
                const list = realPoints(params)
                if (!list.length) return ''
                const row = byOffset.get(offsets[list[0].dataIndex])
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
        yAxis: yAxisMain,
        series: [
            {
                name: 'sales',
                type: 'line',
                symbolSize: 4,
                z: 3,
                data: offsets.map((o) => byOffset.get(o)?.sales ?? null),
            },
            bandSeries(offsets, duringOffsets),
        ].filter(Boolean) as EChartsOption['series'],
    }
}
