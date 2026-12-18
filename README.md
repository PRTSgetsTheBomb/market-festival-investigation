# market-analysis

澳洲连锁超市节庆销售分析：生产库只读导出 → 本地建分析表 → Next.js 只读 API → React + ECharts 前端看板。

## 项目结构

```
backend/               Next.js 14 API（Route Handlers + mysql2 连接池）
frontend/              Vite + React 18 + ECharts 前端
data/                  导出的 CSV
queries/               导出用 SQL
market-sql-da-intern/  前期口径梳理、建表与补丁脚本
out/                   图表与中间产物
load_check.py          CSV 行数与一致性校验
start.bat / stop.bat   本地一键启动 / 关闭 SSH 隧道
```

`data/`、`queries/`、`market-sql-da-intern/`、`out/`、`tunnel.cmd` 属本地数据与内网配置，未纳入版本控制。

## 数据链路

1. 在 Workbench 跑 `queries/` 里的导出 SQL，把结果导出成 CSV 放到 `data/`
2. 用 `market-sql-da-intern/` 的建表脚本在本地库建 `c_calendar`、`c_daily_group`、`c_index_dow`、`c_sku_lift` 等表，以及 `v_yoy` 视图
3. `backend/` 通过 mysql2 只读查询上述表，暴露 `/api/*` 接口
4. `frontend/` 调 `/api/*` 渲染图表

## 环境要求

- Node.js 18+
- Python 3.8+（只有 `load_check.py` 用到）
- 一个只读 MySQL 账号；本地通过 SSH 隧道映射到 `127.0.0.1:3307`（`tunnel.cmd`）

## 后端配置

`backend/.env.local`（不入库）：

```
DB_HOST=127.0.0.1
DB_PORT=3307
DB_USER=...
DB_PASSWORD=...
DB_NAME=prod_20261023
```

未设置时回落到上面的默认值（密码默认为空）。

## 本地启动

1. `start.bat` —— 先拉起 SSH 隧道（3307），再在 `backend/` 跑 `next dev`，服务在 <http://localhost:3000>
2. `cd frontend` → `npm install` → `npm run dev`，Vite 在 <http://localhost:5173>，`/api` 已代理到 3000 端口
3. `stop.bat` 关闭隧道（后端窗口需手动关闭）

后端首页 <http://localhost:3000> 列出了几个可直接点开的示例接口。

## API

统一返回 `{ data: [...], meta: {...} }`；出错返回 `{ error: string }` 并带对应状态码。

| 接口 | 参数 | 说明 |
| --- | --- | --- |
| `GET /api/yoy` | `holiday` 必填，`biz_group` 选填 | 节庆窗口内的同比日曲线，每行带 `yr` / `day_offset` / 真实日期 `d`。不传 `biz_group` 读现成的 `v_yoy` 视图（日期从 `c_calendar` 取），传了就实时聚合 |
| `GET /api/trend` | `holiday` 必填，`biz_group` 选填 | 窗口内每日 `sales` / `qty`，附 `day_offset` 与 `before` / `during` / `after` 相位 |
| `GET /api/baseline` | `holiday` 必填，`biz_group` 选填 | 节期之前 28 天的日均销售额 `base`（已剔除其他节日的 during 日），只用来画参考虚线 |
| `GET /api/comparison` | `holiday` 必填，`yr` 选填 | 各业务组的星期对齐指数 `idx`（1.00 为常态） |
| `GET /api/top-products` | `holiday` 必填，`yr` 选填（默认 2024），`limit` 选填（1–100，默认 20） | 按 `uplift` 降序的爆款商品，`category` 经 `c_category_map` 映射成与 Category index 同一套 `biz_group` |
| `GET /api/forecast` | `holiday`、`target_yr` 必填；`growth`、`min_amount`、`limit`、`sort`、`dir`、`biz_group`、`all`、`baseline` 选填 | 按节日预测备货量、成本与毛利。**全部按件下单**：箱规不参与任何计算，单价直接用 `product.LastOrderPrice`。窗口日期由 `backend/lib/holidays.ts` 的规则推（农历 / 固定日 / 第几个星期几 / 复活节 / 圣诞）；AFL Grand Final 由联盟每年公布、没有法定规则，按「9 月最后一个星期五」推（与 2023–2026 的实际日期一致），并在 `meta.window.estimated` 标记，其余节日不带该字段。`baseline` 取 `recent`（默认，节前 56 天按星期几的运行率）或 `p75`（历史年分位）；不传时由服务端环境变量决定 |

参数白名单，不在表内直接 400：

