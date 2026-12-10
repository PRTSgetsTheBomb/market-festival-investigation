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
| `GET /api/forecast` | `holiday`、`target_yr` 必填；`growth`、`min_amount`、`limit`、`sort`、`dir` 选填；`pack` 选填（临时预览用的人工箱规，`code:unit,code:unit`，最多 200 条） | 按节日预测备货量、成本与毛利。箱规优先级：`pack` > `c_pack_override` 表 > 供应商报价。窗口日期由 `backend/lib/holidays.ts` 的规则推（农历 / 固定日 / 第几个星期几 / 复活节 / 圣诞）；AFL Grand Final 由联盟每年公布、没有法定规则，按「9 月最后一个星期五」推（与 2023–2026 的实际日期一致），并在 `meta.window.estimated` 标记，其余节日不带该字段 | 
| `GET /api/pack-override` | 无 | 列出所有长期保存的人工箱规 |
| `PUT /api/pack-override` | `code`、`unit` 必填，`note` 选填 | 新增或覆盖某个 SKU 的每箱件数，写入 `c_pack_override` |
| `DELETE /api/pack-override` | `code` 必填 | 删除该 SKU 的人工箱规，回落到供应商报价 |

参数白名单，不在表内直接 400：

- `holiday`：Easter、Zhongqiu、Lunar New Year、Christmas & New Year、AFL Grand Final、Duanwu、Yuanxiao、Australia Day、Anzac Day、Melbourne Cup、Mothers Day
- `biz_group`：Asian Grocery、Baby、Bakery & Festive、Fresh & Frozen、Health & Supplements、Household、In-store Food & Wholesale、Manual Price、Personal Care、Snacks Drinks Liquor
- `pack`：`商品编码:每箱件数`，件数须为 2–240 的整数；为空表示该 SKU 按件下单
- `unit`：2–240 的整数（1 没有意义 —— 按件下单就是不填箱规）
- `code`：1–20 位字母、数字、`_`、`-`
- `yr`：2023 – 2026

### 人工箱规表 `c_pack_override`

供应商报价里约 2.5% 的 SKU 拿不到箱规，而报价历史、采购行 `QtyDescription`、`Price ÷ CalculatedBuyingPrice` 三者互相矛盾（一致率仅 16–44%），不能自动推断，只能人工确认一次后长期复用。

- 建表语句：[backend/scripts/pack-override.sql](backend/scripts/pack-override.sql)，在 Workbench 里跑一遍即可（已在 `prod_20261023` 执行）
- 写入前端的 Restock plan 页：箱规列的输入框失焦即 `PUT`，清空即 `DELETE`，成功后自动重取预测
- 存在数据库而不是 localStorage，因此换浏览器、换机器、换节日都生效

### Restock plan 的两种视图

Restock plan 页默认是**卡片墙**（`Cards`）：一个 SKU 一张卡，按业务组分区。卡片只留四个下单要看的数（件数 / 箱数 / 进货金额 / 毛利），历史销量缩成一行小字，标记只在需要处理时才出现（`per unit`、`check price`、`manual pack`），每张卡都是 300px 起跳、1440 宽排 4 列。卡片可用右上角的 `Sort` 按 *biggest spend / most units / most profit / best margin / most cartons / name A–Z* 排序，旁边的 ↑↓ 切换升降序。排序在服务端做（`limit` 是按新口径取 Top-N 而不是只把已显示的 100 条重排），卡片和分区的顺序都直接用接口返回的顺序，所以一次排序只会更新一次画面。需要改箱规、看货架价或按任意列排序时切到 `Table`，表格的列冻结与固定表头都在——两个视图共用同一个排序口径，切来切去不会换顺序。

**刷新不会丢位置**：页签、Restock 的筛选条件（节日 / 目标年 / 增长 / 最小金额 / 显示条数）和滚动位置都存在 `sessionStorage`，按 F5 会回到原来看的地方。重新取数时旧结果保持挂载（只浮一个 `Refreshing the forecast…` 提示），所以改箱规、点 `Inspect` 都不会把页面弹回顶部。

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

## 数据校验

1. Workbench 里跑 `queries/01-extract.sql` 的 Q1，Result Grid 右上角导出 → `data/daily_store.csv`（约 1,391 行）
2. 跑 Q2，同样导出 → `data/daily_category.csv`（约 11,000 行）
3. `python load_check.py`

导出对话框里注意三点：格式 CSV、分隔符逗号、编码 UTF-8。

校验通过的标准：

- 行数：1,391 / 约 11,000
- 日期范围：2023-01-01 → 2026-10-22
- 每年天数：365 / 366 / 365 / 295
- 日级合计 = 品类级合计（差异 0）
- 无「未分类」品类
- 大类占比：生鲜 39.6%、亚洲 32.1%、零食饮料酒水 23.4%

## 数据快照

API 服务的库为 `prod_20261023`，覆盖 2023-12-01 → 2026-10-22。

## 特别鸣谢

DeepSeek V4.1 Flash
