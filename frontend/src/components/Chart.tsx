import { useEffect, useRef } from "react";
import * as echarts from 'echarts';

interface Props {
    option: echarts.EChartsOption
    height?: number
    /** 图表的无障碍描述，读屏软件用；两个调用方都传 */
    label: string
    /** 点击某个数据点时回调，参数是数据点的名字 */
    onClick?: (name: string) => void
    /** 需要拿到原始点击参数（dataIndex 等）时用这个，优先级高于 onClick */
    onClickParams?: (params: unknown) => void
}

export default function Chart({ option, height = 360, label, onClick, onClickParams }: Props) {
    const box = useRef<HTMLDivElement>(null)
    const inst = useRef<echarts.ECharts | null>(null)
    const clickRef = useRef(onClick)
    clickRef.current = onClick
    const paramsRef = useRef(onClickParams)
    paramsRef.current = onClickParams


    // 挂载一次：创建实例，卸载时释放资源
    useEffect(() => {
        if (!box.current) return
        const chart = echarts.init(box.current)
        inst.current = chart

        const onResize = () => chart.resize()
        window.addEventListener('resize', onResize)
        // 容器尺寸变了（切 tab 显隐、栅格换列、侧栏收起）不会触发 window 的 resize，
        // 只监听 window 会把图留在 0 宽的空白状态
        const ro = new ResizeObserver(onResize)
        ro.observe(box.current)

        // ECharts 回调里拿 ref，避免每次渲染都重新绑定。
        // 折线图「一条线 = 一个系列」，系列名才是要看的（年份）；柱状图的系列没有名字，
        // 退回类目名（品类）。
        const handler = (p: any) => {
            // 有原始参数回调时优先用它：类目轴上的名字是富文本，拿不到真实值
            if (paramsRef.current) {
                paramsRef.current(p)
                return
            }
            const pick = p.seriesName || p.name
            if (pick != null && pick !== '') clickRef.current?.(String(pick))
        }
        chart.on('click', handler)

        return () => {
            window.removeEventListener('resize', onResize)
            ro.disconnect()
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