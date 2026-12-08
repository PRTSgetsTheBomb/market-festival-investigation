# Restock plan — 待办清单

来源：COO / 店主 2026-12-04 对 Restock plan 页面的评审意见。
状态：`todo` 未开始 ｜ `doing` 进行中 ｜ `done` 已完成

## 必须先改

| # | 任务 | 状态 | 说明 / 验收标准 |
|---|---|---|---|
| 1 | 排查显著性筛选 | **done** | 原逻辑 `min(2, n_yrs)` 让只卖过一年的商品凭一次 ratio 入选。现要求每个历史年都有记录，且各年 ratio 均值 ≥ 1.2、至少一年 ≥ 1.2（方案 B）。Golden Crunch（只有 2025 记录）已剔除。 |
| 2 | 箱规问题 | **done** | 箱规不再参与任何计算：订货量按件、单价直接用 `product.LastOrderPrice`。表格/卡片/CSV 里的箱规列全部移除。代价：若某次进货是整箱价且低于零售价，成本会被低估（无箱规数据时的已知盲区）。 |
| 3 | 两年样本以最近一年为主 | **done** | `values.length >= 3` 才用分位，否则取最近一年，响应新增 `method: 'quantile' \| 'last_year'`，卡片与表格显示 "last year basis"。제주 삼다수 2L 从 360 件降到 8 件（低于门槛已剔除）；참이슬 从 6,078 降到 4,558。 |
| 4 | 利润口径偏乐观 | todo | 现在 `revenue = order × retail`，等于假设全部卖完。应改为"预计可售数量 × 零售价"，并单列预计剩余（卖不掉）金额。 |

## 店主还需要

| # | 任务 | 状态 | 说明 / 依赖 |
|---|---|---|---|
| 5 | 扣减现有库存与在途订单 | todo | **阻塞**：需要先确认 POS 里是否有库存/在途表。$770k 是总需求，不是现在要花的钱。 |
| 6 | 分批下单 | todo | 按周 + 按供应商拆分，生鲜优先。依赖供应商字段（`product` 里可能没有）。 |
| 7 | 时间窗口 | todo | 现在是"2026 圣诞"，但窗口 11-26 已开始、数据只到 10-22。需要区分"今年补货（剩余天数）"和"规划明年（2027）"两种模式。 |
| 8 | 手动改数量 + 导出 | todo | 改数量后总额联动；按供应商导出采购单。前端为主。 |

## 界面问题

| # | 任务 | 状态 | 说明 |
|---|---|---|---|
| 9 | 利润条方向反了 | **done** | 已删除该进度条。它填充的是 `cost / revenue`，而文字写的是 margin，两者互补（37% 毛利配 63% 的绿条），且绿色语义与「条越长越差」相反；卡片上已有 cost / revenue 两个大数字，条不带来新信息。现只保留 `37% margin · $20,465 profit` 一行文字。 |
| 10 | 合计差 1 | todo | 每格独立取整后再相加，与总数差 1（4,458 − 1,320 − 2,606 = 532，页面显示 531）。应先加总再取整。 |
| 11 | 默认表格 + 风险筛选 | todo | 1,343 个商品卡片刷不动。默认 Table，并加"只看有风险的商品"（low sample / outlier / 价格不可信）。 |
| 12 | 分位数说明与图例不一致 | todo | 文案写礼盒用 P90，图例只有 P50/P75。 |
| 13 | quantile 列在只有两年历史时无意义 | todo | #3 之后，2026 圣诞全部行都是 `method = last_year`，但表格仍显示 P75，容易误读。应在该情况下把列标成 "—（last year）" 或整列隐藏。 |

## 页面重构（COO / STC 2026-12-07）

参照给的参考版面：标题 + 分区 pill tab、一行 5 个 KPI、2×2 面板。
骨架已建：`frontend/src/components/RetailBoard.tsx` + `styles/RetailBoard.css`，入口为顶部 `Board` 标签。

