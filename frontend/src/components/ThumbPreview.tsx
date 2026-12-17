import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import '../styles/ThumbPreview.css'

/** 商品缩略图：24px 小图，悬停弹出大图预览。
 *  弹层用 position: fixed，坐标全部在 JS 里算好（left/top 直接给最终值，
 *  不用 CSS transform），避免百分比 calc 在图片未加载时定位偏移。 */

const POP = 234 // 弹层尺寸：220 图 + 左右各 6px 内边距 + 1px 边框

export default function ThumbPreview({ src, alt }: { src: string; alt: string }) {
    const ref = useRef<HTMLImageElement>(null)
    const [open, setOpen] = useState(false)
    const [pos, setPos] = useState({ left: 0, top: 0 })

    // 弹层是 fixed 定位，坐标不会跟着滚动走，所以打开期间每次滚动都要重算
    const place = useCallback(() => {
        const el = ref.current
        if (!el) return
        const r = el.getBoundingClientRect()
        // 整张缩略图滚出视口就收起，别让弹层孤零零飘在别处
        if (r.bottom < 0 || r.top > window.innerHeight) {
            setOpen(false)
            return
        }
        // 水平：以缩略图为中心，贴近视口边缘时向内收
        const left = Math.min(Math.max(r.left + r.width / 2 - POP / 2, 8), window.innerWidth - POP - 8)
        // 垂直：弹层底边在缩略图顶边上方 8px；顶部放不下就翻到下方
        let top = r.top - POP - 8
        if (top < 8) top = r.bottom + 8
        setPos({ left, top })
    }, [])

    const show = () => {
        place()
        setOpen(true)
    }

    useEffect(() => {
        if (!open) return
        // capture 才能收到内层横向滚动容器（商品表是 overflow-x: auto）的 scroll 事件
        const onScroll = () => place()
        window.addEventListener('scroll', onScroll, true)
        window.addEventListener('resize', onScroll)
        return () => {
            window.removeEventListener('scroll', onScroll, true)
            window.removeEventListener('resize', onScroll)
        }
    }, [open, place])

    return (
        <>
            <img
                ref={ref}
                className="board-mover-thumb"
                src={src}
                alt=""
                loading="lazy"
                tabIndex={0}
                aria-label={alt ? `Preview ${alt}` : 'Preview product photo'}
                onMouseEnter={show}
                onMouseLeave={() => setOpen(false)}
                onFocus={show}
                onBlur={() => setOpen(false)}
                // 图片可能 404 或服务器抖动，加载失败就收起缩略图，不留破图标
                onError={(e) => { e.currentTarget.style.visibility = 'hidden' }}
            />
            {/* 弹层挂到 body：表格前几列是 sticky + z-index，弹层留在 td 里会被表头盖住 */}
            {open &&
                createPortal(
                    <div className="thumb-pop" style={{ left: `${pos.left}px`, top: `${pos.top}px` }}>
                        <img src={src} alt={alt} />
                    </div>,
                    document.body,
                )}
        </>
    )
}