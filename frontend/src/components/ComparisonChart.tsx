import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import Chart from './Chart';
import type { ComparisonRow } from '../api';

export default function ComparisonChart({ rows }: { rows: ComparisonRow[] }) {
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
                        `during ${row.sales_day.toLocaleString()} / day`,
                        `expected ${row.expect_day.toLocaleString()} / day`,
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
                        color: (p: any) => (p.value >= 1.2 ? '#d9480f' : p.value >= 1.0 ? '#f08c00' : '#adb5bd'),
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

    return <Chart option={option} height={Math.max(240, rows.length * 30)} />
}