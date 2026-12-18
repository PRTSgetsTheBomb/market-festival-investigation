# Handoff — 2026-12-18

## 当前状态

- 分支：`main`，已推送到 `origin/main`（GitHub: `PRTSgetsTheBomb/market-festival-investigation`）。
- 工作区应保持干净；本地预览/截图在 `output/`（已 gitignore），数据库凭据在 `backend/.env.local`（未入库），`c_sku_phase` 数据在远端 MySQL。
- 最近完成：
  - `e367a08` 冲突核心日归属规则 A（低 tier 优先，同级按核心窗口销售额、再按节日名；AFL Grand Final 2023/2026 无自有核心日，forecast 跳过该历史年并在 `meta.conflict_excluded_years` 说明）。
  - `98f7067` P1-1 单品阶段证据层：`c_sku_phase`（504,118 行，11 节日 × 4 年）+ `/api/top-products` 阶段字段/pre-stock 筛选/默认剔除 `manual_price` + `/api/forecast` 件数与金额双指标候选门槛 + 看板 evidence/QTY Δ 列。
  - `5751a48` P1-2 补货量拆分：`ForecastRow` 新增 `normal_baseline_qty / baseline_qty / holiday_increment_qty / below_normal_baseline`；`meta.totals` 新增 `regular_qty / holiday_increment_qty`；补货表/卡片/审核/CSV 新增 Regular demand、Holiday increment、Regular cover、Net replenish；草稿作用域迁移到 `restock.v3:${holiday}:${targetYr}:${cutoff}`（不含 basis，跨 recent/p75 共享，首次加载从 v2 迁移）。
  - `2664349` Recent 56 天口径下隐藏 `Regular demand` / `Holiday increment` 两列、卡片字段、审核拆分说明与顶部拆分汇总（该口径下按定义恒为 Total / 0）；p75 正常显示。
  - UI 修复：表头 tooltip 被横向滚动容器裁剪（`5a69532`）、Top products 表底说明贴边（`0c58b3f`）、`QTY Δ` 列（`c416304`）、单位标注与 `DURING $ / EXPECTED $ / UPLIFT $` 两位小数（`d828a29`、`035ba93`）、全局金额统一两位小数（`aacf7df`）。
  - `b19cf5f` `.gitignore` 增加 `/output/`。
- 未完成：**P1-3 统计检验落地**（已做预览 `output/p1-3-preview/index.html`，未实装）：新增 `backend/scripts/significance.ts` / `c_holiday_significance`、1,000 次窗口平移置换 + 同年非节日 DiD + 95% 区间，forecast 对证据不足候选标 `manual_review` 且不自动给建议量；验收锚点 `Zhongqiu 2026 obs_ratio=1.56, p=0.143, null_n=6 → 不可靠`。

## 关键口径与决策

- `recent` 56 天基线只按平日同星期运行率外推，不含节日倍率：`baseline_qty = order_qty`、`holiday_increment_qty = 0`。UI 在该口径下隐藏拆分层；`p75` 口径才显示非零节日增量（例如 Zhongqiu 2027 p75：82,629 = Regular 65,164 + Holiday 17,465；Christmas 2027 p75：153,924 = 102,819 + 51,105）。
- `normal_baseline_qty` 用与 recent 接口相同的 56 天按星期公式（含 growth）计算并向上取整，对 p75 全部候选计算（包含 33 个仅 p75 出现的 SKU）；`baseline_qty = min(order_qty, normal_baseline_qty)`，低于运行率时增量记 0 并标 `below_normal_baseline`。
- `Available` 与 `Regular cover` 均为前端手工草稿字段（`sessionStorage`，不落库、不自动同步）；`net = max(0, order_qty - available - regular_cover)`。旧 `Suggested` 语义已替换为 `Net replenish`。
- `c_sku_phase` 重建：`cd backend && npm run phase:build`（约 3–4 分钟，按节日-年逐个连续日期范围扫描；不要改回日历表 JOIN 5.3M 行日表，极慢）。`evidence_status`：`ok / zero_baseline / pre_stock / price_up / manual_price / new_product / zero_sales / manual_review`。
- 金额显示统一两位小数：`frontend/src/format.ts` 的 `money()`、`restock.ts` 的 `currency()`、Top products 与图表 tooltip 均为两位小数；`qty` 仍整数。

## 本地运行 / 验证

- 数据库通过 SSH 隧道 `127.0.0.1:3307` → 远端 MySQL `prod_20261023`；`tunnel.cmd` 用 Git Bash 的 OpenSSH 10 可能因 key ACL 报 `Load key Permission denied`，改用 Windows OpenSSH 可正常启动：
  `"/c/Windows/System32/OpenSSH/ssh.exe" -N -L 127.0.0.1:3307:127.0.0.1:3306 -i "C:/Users/26702/.ssh/public_key" bitnami@13.211.140.62`
- 后端：`cd backend && npm run dev`（3000）；前端：`cd frontend && npm run dev`（5173，Vite 将 `/api` 代理到 3000）。
- 验证：`cd backend && npx tsc --noEmit`；`cd frontend && npx tsc --noEmit`；`npm run restock:test`；`bash backend/scripts/smoke.sh`。
- 补货草稿在浏览器 `sessionStorage`（`restock.v3:*`、`restock.params`）；预览页/截图在 `output/`，不入库。

## 下一步

1. 实装 P1-3（预览已确认方向：`output/p1-3-preview/index.html`；注意 `AFL Grand Final 2026` 按规则 A 已无自有核心日，不再复制 Zhongqiu 数字）。
2. 如需继续旧评审清单，见 `TASKS.md`（其中部分已完成项尚未回写状态）。
