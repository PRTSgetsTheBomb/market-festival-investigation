import type { NextRequest } from 'next/server'
import { forecast } from '@/lib/forecast'
import { defaultBaseline, HttpError, readBaseline, readBizGroup, readDir, readGrowth, readHoliday, readLimit, readMinAmount, readSellThrough, readSort, readTargetYear } from '@/lib/validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
    try {
        const sp = req.nextUrl.searchParams
        const holiday = readHoliday(sp.get('holiday'))
        const targetYr = readTargetYear(sp.get('target_yr'))
        const growth = readGrowth(sp.get('growth'))
        const minAmount = readMinAmount(sp.get('min_amount'))
        const sellThrough = readSellThrough(sp.get('sell_through'))
        const limit = readLimit(sp.get('limit'), 100, 500)
        const sort = readSort(sp.get('sort'))
        const dir = readDir(sp.get('dir'))
        const bizGroup = readBizGroup(sp.get('biz_group'))
        const baseline = readBaseline(sp.get('baseline'), defaultBaseline(holiday))
        // 导出 CSV 时要全量：不能只给 limit 行
        const all = sp.get('all') === '1'

        const result = await forecast({ holiday, targetYr, growth, minAmount, sellThrough, limit, sort, dir, bizGroup, all, baseline })
        // 影子模式：baseline=recent 时额外算一遍 p75，只记日志不改变返回
        if (baseline === 'recent' && process.env.FORECAST_SHADOW_P75 === '1') {
            try {
                const shadow = await forecast({ holiday, targetYr, growth, minAmount, sellThrough, limit, sort, dir, bizGroup, all, baseline: 'p75' })
                console.log(JSON.stringify({
                    shadow: 'p75-vs-recent', holiday, target_yr: targetYr,
                    recent: result.meta.totals, p75: shadow.meta.totals,
                }))
            } catch (e) {
                console.warn('shadow p75 failed:', e instanceof Error ? e.message : e)
            }
        }
        return Response.json(result)
    } catch (err) {
        const status = err instanceof HttpError ? err.status : 500
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status },
        )
    }
}