- `holiday`：Easter、Zhongqiu、Lunar New Year、Christmas & New Year、AFL Grand Final、Duanwu、Yuanxiao、Australia Day、Anzac Day、Melbourne Cup、Mothers Day
- `biz_group`：Asian Grocery、Baby、Bakery & Festive、Fresh & Frozen、Health & Supplements、Household、In-store Food & Wholesale、Manual Price、Personal Care、Snacks Drinks Liquor
- `yr`：2023 – 2026
- `target_yr`：2024 – 2028

### 为什么没有箱规

早期版本按整箱取整下单，并做过一套「人工箱规」表（`c_pack_override`）。现在**整条链路已删除**：供应商报价里约 2.5% 的 SKU 拿不到箱规，而报价历史、采购行 `QtyDescription`、`Price ÷ CalculatedBuyingPrice` 三者互相矛盾（一致率仅 16–44%），无法自动推断；人工维护的成本又高于收益。改为一律按件下单，代价是若某次进货是整箱价且低于零售价，成本会被低估（已知盲区，靠 `price_check='unverified'` 把这类行剔出金额汇总）。

数据库里的 `c_pack_override` 表保留未删，代码已不再读写。

### Restock plan 的两种视图

Restock plan 页默认是**卡片墙**（`Cards`）：一个 SKU 一张卡，按业务组分区。卡片只留三个下单要看的数（件数 / 进货金额 / 毛利），历史销量缩成一行小字，标记只在需要处理时才出现（`check price`、`low sample`、`outlier`），每张卡都是 300px 起跳、1440 宽排 4 列。卡片可用右上角的 `Sort` 按 *biggest spend / most units / most profit / best margin / name A–Z* 排序，旁边的 ↑↓ 切换升降序。排序在服务端做（`limit` 是按新口径取 Top-N 而不是只把已显示的 100 条重排），卡片和分区的顺序都直接用接口返回的顺序，所以一次排序只会更新一次画面。要看货架价或按任意列排序时切到 `Table`，表格的列冻结与固定表头都在——两个视图共用同一个排序口径，切来切去不会换顺序。

**刷新不会丢位置**：页签、Restock 的筛选条件（节日 / 目标年 / 增长 / 最小金额 / 显示条数）和滚动位置都存在 `sessionStorage`，按 F5 会回到原来看的地方。重新取数时旧结果保持挂载（只浮一个 `Refreshing the forecast…` 提示），所以点 `Inspect` 不会把页面弹回顶部。

**产品图片**：`product.ImageLoadPath` 存的是 `/images/<guid>_blob`，文件本身在门店的 POS 机上，数据库里没有，所以默认显示品类色块 + 商品名首字母。要显示真图，在 `frontend/.env.local` 里加：

```
VITE_IMAGE_BASE=http://<POS 主机的图片服务地址>
```

前端会拼成 `${VITE_IMAGE_BASE}${ImageLoadPath}` 去取，取不到（404 / 跨域 / 断网）自动退回色块，不会出现破图。`/api/forecast` 的每行都带 `image` 字段，可以先用它确认覆盖率——圣诞 top 500 里 95% 有图片路径。

Board 的 Top products 表格用的也是同一个 `VITE_IMAGE_BASE`（`src/api.ts` 的 `imageUrl()`），区别是它在商品名前放 24×24 缩略图：没有图片路径、没配 `VITE_IMAGE_BASE`、或加载失败时只是不显示缩略图，不会退回首字母色块。`/api/top-products` 每行带 `image_path`；2025 圣诞窗口内 1,443 个 $100+ SKU 里 1,388 个有图片路径（96%）。

冒烟测试（含负例）：

```bash
bash backend/scripts/smoke.sh            # 默认 http://localhost:3000
bash backend/scripts/smoke.sh http://localhost:3001
```

### 基线算法与灰度切换（`baseline`）

`/api/forecast` 的备货基数有两种算法，用 `baseline` 参数或环境变量切换：

| 值 | 含义 |
| --- | --- |
| `recent`（默认） | 下单截点（目标窗口首日；目标窗口超出快照时取 `HISTORY_END` 的次日）前 56 天，剔除 `c_event` 的节日当天后，按星期几的运行率外推到目标窗口 |
| `p75` | 历史年窗口分位：短保 P50、耐储 P75、礼盒 P90；不足 3 年历史时直接用最近一年 |

两种算法共用同一套候选筛选（`c_sku_lift` 显著性、去年有销量、价格与金额门槛），只换基数来源。

**服务端默认值（灰度与回滚）**

- `FORECAST_BASELINE_HOLIDAYS`：逗号分隔的节日名（必须与白名单完全一致，如 `Christmas & New Year`），命中的节日强制走 `recent`，优先级最高（配合全局回滚时做按节日灰度）
- `FORECAST_BASELINE_DEFAULT`：默认 `recent`；设为 `p75` 时全局回退 `p75`
- 请求里显式传 `baseline=` 时以请求为准，可随时单次回滚
- `FORECAST_SHADOW_P75=1`：`baseline=recent` 时额外算一遍 `p75`，只在服务端日志输出 `{"shadow":"p75-vs-recent",...}` 对比 totals，不改变响应

