import type { NextRequest } from 'next/server'
import { forecast } from '@/lib/forecast'
import { HttpError, readDir, readGrowth, readHoliday, readLimit, readMinAmount, readPackOverrides, readSort, readTargetYear } from '@/lib/validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
    try {
        const sp = req.nextUrl.searchParams
        const holiday = readHoliday(sp.get('holiday'))
        const targetYr = readTargetYear(sp.get('target_yr'))
        const growth = readGrowth(sp.get('growth'))
        const minAmount = readMinAmount(sp.get('min_amount'))
        const limit = readLimit(sp.get('limit'), 100, 500)
        const sort = readSort(sp.get('sort'))
        const dir = readDir(sp.get('dir'))
        const packOverrides = readPackOverrides(sp.get('pack'))

        const result = await forecast({ holiday, targetYr, growth, minAmount, limit, sort, dir, packOverrides })
        return Response.json(result)
    } catch (err) {
        const status = err instanceof HttpError ? err.status : 500
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status },
        )
    }
}
