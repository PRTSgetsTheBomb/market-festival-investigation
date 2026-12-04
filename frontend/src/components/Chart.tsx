import { useEffect, useRef } from "react";
import * as echarts from 'echarts';

interface Props {
    option: echarts.EChartsOption
    height?: number
    /** 图表的无障碍描述，读屏软件用；两个调用方都传 */
    label: string
    /** 点击某个数据点时回调，参数是数据点的名字 */
    onClick?: (name: string) => void
}

export default function Chart({ option, height = 360, label, onClick }: Props) {
    const box = useRef<HTMLDivElement>(null)
    const inst = useRef<echarts.ECharts | null>(null)
    const clickRef = useRef(onClick)
    clickRef.current = onClick


    // 挂载一次：创建实例，卸载时释放资源
    useEffect(() => {
        if (!box.current) return
        const chart = echarts.init(box.current)
        inst.current = chart

        const onResize = () => chart.resize()
        window.addEventListener('resize', onResize)

        // ECharts 回调里拿 ref，避免每次渲染都重新绑定。
        // 折线图「一条线 = 一个系列」，系列名才是要看的（年份）；柱状图的系列没有名字，
        // 退回类目名（品类）。
        const handler = (p: any) => {
            const pick = p.seriesName || p.name
            if (pick != null && pick !== '') clickRef.current?.(String(pick))
        }
        chart.on('click', handler)

        return () => {
            window.removeEventListener('resize', onResize)
            chart.off('click', handler)
            chart.dispose()
            inst.current = null
        }
    }, [])

    // 每次选项更改时替换，不合并
    useEffect(() => {
        inst.current?.setOption(option, true)
    }, [option])

    return (
        <div
            ref={box}
            role='img'
            aria-label={label}
            style={{ width: '100%', height, cursor: onClick ? 'pointer' : undefined }}
        ></div>
    )
}