| # | 任务 | 状态 | 说明 |
|---|---|---|---|
| 14 | Board 骨架 | **done** | 头部四个 pill（仅第一个可用）、5 个 KPI 卡、4 个面板占位 |
| 15 | KPI 行接真实数据 | **done** | 5 格：revenue $100,443,791、invoices 3,415,312、units 17,542,432（`c_daily_store`）、average basket $29.41（派生）、**gross margin 29.4%**。毛利来自预计算表 `c_sku_margin`（`backend/scripts/sku-margin.sql`）：POS 不记成本，改用「数量 × 最近一次采购价」反推 COGS，并用「采购价 < 实际售价」过滤掉 280 个「整箱价当单件价」的异常行。只报毛利率不报毛利额：成本只覆盖 84.4% 的销售额（余下主要是 MANKEUMI 自营肉类，自产无采购记录），外推会失真。**客户数已移除**：`invoice_head.CustomerCode` 里 59% 的发票是占位码 `000001`（`customer` 表叫 POINTOFSALES），按它去重得到的是会员 ID 数（60,601）而非顾客数，且本任务看商品销量不看客数。 |
| 16 | 面板 1：节前/中/后销量趋势 | **done** | `/api/trend` 增加可选 `yr` 参数（不传保持旧行为），面板用 `c_calendar` + `c_daily_group` 汇总全店，按 `day_offset` −28…+29 画柱状图，颜色区分 before / during / after，并给出三阶段日均与「during vs before」。默认 2025（快照止于 2026-10-22，2026 圣诞窗口整段在数据外），可切 2023/2024/2025。实测 2025：before $61,533/day、during $76,376/day（+24%）、after $61,869/day。 |
| 17 | 面板 2：按品类收入 | **done** | 读 `c_index_dow`（不新增接口，沿用 `/api/comparison?yr=`）。条形以 1.00 为中心左右展开（右=高于平常），列同时给 $/日与占窗口收入比——只画指数会误导：Baby 指数 1.67 但一天只卖 $26。默认按窗口收入排序，可切按指数。`†` 表示该品类只有部分日期有销售（Baby 8/9 天、In-store Food 1/9 天）。实测 2025：10 个品类合计 $687,384，与面板 1 的 during 总额**分毫不差**。`Bakery & Festive` 指数 0.78 是唯一低于平常的组，值得当线索查品类映射。 |
| 18 | 面板 3：Top products | **done** | 读 `c_sku_lift`，沿用上一版 Top products 的表格形态（# / code / product / category / during / expected / uplift / ratio / flag），分类 pill 复用 `ProductTable.css` 的 `.cat-*` 配色。`/api/top-products` 新增 `dir`（asc=按降幅）与 `min_during`（默认 0，不改旧行为），meta 增 `totals`（净增量/涨跌家数）。默认「涨」看补货名单、「跌」看该清的货——后者现有 Restock 页面完全看不到。门槛取 $100（即 `flag='small'` 的边界），否则 8,810 行里 5,949 行小额波动会把榜单塞满。表格 9 列，占满整行。实测 2025：1,443 个 SKU 净增 **+$149,951**，1,135 涨 / 307 跌。 |
| 19 | ~~面板 4：Restock 摘要~~ | **dropped** | 与 Restock 整页重复，按店主意见删除该占位框；面板区现在是 2 个半宽 + 1 个整行。 |
| 19b | 年份切换上移 | **done** | 三个面板各挂一个年份切换太吵，改为 Board 头部统一（`2023 / 2024 / 2025`），三个面板共用同一个 `yr`。 |
| 20 | 分区 tab 的内容定义 | todo | Returns / Promotions / Shipment 三块需要先确认数据是否支持，否则改成我们有的分区 |
| 21 | 合并三个标签页 | **done** | 顶部只剩 Board 一个标签；Analysis 的四张图与 Restock plan 都挂在同一页上（Board 骨架 → 分析区 → Restock） |
| 22 | 把分析区搬进面板 | todo | 现在占位面板在上、真实图表在下，出现"空框在前"。应把 yoy / 日序列 / 品类 / Top 商品分别放进四个面板，删掉下面重复的 section |
| 23 | 页头收敛 | todo | 页面有两个标题（Holiday Sales Inspect + Christmas Retail Sales…），合并成一行 |
| 24 | 节日切换入口 | **done** | TopBar 的三个下拉随旧分析区一起被 `SHOW_LEGACY = false` 关掉，Board 完全没有换节日的入口。现在节日下拉放进 Board 头部（11 个白名单节日，默认仍是 Christmas & New Year）。年份按钮改为按「该节日有节日当天销售」生成：Christmas 只到 2025（2026 窗口整段在快照外，0 行），Melbourne Cup 也只到 2025（2026 只有节前 3 天），其余节日到 2026；这个口径下 11 个节日的可选年份与 `c_index_dow` / `c_sku_lift` 完全一致。`/api/trend` 新增 `yr` 字段，Board 一次取回该节日所有年份——既供面板 1 画图，也用来算可选年份，省掉一次重复请求。Category 下拉不带回：面板 2 本身就是按品类展开的，没有"单品类"语境。 |

## 口径变更记录

| 口径 | SKU | 采购成本 | 说明 |
|---|---|---|---|
| 整箱取整 + `min(2,n)` | 1,901 | $977,685 | 初始版本，小需求被整箱放大 |
| 单件 + 严格两年 | 546 | $370,396 | 每个历史年 ratio 都要 ≥ 1.2，过严 |
| 单件 + 均值 1.2 | 1,343 | $770,289 | 方案 B |
| **单件 + 均值 1.2 + 两年取最近一年（当前）** | **1,238** | **$699,757** | 方案 B + #3 |

其他当前口径：

- 历史窗口：`2023-12-01 ~ 2026-10-22`，目标年窗口必须完整落在区间内
- 分位：短保 P50 / 礼盒 P90 / 其余 P75（≥3 年才有意义，见 #3）
- 剔除条件：去年窗口无销售、非显著、金额 < min_amount
- 图片：库里只有路径（`product.ImageLoadPath`），文件不在数据库/VM 上，暂用首字母占位，配 `VITE_IMAGE_BASE` 即可切换为真图

## 相关文件

- `backend/lib/forecast.ts` — 预测与筛选逻辑
- `frontend/src/components/RestockPlan.tsx` — 筛选条、表格、汇总
- `frontend/src/components/RestockCards.tsx` — 卡片视图
- `frontend/src/styles/RestockCards.css` — 卡片与品类配色
