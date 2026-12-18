import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import Chart from './Chart';
import type { ComparisonRow } from '../api';
import { money } from '../format';
import '../styles/ComparisonChart.css';

// 三档颜色配一份图例：之前只有颜色没有说明，红色到底表示「高」还是「异常」全靠猜
const BANDS = [
    { color: '#d9480f', label: '≥ 1.20', desc: 'well above a normal day' },
    { color: '#f08c00', label: '1.00 – 1.19', desc: 'above a normal day' },
    { color: '#adb5bd', label: '< 1.00', desc: 'below a normal day' },
]

interface Props {
    rows: ComparisonRow[]
    /** 点柱子时回传品类名，由上层把 Category 下拉切过去 */
    onPick?: (bizGroup: string) => void
}

function barColor(idx: number): string {
    return idx >= 1.2 ? BANDS[0].color : idx >= 1.0 ? BANDS[1].color : BANDS[2].color
}

export default function ComparisonChart({ rows, onPick }: Props) {
    const option = useMemo<EChartsOption>(() => {
        // 升序：ECharts 将第一个类别绘制在底部
        const sorted = [...rows].sort((a, b) => a.idx - b.idx)

        return {
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                formatter: (params: any) => {
                    const p = Array.isArray(params) ? params[0] : params
                    const row = sorted[p.dataIndex]
                    return [
                        `<b>${row.biz_group}</b>`,
                        `index ${row.idx.toFixed(2)}`,
                        `during ${money(row.sales_day)} / day`,
                        `expected ${money(row.expect_day)} / day`,
                        `${row.days} day(s) with data`,
                    ].join('<br/>')
                },
            },
            // containLabel: 让 ECharts 按实际类目名自动留出左侧空间，长名字不再被截断
            grid: { left: 32, right: 24, top: 24, bottom: 44, containLabel: true },
            xAxis: {
                type: 'value',
                name: 'index (1.00 = normal)',
                nameLocation: 'middle',
                nameGap: 28,
                nameTextStyle: { color: '#666', fontSize: 12 },
            },
            yAxis: {
                type: 'category',
                data: sorted.map((r) => r.biz_group),
                axisLabel: { fontSize: 11 },
            },
            series: [
                {
                    type: 'bar',
                    data: sorted.map((r) => r.idx),
                    itemStyle: {
                        color: (p: any) => barColor(p.value),
                    },
                    markLine: {
                        silent: true,
                        symbol: 'none',
                        data: [{ xAxis: 1 }],
                        lineStyle: { color: '#666', type: 'dashed' },
                        label: { formatter: 'normal', position: 'end' },
                    },
                },
            ],
        }
    }, [rows])

    return (
        <div className="comparison">
            <Chart
                option={option}
                height={Math.max(240, rows.length * 30)}
                label={`Category index: holiday sales divided by a normal day of the same weekday, for ${rows.length} business groups. 1.00 is a normal day.`}
                onClick={onPick}
            />
            <ul className="index-legend">
                {BANDS.map((b, i) => (
                    <li key={b.label} className="index-legend-item">
                        <span className={`index-legend-swatch band-${i}`} />
                        <b>{b.label}</b>
                        <span className="index-legend-desc">{b.desc}</span>
                    </li>
                ))}
            </ul>
        </div>
    )
}