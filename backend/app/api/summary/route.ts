import { HttpError, readBizGroup, readHoliday, readYear } from "@/lib/validate"
import { getSummary } from "@/lib/queries";

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
    try {
        const sp = new URL(req.url).searchParams
        const holiday = sp.get('holiday')
        const yr = sp.get('yr')
        const bizGroup = sp.get('biz_group')

        if (holiday || yr) {
            // 窗口汇总必须同时给节日和年份，否则退化成全量快照
            if (!holiday || !yr) throw new HttpError(400, 'holiday and yr are both required for a window summary')
            const h = readHoliday(holiday)
            const y = readYear(yr)
            if (y == null) throw new HttpError(400, `unknown year: ${yr}`)
            const g = readBizGroup(bizGroup)
            const data = await getSummary(h, y, g)
            return Response.json({ data: [data], meta: {} })
        }

        const data = await getSummary()
        return Response.json({ data: [data], meta: {} })
    } catch (err) {
        const status = err instanceof HttpError ? err.status : 500
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status },
        )
    }
}