**回退**：recent 窗口任一条不满足时整单回退 `p75/p50`，并在 `meta.baseline.fallback` 标明原因：`recent_before_snapshot`（窗口早于快照起点）、`recent_calendar_gap`（`c_daily_store` 缺日）、`recent_weekday_gap`（剔除节假日后某个星期几观测为 0）。`meta.baseline` 只在 `baseline=recent` 时出现。

前端 Restock 页的 Baseline 下拉：`Server default`（不传参，跟随服务端默认）、`Recent 56 days`、`History quantile`。

### 补货量拆分（P1-2）

`/api/forecast` 每行新增 `normal_baseline_qty`、`baseline_qty`、`holiday_increment_qty`、`below_normal_baseline`：

- `normal_baseline_qty`：用与 recent 基线相同的 56 天按星期运行率外推到目标窗口（并应用 `growth`）后向上取整；`meta.normal_baseline` 标明是否可用。recent 不可用时为 `null`。
- `baseline_qty = min(order_qty, normal_baseline_qty)`，`holiday_increment_qty = order_qty − baseline_qty`，`below_normal_baseline = normal_baseline_qty > order_qty`（此时 baseline 取总需求、增量记 0）。
- recent 口径下 `order_qty` 本身就是运行率外推，因此 `baseline_qty = order_qty`、`holiday_increment_qty = 0`；p75 口径才有非零节日增量。`meta.totals` 新增 `regular_qty` 与 `holiday_increment_qty`。
- 前端 `restock.ts` 的 `line()` 新增 `regular_cover_qty`（常规补货覆盖量，默认 0），`net_order_qty = max(0, order_qty − available_stock − regular_cover_qty)`；`Suggested` 列改为 `Net replenish`，`RestockCards` / `RestockReview` 分列展示常规需求、节日增量、常规覆盖与净补货量，CSV 追加 `regular_demand / holiday_increment / normal_baseline_units / below_normal_baseline / regular_replenishment_cover / net_replenish_units`。recent 56 天口径不显示 `Regular demand` / `Holiday increment` 两列与拆分说明（该口径下按定义恒为 Total / 0），p75 口径正常显示。
- 草稿作用域改为 `restock.v3:${holiday}:${targetYr}:${cutoff}`（不含 `basis`），按 `product_code` 索引，库存、常规覆盖、手工数量与确认/跳过状态在 recent ↔ p75 间共享；`line()` 的草稿指纹只看价格事实。首次加载若 v3 不存在，会从当前方法的旧 v2 草稿一次性迁移（剥离旧 source 指纹）。

### 单品阶段证据（`c_sku_phase`）

`c_sku_phase` 按 `holiday × yr × product_code` 汇总节前 / 节中 / 节后的件数与金额，并给出平日基线日均、件数/金额增量与倍率。节中只统计冲突归属规则 A 判给本节日核心日（见「冲突日归属」），AFL Grand Final 2023/2026 因核心日归 Zhongqiu 而无行。

- 重建：`cd backend && npm run phase:build`（`backend/scripts/build-sku-phase.mjs`，约 3–4 分钟；按节日-年逐个做连续日期范围扫描，避免把 2,268 行日历直接 JOIN 533 万行日表）
- 表结构：`backend/scripts/sku-phase.sql`
- `evidence_status`：`ok`（件数、金额倍率均 ≥1.2）、`zero_baseline`（平日零销量，倍率不可用）、`pre_stock`（节前高于基线 10% 且节中倍率 <1.2）、`price_up`（金额增但件数未增且均价上涨 >10%）、`manual_price`（291874 占位，默认从排行与候选中剔除）、`new_product`、`zero_sales`、`no_data`、`manual_review`
- `/api/top-products`：响应行新增 `qty_before/during/after`、`sales_before/during/after`、`base_qty_per_day/base_sales_per_day`、`qty_uplift/qty_ratio`、`evidence_status`；支持 `evidence_status=pre_stock` 等筛选（按 `qty_before` 降序），默认排除 `manual_price`
- `/api/forecast`：候选筛选改为同时要求件数与金额倍率 ≥1.2，且每个历史年都有节中销量与可比倍率；`rows[]` 附带最近历史年的阶段证据字段，`rows[]`/CSV 新增 `evidence_status` 与阶段列

### 离线逐 SKU 回测（2026）

```bash
npm --prefix backend run restock:test
npm --prefix backend run restock:backtest
# 同时刷新 Backtest 2026 页面中的新旧对照表（仅保存逐节日汇总）：
npm --prefix backend run restock:backtest -- --comparison-out data/backtest-2026-comparison.json
```

