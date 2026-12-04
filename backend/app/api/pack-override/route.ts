import type { NextRequest } from 'next/server'
import {
    deletePackOverride,
    listPackOverrides,
    upsertPackOverride,
} from '@/lib/queries'
import { HttpError, readPackCode, readPackUnit } from '@/lib/validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function fail(err: unknown) {
    const status = err instanceof HttpError ? err.status : 500
    return Response.json(
        { error: err instanceof Error ? err.message : 'internal error' },
        { status },
    )
}

export async function GET() {
    try {
        const data = await listPackOverrides()
        return Response.json({
            data,
            meta: {
                rows: data.length,
                note: 'manual pack sizes, applied to /api/forecast for every holiday',
            },
        })
    } catch (err) {
        return fail(err)
    }
}

// PUT ?code=000377&unit=15[&note=...] 新增或覆盖
export async function PUT(req: NextRequest) {
    try {
        const sp = req.nextUrl.searchParams
        const code = readPackCode(sp.get('code'))
        const unit = readPackUnit(sp.get('unit'))
        const note = sp.get('note')?.slice(0, 200) ?? null
        await upsertPackOverride(code, unit, note)
        return Response.json({ data: { product_code: code, pack_unit: unit, note } })
    } catch (err) {
        return fail(err)
    }
}

// DELETE ?code=000377 恢复使用报价表的箱规
export async function DELETE(req: NextRequest) {
    try {
        const code = readPackCode(req.nextUrl.searchParams.get('code'))
        const affected = await deletePackOverride(code)
        return Response.json({ data: { product_code: code, removed: affected > 0 } })
    } catch (err) {
        return fail(err)
    }
}
