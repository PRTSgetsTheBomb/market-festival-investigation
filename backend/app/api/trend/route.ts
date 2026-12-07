import type { NextRequest } from "next/server";
import { getTrend } from "@/lib/queries";
import { HttpError, readBizGroup, readHoliday, readYear } from "@/lib/validate";

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
    try {
        const sp = req.nextUrl.searchParams
        const holiday = readHoliday(sp.get('holiday'))
        const bizGroup = readBizGroup(sp.get('biz_group'))
        const yr = readYear(sp.get('yr'))
        // 不传年份就返回窗口覆盖的所有年份（/api/trend 的老行为）
        const data = await getTrend(holiday, bizGroup, yr)
        return Response.json({
            data,
            meta: {
                holiday,
                biz_group: bizGroup ?? 'store detail',
                yr: yr ?? 'all',
                rows: data.length,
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