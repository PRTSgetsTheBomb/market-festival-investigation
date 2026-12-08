// 每日趋势行数据接口
export interface TrendRow {
    d: string
    day_offset: number,
    holiday_phase: 'before' | 'during' | 'after'
    /** 节日的 yr（事件所在年），跨年窗口不会混在一起 */
    yr: number
    biz_group?: string
    sales: number
    qty: number 
}

// 分类对比指数接口
export interface ComparisonRow {
    biz_group: string 
    days: number 
    sales_day: number 
    expect_day: number 
    idx: number 
}

// 爆款商品接口
export interface TopProductRow {
    product_code: string 
    name: string | null 
    category: string        // c_category_map 映射后的 biz_group
    during_sales: number 
    expect_sales: number 
    uplift: number 
    ratio: number | null 
    flag: string 
    /** product.ImageLoadPath 原样透传（/images/<uuid>_blob），NULL 表示没有图；
     *  前端拼上图片服务器地址渲染缩略图 */
    image_path: string | null 
}

// 同比（YoY）数据接口
export interface YoyRow {
    yr: number 
    day_offset: number 
    d: string 
    sales: number
    qty: number
}

// 一批 SKU 的增量合计（爆款榜与掉队榜共用口径）
export interface UpliftTotalRow {
    skus: number
    skus_up: number
    skus_down: number
    net_uplift: number
}

// 基线：节期之前那段普通日子的日均销售额
export interface BaselineRow {
    yr: number
    base: number
    days: number
}

// 人工填写的箱规（c_pack_override）
export interface PackOverrideRow {
    product_code: string
    pack_unit: number
    note: string | null
    updated_at: string
}