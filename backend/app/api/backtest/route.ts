import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 旧表独立可用；新表只接受基于同一份旧报表生成的逐节日聚合。 */
export async function GET() {
    try {
        const file = path.join(process.cwd(), 'data', 'backtest-2026.json')
        const raw = await readFile(file, 'utf8')
        const archive = JSON.parse(raw)
        try {
            const comparison = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'backtest-2026-comparison.json'), 'utf8'))
            const fingerprint = createHash('sha256').update(raw.replace(/\r\n/g, '\n')).digest('hex')
            if (comparison.archiveSha256 !== fingerprint) throw new Error('comparison archive fingerprint mismatch')
            return Response.json({ ...archive, comparison })
        } catch {
            return Response.json({ ...archive, comparison: null })
        }
    } catch (err) {
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status: 500 },
        )
    }
}
