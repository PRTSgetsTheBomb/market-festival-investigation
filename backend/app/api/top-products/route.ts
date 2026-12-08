import type { NextRequest } from 'next/server';
import { getTopProducts, getUpliftTotals } from '@/lib/queries';
import { HttpError, readBizGroup, readDir, readHoliday, readLimit, readMinAmount, readYear } from '@/lib/validate';

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
    try {
        const sp = req.nextUrl.searchParams
        const holiday = readHoliday(sp.get('holiday'))
        const yr = readYear(sp.get('yr')) ?? 2024
        const limit = readLimit(sp.get('limit'))
        // asc = 掉队商品（降幅最大），desc = 爆款
        const dir = readDir(sp.get('dir'))
        // 挡掉窗口内只卖几十块的 SKU，否则榜单被 flag='small' 的行填满
        const minDuring = readMinAmount(sp.get('min_during'), 0)
        // 分类下钻：只在指定品类里排
        const bizGroup = readBizGroup(sp.get('biz_group'))
        const data = await getTopProducts(holiday, yr, limit, dir, minDuring, bizGroup)
        const totals = await getUpliftTotals(holiday, yr, minDuring, bizGroup)
        return Response.json({
            data,
            meta: {
                holiday,
                yr,
                dir,
                min_during: minDuring,
                biz_group: bizGroup ?? 'all',
                rows: data.length,
                totals,
                note: 'uplift = during_sales - expect_sales; category is the biz_group from c_category_map (same taxonomy as the category index); product 291874 is the manual-price placeholder.',
            },
        })
    } catch (err) {
        const status = err instanceof HttpError ? err.status : 500
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status }
        )
    }
}