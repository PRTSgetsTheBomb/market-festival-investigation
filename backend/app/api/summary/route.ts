import { getSummary } from "@/lib/queries";

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
    try {
        const data = await getSummary()
        return Response.json({ data: [data], meta: {} })
    } catch (err) {
        return Response.json(
            { error: err instanceof Error ? err.message : 'internal error' },
            { status: 500 },
        )
    }
}
