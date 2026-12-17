// Build c_sku_phase for the 11 API holidays.
// Per holiday-year, aggregate c_daily_sku by contiguous window range (uses the
// (d, product_code) primary key; joining a 2,000-row calendar table to the
// 5.3M-row daily table was minutes, a range scan is ~1s per holiday-year).
//
// Usage: node backend/scripts/build-sku-phase.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import mysql from 'mysql2/promise'

const here = path.dirname(fileURLToPath(import.meta.url))
const envPath = path.resolve(here, '..', '.env.local')
const env = {}
for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

const HOLIDAYS = [
    'Lunar New Year', 'Zhongqiu', 'Christmas & New Year', 'Easter',
    'Australia Day', 'Anzac Day', 'AFL Grand Final', 'Melbourne Cup',
    'Mothers Day', 'Yuanxiao', 'Duanwu',
]
const round2 = (v) => Math.round(v * 100) / 100
const round4 = (v) => Math.round(v * 10000) / 10000

const conn = await mysql.createConnection({
    host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER,
    password: env.DB_PASSWORD, database: env.DB_NAME, dateStrings: true,
})

const ddl = fs.readFileSync(path.join(here, 'sku-phase.sql'), 'utf8')
const ddlStatements = ddl.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean)
for (const stmt of ddlStatements) await conn.query(stmt)

const inList = HOLIDAYS.map(() => '?').join(',')

// Rule A ownership of core ("during") dates across all events.
const [ownedRows] = await conn.query(
    `SELECT d, holiday, yr FROM (
       SELECT c.d, c.holiday, c.yr,
              ROW_NUMBER() OVER (
                PARTITION BY c.d
                ORDER BY c.tier ASC, es.core_sales DESC, c.holiday ASC
              ) AS rn
         FROM c_calendar c
         JOIN (
           SELECT e.holiday, e.yr, e.tier, COALESCE(SUM(s.sales), 0) AS core_sales
             FROM c_event e
             LEFT JOIN c_daily_store s ON s.d BETWEEN e.d_start AND e.d_end
            GROUP BY e.holiday, e.yr, e.tier
         ) es ON es.holiday = c.holiday AND es.yr = c.yr
        WHERE c.holiday_phase = 'during'
     ) ranked WHERE rn = 1`,
)
const ownedByHy = new Map()
for (const r of ownedRows) {
    const key = `${r.holiday}|${Number(r.yr)}`
    const list = ownedByHy.get(key) ?? []
    list.push(String(r.d))
    ownedByHy.set(key, list)
}

// Phase day bounds for the 11 API holidays.
const [calRows] = await conn.query(
    `SELECT holiday, yr, holiday_phase, MIN(d) AS a, MAX(d) AS b, COUNT(*) AS n
       FROM c_calendar
      WHERE holiday IN (${inList})
      GROUP BY holiday, yr, holiday_phase`,
    HOLIDAYS,
)
const calByHy = new Map()
for (const r of calRows) {
    const key = `${r.holiday}|${Number(r.yr)}`
    const rec = calByHy.get(key) ?? { holiday: r.holiday, yr: Number(r.yr) }
    rec[r.holiday_phase] = { a: String(r.a), b: String(r.b), n: Number(r.n) }
    calByHy.set(key, rec)
}

// Baseline ranges and counts.
const [baseRows] = await conn.query(
    `SELECT holiday, yr, d_start, d_end, DATEDIFF(d_end, d_start) + 1 AS days
       FROM c_baseline WHERE holiday IN (${inList})`,
    HOLIDAYS,
)
const baseByHy = new Map(baseRows.map((r) => [`${r.holiday}|${Number(r.yr)}`, r]))
const baseCache = new Map()
async function loadBaseline(start, end) {
    const key = `${start}|${end}`
    if (!baseCache.has(key)) {
        const [rows] = await conn.query(
            `SELECT product_code, SUM(qty) AS qty, SUM(sales) AS sales
               FROM c_daily_sku WHERE d BETWEEN ? AND ? GROUP BY product_code`,
            [start, end],
        )
        baseCache.set(key, new Map(rows.map((r) => [r.product_code, r])))
    }
    return baseCache.get(key)
}

await conn.query('DELETE FROM c_sku_phase')
const started = Date.now()
let totalRows = 0

