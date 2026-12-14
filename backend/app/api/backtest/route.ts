import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 临时接口：回测结果先落在 backend/data/backtest-2026.json，由 SQL 跑出来后覆盖 */
export async function GET() {
    try {
        const file = path.join(process.cwd(), 'data', 'backtest-2026.json')
        const raw = await readFile(file, 'utf8')
        return Response.json(JSON.parse(raw))
    } catch (err) {
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status: 500 },
        )
    }
}
