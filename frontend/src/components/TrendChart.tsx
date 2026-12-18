import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import Chart from './Chart';
import type { BaselineRow, TrendRow, YoyRow } from '../api';
import { money } from '../format';

type Base = {
    offsets: number[]
    duringOffsets: number[]
    baselines: BaselineRow[]
    years: number[]
    /** yoy 模式点某条线时回传年份；逐日图只有一条线，不接点击 */
    onPickYear?: (yr: number) => void
}

type Props =
    | (Base & { rows: YoyRow[]; mode?: 'yoy' })
    | (Base & { rows: TrendRow[]; mode: 'window'; yr: number })

export default function TrendChart(props: Props) {
    const option = useMemo<EChartsOption>(() => {
        return props.mode === 'window'
            ? windowOption(props.rows, props.offsets, props.duringOffsets, props.baselines, props.yr, props.years)
            : yoyOption(props.rows, props.offsets, props.duringOffsets, props.baselines)
    }, [props])

    const label =
        props.mode === 'window'
            ? `Daily sales for ${props.yr}, covering day ${props.offsets[0]} to day ${props.offsets[props.offsets.length - 1]} relative to the holiday. The dashed line is a normal day outside the window.`
            : `Year-over-year daily sales, one line per year (${props.years.join(', ')}), plotted by days from the holiday. Each dashed line is that year's normal day.`

    // 折线图的一条线就是一个系列，seriesName 是年份；逐日图只有一条线，不挂点击
    const onPickLine =
        props.mode === 'window'
            ? undefined
            : (name: string) => {
                const yr = Number(name)
                if (Number.isInteger(yr)) props.onPickYear?.(yr)
            }

    return <Chart option={option} height={360} label={label} onClick={onPickLine} />
}

const num = (v: number | null | undefined) =>
    v == null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 0 })

/**
 * 每一年一个色相 + 一种点形状。
 * 同色系的深浅在四条线交叠时几乎分不出来，所以按年份区分色相；
 * 刻意避开纯红/橙（Category index 里那两个色表示「高于常态」），
 * 同时用不同 symbol 再区分一层，色觉障碍也能靠形状认年。
 */
const YEAR_STYLES = [
    { color: '#0072b2', symbol: 'circle' },
    { color: '#009e73', symbol: 'rect' },
    { color: '#e69f00', symbol: 'triangle' },
    { color: '#cc79a7', symbol: 'diamond' },
    { color: '#56b4e9', symbol: 'roundRect' },
]

function yearStyle(i: number) {
    return YEAR_STYLES[i % YEAR_STYLES.length]
}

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

/** 基线虚线：每年一条，颜色同年份折线，压低透明度避免和折线抢注意力 */
function baselineMarkLine(base: number | undefined, color: string, showLabel: boolean) {
    if (base == null) return undefined
    return {
        silent: true,
        symbol: 'none' as const,
        lineStyle: { color, type: [4, 4] as [number, number], width: 1, opacity: 0.5 },
        label: {
            show: showLabel,
            formatter: `normal ${money(base)}`,
            position: 'insideEndTop' as const,
            // 默认居中会把文字挤出绘图区右边界
            align: 'right' as const,
            color: '#8a8a8a',
            fontSize: 10,
        },
        data: [{ yAxis: base }],
    }
}

/** 同一节日逐年对比：x 是相对节日的天数偏移，每年一条线 */
function yoyOption(
    rows: YoyRow[],
    offsets: number[],
    duringOffsets: number[],
    baselines: BaselineRow[],
): EChartsOption {
    const years = Array.from(new Set(rows.map(r => r.yr))).sort()
    const rowOf = new Map(rows.map((r) => [`${r.yr}:${r.day_offset}`, r]))
    const during = [...duringOffsets].sort((a, b) => a - b)
    const baseOf = new Map(baselines.map((b) => [b.yr, b.base]))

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
                    const base = baseOf.get(Number(p.seriesName))
                    const vs =
                        base && typeof p.value === 'number'
                            ? ` · <b>${(p.value / base).toFixed(2)}×</b> normal`
                            : ''
                    return `${p.marker}${p.seriesName} &nbsp;<span style="color:#999">${when}</span>&nbsp; ${money(Number(p.value))} sales/day${vs}`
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
            ...years.map((y, i) => {
                const { color, symbol } = yearStyle(i)
                return {
                    name: String(y),
                    type: 'line' as const,
                    smooth: true,
                    symbol,
                    symbolSize: 6,
                    z: 3,
                    // 整条折线都能点，不然只有 6px 的数据点能命中，实际点不中
                    triggerLineEvent: true,
                    itemStyle: { color },
                    lineStyle: { color, width: 2 },
                    data: offsets.map((o) => rowOf.get(`${y}:${o}`)?.sales ?? null),
                    markLine: baselineMarkLine(baseOf.get(y), color, false),
                }
            }),
            bandSeries(offsets, duringOffsets),
        ].filter(Boolean) as EChartsOption['series'],
    }
}

/**
 * 单一年份的真实日历序列。
 * x 轴沿用该节日的 day_offset 类目，数量与 YoY 图完全相同，两张图的折线因此逐点对齐；
 * 该年没有数据的日子留空，不会把曲线拉伸变形。
 */
function windowOption(
    rows: TrendRow[],
    offsets: number[],
    duringOffsets: number[],
    baselines: BaselineRow[],
    yr: number,
    years: number[],
): EChartsOption {
    const byOffset = new Map(rows.map((r) => [r.day_offset, r]))
    const labels = offsets.map((o) => {
        const row = byOffset.get(o)
        return row ? `${row.d.slice(5)} ${weekday(row.d)}` : ''
    })
    // 单年图只有一条线，取这一年自己的基线；颜色同年份在 YoY 图里的那一色
    const base = baselines.find((b) => b.yr === yr)?.base
    const { color, symbol } = yearStyle(Math.max(0, years.indexOf(yr)))

    return {
        tooltip: {
            trigger: 'axis',
            formatter: (params: unknown) => {
                const list = realPoints(params)
                if (!list.length) return ''
                const row = byOffset.get(offsets[list[0].dataIndex])
                if (!row) return ''
                const vs = base ? ` · <b>${(row.sales / base).toFixed(2)}×</b> normal` : ''
                return [
                    `<b>${row.d} (${weekday(row.d)})</b> · ${row.holiday_phase}`,
                    `sales ${money(row.sales)} / day${vs}`,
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
                symbol,
                symbolSize: 6,
                z: 3,
                itemStyle: { color },
                lineStyle: { color, width: 2 },
                data: offsets.map((o) => byOffset.get(o)?.sales ?? null),
                markLine: baselineMarkLine(base, color, true),
            },
            bandSeries(offsets, duringOffsets),
        ].filter(Boolean) as EChartsOption['series'],
    }
}
