import { useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import Chart from './Chart'
import { num } from '../format'
import { imageUrl, type ForecastRow } from '../api'

interface Props {
    rows: ForecastRow[]
    /** 点某根柱子的回调，参数是该行的商品编码 */
    onSelect?: (code: string) => void
}

const TOP_N = 12

/** 缩略图边长。坐标轴标签画在 canvas 上，没有 DOM，
 *  所以「悬停放大」只能由 tooltip 承担；这里只负责内嵌小图。 */
const THUMB = 22

/** 截断过长的商品名做坐标轴标签；tooltip 里仍是全名 */
const clip = (s: string, max = 18) => (s.length > max ? `${s.slice(0, max)}…` : s)

/** tooltip 是 HTML：商品名里的 < & " 必须转义，否则会被当成标签 */
const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** rich text 用 {} 和 | 当语法，名字里出现就会把标签解析坏 */
const richSafe = (s: string) => s.replace(/[{}|]/g, ' ')

/**
 * Forecast vs Actual：按实际销量取 Top SKU，把「建议订货量」和「实际卖出量」
 * 并排画出来。数据只有逐 SKU 的窗口合计（没有逐日预测序列），所以用条形
 * 对比而不是折线；用最近一个完整周期做回测。
 */
export default function ForecastVsActualChart({ rows, onSelect }: Props) {
    const compared = useMemo(
        () =>
            rows
                .filter((r) => r.actual_qty != null && r.actual_qty > 0)
                .sort((a, b) => (b.actual_qty ?? 0) - (a.actual_qty ?? 0))
                .slice(0, TOP_N),
        [rows],
    )

    const thumbs = useMemo(() => compared.map((r) => imageUrl(r.image)), [compared])
    // 没配 VITE_IMAGE_BASE 时保持纯文字，不额外加占位空块
    const withThumbs = thumbs.some((u) => u != null)

    const option = useMemo<EChartsOption>(() => {
        const labelFor = (r: ForecastRow) => richSafe(clip(r.name ?? r.product_code))

        // rich 样式是「一图一样式」：每个数据项引用自己的 key，才能指向各自的图片
        const perItemThumb = Object.fromEntries(
            compared.flatMap((_, i) => {
                const src = thumbs[i]
                if (!src) return []
                return [
                    [
                        `t${i}`,
                        { width: THUMB, height: THUMB, align: 'center', borderRadius: 3, backgroundColor: { image: src } },
                    ],
                ]
            }),
        )

        const yData = withThumbs
            ? compared.map((r, i) => {
                  const head = thumbs[i] ? `{t${i}|}` : '{thumbEmpty|}'
                  return `${head}{name|${labelFor(r)}}`
              })
            : compared.map((r) => r.name ?? r.product_code)

        return {
            grid: { left: 8, right: 24, top: 34, bottom: 4, containLabel: true },
            legend: { top: 0, right: 0, itemWidth: 14, itemHeight: 10 },
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                confine: true,
                formatter: (params: unknown) => {
                    const list = (Array.isArray(params) ? params : [params]) as {
                        dataIndex?: number
                        seriesName?: string
                        value?: number
                        color?: string
                    }[]
                    const row = compared[list[0]?.dataIndex ?? -1]
                    if (!row) return ''
                    const src = thumbs[list[0]?.dataIndex ?? -1]
                    const img = src
                        ? `<img class="fc-tip-img" src="${esc(src)}" alt="" onerror="this.style.display='none'">`
                        : ''
                    const rows = list
                        .map((p) => {
                            const dot = `<span class="fc-tip-dot" style="background:${esc(String(p.color ?? 'transparent'))}"></span>`
                            return `<div class="fc-tip-row">${dot}<span>${esc(p.seriesName ?? '')}</span><b>${num(Number(p.value ?? 0))}</b></div>`
                        })
                        .join('')
                    return (
                        `<div class="fc-tip">${img}<div class="fc-tip-body">` +
                        `<div class="fc-tip-name">${esc(row.name ?? row.product_code)}</div>` +
                        `<div class="fc-tip-code">${esc(row.product_code)}</div>` +
                        rows +
                        `</div></div>`
                    )
                },
            },
            xAxis: {
                type: 'value',
                splitLine: { lineStyle: { color: '#eceff1' } },
                axisLabel: { color: '#6e7781' },
            },
            yAxis: {
                type: 'category',
                inverse: true, // 需求最高的排最上面
                data: yData,
                axisLabel: withThumbs
                    ? {
                          color: '#57606a',
                          rich: {
                              name: { padding: [0, 0, 0, 8], color: '#57606a', lineHeight: THUMB },
                              // 无图占位：与缩略图同宽，保证所有名字左端对齐
                              thumbEmpty: {
                                  width: THUMB,
                                  height: THUMB,
                                  align: 'center',
                              },
                              ...perItemThumb,
                          },
                      }
                    : {
                          color: '#57606a',
                          formatter: (name: string) => clip(name),
                      },
                axisLine: { lineStyle: { color: '#d0d7de' } },
                axisTick: { show: false },
            },
            series: [
                {
                    name: 'Recommended',
                    type: 'bar',
                    barGap: '10%',
                    itemStyle: { color: '#0969da', borderRadius: [0, 3, 3, 0] },
                    data: compared.map((r) => r.order_qty),
                },
                {
                    name: 'Actual sold',
                    type: 'bar',
                    itemStyle: { color: '#2da44e', borderRadius: [0, 3, 3, 0] },
                    data: compared.map((r) => r.actual_qty ?? 0),
                },
            ],
        }
    }, [compared, thumbs, withThumbs])

    if (compared.length < 2) return null

    const label = `Forecast vs actual for the top ${compared.length} SKUs by actual sales: recommended order quantity versus actual units sold in the window.`

    return (
        <div className="restock-fcchart">
            <Chart
                option={option}
                height={420}
                label={label}
                onClickParams={(p) => {
                    const idx = (p as { dataIndex?: number }).dataIndex
                    if (idx == null) return
                    const row = compared[idx]
                    if (row) onSelect?.(row.product_code)
                }}
            />
            <p className="restock-legend">
                Blue = what the plan says to order, green = what actually sold in that window.
                A blue bar clearly taller than green is overstock; shorter is shortage. Shown for the
                most recent window that has real sales to compare against.
                {withThumbs && ' Hover a bar to see the product photo.'}
            </p>
        </div>
    )
}