需要已连通的只读分析库和 `backend/.env.local`。脚本从 2023–2025 取三个完整窗口，对比 2026 的九个完整窗口；默认增长 0、最低进货金额 100（澳元）。固定下单截点为窗口首日，近期基线只用此前 56 天、剔除节日当天并按星期对齐。它不修改推荐接口、存档或数据库。

结果默认落在 `out/restock-backtest-2026-<UTC 时间>/`：`summary.json` 是存档对账、生产函数逐行一致性和模型汇总；`breakdown.jsonl` 是分层误差；`sku-detail.jsonl` 是逐 SKU 阶段明细。使用 `--comparison-out` 时，仅在对账通过后另写 `backend/data/backtest-2026-comparison.json`。新表用旧表相同的正销量 SKU，以未逐件取整的旧 P75 和近期基线进行全精度对照；旧表数据不改。旧存档变更后如果指纹不匹配，接口仍返回旧表，但不展示过期的对照结果。页面另列连续 28 天的避让试验：只避春节、中秋、圣诞—元旦，或避开 `c_event` 全部事件的完整前后窗口。两组最多整体前移 56 天；无可用区间则尝试上年同节日窗口前 28 天，上年也冲突或缺数据则不计分。配对均值只用两组都能算的节日，不修改评分窗口或生产策略。存档是统一分位、不按件取整的正销量样本，且包含少数手工价占位行，不能当作生产算法；生产候选集先固定，再比较现行、最近一年、P50、近期基线。全量观察并集用于覆盖诊断，不是当时的在售清单。各窗口合计未去重，实际为 POS 净销量，商品分类和进价来自快照而非下单日版本。对账失败时进程退出码非零。`summary.json` 的 `recentParityPassed` 是生产 `forecast(baseline:'recent')` 与脚本 `models.recent` 的逐 SKU 对账结果（要求 0 mismatch）；生产 parity 的调用固定传 `baseline:'p75'`，不受环境变量灰度影响。第二折（2025，两年历史）的 `passed` 为 `false` 是既有差异：生产对不足 3 年样本走 `last_year`，脚本 `production` 模型始终用分位。

## 数据校验

1. Workbench 里跑 `queries/01-extract.sql` 的 Q1，Result Grid 右上角导出 → `data/daily_store.csv`（约 1,391 行）
2. 跑 Q2，同样导出 → `data/daily_category.csv`（约 11,000 行）
3. `python load_check.py`

导出对话框里注意三点：格式 CSV、分隔符逗号、编码 UTF-8。

校验通过的标准：

- 行数：1,391 / 约 11,000
- 日期范围：2023-01-01 → 2026-10-22（导出 SQL 带了这个下界；库里其实从 2022-12-01 起，共 1,422 行。要全量就去掉 `01-extract.sql` 里的日期下界，标准随之变成 1,422 / 31+365+366+365+295）
- 每年天数：365 / 366 / 365 / 295
- 日级合计 = 品类级合计（差异 0）
- 无「未分类」品类
- 大类占比：生鲜 39.6%、亚洲 32.1%、零食饮料酒水 23.4%

## 数据快照

API 服务的库为 `prod_20261023`，覆盖 **2022-12-01 → 2026-10-22**（`c_daily_store` 1,422 行，`c_daily_sku` 533.8 万行，两者起点一致）。

圣诞窗口是 11-26 → 01-22（lead 28 + 节期 9 + trail 21 = 58 天），2022 年那次从 11-26 起算、比数据起点早 5 天，窗口不完整，所以 `c_calendar` / `c_sku_lift` 里圣诞只有 2023–2025 三年。这不是缺数据，是完整性检查主动排除的。

### 冲突日归属

只对核心节期（`c_event.d_start..d_end`）重叠的日期做唯一归属，前后 lead/trail 窗口可以正常交叠。规则：`tier` 小者优先；同级按核心期销售额降序；再按节日名称升序。归属信息在 `backend/lib/conflictRules.ts` 中计算（`backend/lib/conflicts.ts` 读取 `c_event` 并缓存 10 分钟），不修改库表。

当前数据里受影响的核心日：

- `2026-09-25`（及 2023-09-29）：`Zhongqiu`（tier 1）优先于 `AFL Grand Final`（tier 2）；AFL 这两年的节中样本为空，`/api/comparison`、`/api/top-products` 返回空，`/api/trend`、`/api/yoy` 剔除该日，`/api/forecast` 的历史年份会跳过该年并在 `meta.conflict_excluded_years` 标明。
- `2024-06-10`：`Duanwu` 与 `Kings Birthday` 同为 tier 3、同日销售额相同，按名称升序归 `Duanwu`；`Kings Birthday` 不在接口白名单内，无接口影响。

## 特别鸣谢

DeepSeek V4.1 Flash