for (const [key, cal] of [...calByHy.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const { holiday, yr } = cal
    const duringDates = ownedByHy.get(key) ?? []
    const before = cal.before, after = cal.after
    if (!duringDates.length || !before || !after) continue
    const base = baseByHy.get(key)
    if (!base) continue

    const t0 = Date.now()
    const winStart = before.a
    const winEnd = after.b
    const duringPlaceholders = duringDates.map(() => '?').join(',')
    const [rows] = await conn.query(
        `SELECT product_code,
                SUM(CASE WHEN d <= ? THEN qty ELSE 0 END) AS qty_before,
                SUM(CASE WHEN d <= ? THEN sales ELSE 0 END) AS sales_before,
                SUM(CASE WHEN d >= ? THEN qty ELSE 0 END) AS qty_after,
                SUM(CASE WHEN d >= ? THEN sales ELSE 0 END) AS sales_after,
                SUM(CASE WHEN d IN (${duringPlaceholders}) THEN qty ELSE 0 END) AS qty_during,
                SUM(CASE WHEN d IN (${duringPlaceholders}) THEN sales ELSE 0 END) AS sales_during
           FROM c_daily_sku
          WHERE d BETWEEN ? AND ?
          GROUP BY product_code`,
        [before.b, before.b, after.a, after.a, ...duringDates, ...duringDates, winStart, winEnd],
    )
    const [liftRows] = await conn.query(
        `SELECT product_code, flag, first_seen FROM c_sku_lift WHERE holiday = ? AND yr = ?`,
        [holiday, yr],
    )
    const lift = new Map(liftRows.map((r) => [r.product_code, r]))
    const baseline = await loadBaseline(String(base.d_start), String(base.d_end))

    const daysBefore = Number(before.n), daysDuring = duringDates.length, daysAfter = Number(after.n)
    const baseDays = Number(base.days)
    const coreStart = [...duringDates].sort()[0]
    const coreCut = new Date(Date.parse(`${coreStart}T00:00:00Z`) - 120 * 86400000).toISOString().slice(0, 10)

    const values = []
    for (const r of rows) {
        const qtyBefore = Number(r.qty_before) || 0
        const qtyDuring = Number(r.qty_during) || 0
        const qtyAfter = Number(r.qty_after) || 0
        if (!(qtyBefore || qtyDuring || qtyAfter)) continue
        const salesBefore = Number(r.sales_before) || 0
        const salesDuring = Number(r.sales_during) || 0
        const salesAfter = Number(r.sales_after) || 0
        const b = baseline.get(r.product_code)
        const baseQty = Number(b?.qty) || 0
        const baseSales = Number(b?.sales) || 0
        const baseQtyPerDay = baseQty / baseDays
        const baseSalesPerDay = baseSales / baseDays
        const expectedQty = baseQtyPerDay * daysDuring
        const expectedSales = baseSalesPerDay * daysDuring
        const qtyUplift = round2(qtyDuring - expectedQty)
        const qtyRatio = expectedQty > 0 ? round4(qtyDuring / expectedQty) : null
        const salesUplift = round2(salesDuring - expectedSales)
        const salesRatio = expectedSales > 0 ? round4(salesDuring / expectedSales) : null
        const l = lift.get(r.product_code)
        const firstSeen = l?.first_seen ? String(l.first_seen) : null
        let status
        if (r.product_code === '291874') status = 'manual_price'
        else if (baseQtyPerDay === 0 && qtyDuring > 0) status = firstSeen && firstSeen > coreCut ? 'new_product' : 'zero_baseline'
        else if (qtyDuring <= 0) status = 'zero_sales'
        else if (expectedQty > 0 && expectedSales > 0 && qtyDuring < expectedQty && salesDuring > expectedSales
            && baseQtyPerDay > 0
            && (salesDuring / qtyDuring) > (baseSalesPerDay / baseQtyPerDay) * 1.1) status = 'price_up'
        else if (baseQtyPerDay > 0 && qtyBefore > baseQtyPerDay * daysBefore * 1.1
            && (expectedQty === 0 || qtyDuring / expectedQty < 1.2)) status = 'pre_stock'
        else if (expectedQty > 0 && expectedSales > 0 && qtyDuring / expectedQty >= 1.2 && salesDuring / expectedSales >= 1.2) status = 'ok'
        else status = 'manual_review'

        values.push([
            holiday, yr, r.product_code,
            round2(qtyBefore), round2(salesBefore), round2(qtyDuring), round2(salesDuring),
            round2(qtyAfter), round2(salesAfter),
            daysBefore, daysDuring, daysAfter, baseDays,
            round4(baseQtyPerDay), round4(baseSalesPerDay),
            round2(expectedQty), round2(expectedSales),
            qtyUplift, qtyRatio, salesUplift, salesRatio,
            status, l?.flag ?? 'small', firstSeen,
        ])
    }

    const chunk = 500
    for (let i = 0; i < values.length; i += chunk) {
        await conn.query(
            `INSERT INTO c_sku_phase (
               holiday, yr, product_code,
               qty_before, sales_before, qty_during, sales_during, qty_after, sales_after,
               days_before, days_during, days_after, base_days,
               base_qty_per_day, base_sales_per_day,
               expected_qty, expected_sales, qty_uplift, qty_ratio, sales_uplift, sales_ratio,
               evidence_status, flag, first_seen
             ) VALUES ?`,
            [values.slice(i, i + chunk)],
        )
    }
    totalRows += values.length
    console.log(`${holiday} ${yr}: ${values.length} rows in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}

console.log(`done: ${totalRows} rows in ${((Date.now() - started) / 1000).toFixed(1)}s`)
const [st] = await conn.query('SELECT evidence_status, COUNT(*) AS n FROM c_sku_phase GROUP BY 1 ORDER BY 2 DESC')
console.log(st)
await conn.end()
