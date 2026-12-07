-- 每个 SKU 在整个快照期内的销量、销售额与单件成本，用于算毛利。
--
-- 为什么要预计算：c_daily_sku 有 534 万行，按 SKU 聚合一次要 2 分钟，
-- 放进 /api/summary 会让首屏卡死。本库其它 c_* 表都是派生表，这张同理。
-- 数据是静态快照（2026-10-23 dump），跑一次即可；底层数据更新后重跑本脚本。
--
-- 成本口径：POS 不记成本（invoice_item.UnitCost 只有 0.4% 的行有值，
-- invoice_head.TotalCost 全 NULL），所以用「最近一次采购的
-- purchase_item.CalculatedBuyingPrice」当单件成本。
-- 采购价与销售额都含 GST，所以毛利率 % 是准的。
--
-- 覆盖不到的部分（约 12% 销售额）主要是 MANKEUMI 自营肉类与 반찬，
-- 自产没有采购记录；另有 291874「SPECIAL PRICE $1」是手工占位商品。
-- 所以毛利率只能按「有成本的那部分销售额」计算，不要外推到全店。
--
-- 注意：
--   1. `da` 在本库没有 DROP 权限，所以用 CREATE IF NOT EXISTS + DELETE 重建。
--   2. 必须分两步：单条 INSERT ... LEFT JOIN (子查询) GROUP BY 会跑十几分钟不返回。
--
-- 运行方式（只需一次，约 2.5 分钟）：
--   mysql -h 127.0.0.1 -P 3307 -u da -p prod_20261023 < backend/scripts/sku-margin.sql

CREATE TABLE IF NOT EXISTS c_sku_margin (
    product_code VARCHAR(20) NOT NULL,
    qty          DOUBLE      NOT NULL,
    sales        DOUBLE      NOT NULL,
    unit_cost    DOUBLE      NULL,
    PRIMARY KEY (product_code),
    KEY idx_cost (unit_cost)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

DELETE FROM c_sku_margin;

-- 第 1 步：每个 SKU 在快照期内的销量与销售额（约 2 分钟）
INSERT INTO c_sku_margin (product_code, qty, sales)
SELECT product_code, SUM(qty), SUM(sales)
  FROM c_daily_sku
 GROUP BY product_code;

-- 第 2 步：贴上最近一次采购价（约 6 秒）
-- GROUP_CONCAT 已按 PurchaseDate 降序，取第一段即最新价
UPDATE c_sku_margin m
  JOIN (
        SELECT pi.ProductCode AS code,
               SUBSTRING_INDEX(
                   GROUP_CONCAT(pi.CalculatedBuyingPrice ORDER BY ph.PurchaseDate DESC, pi.ID DESC),
                   ',', 1
               ) + 0 AS unit_cost
          FROM purchase_item pi
          JOIN purchase_head ph ON ph.PurchaseNo = pi.PurchaseNo
         WHERE pi.CalculatedBuyingPrice > 0
         GROUP BY pi.ProductCode
       ) c ON c.code = m.product_code
   SET m.unit_cost = c.unit_cost;

-- 可信成本的口径（在 /api/summary 的查询里以同样条件表达，因为本库没有 DROP 权限、
-- 无法用 CREATE OR REPLACE VIEW 维护视图）：
--   采购价必须低于该 SKU 的实际平均售价（sales / qty）。
-- 采购价高于售价的只有 280 个 SKU（占成本已知销售额的 3.9%），
-- 抽查确认是「整箱价当单件价」入库（如 004218 芝麻叶 cost $45、售价 $5.64），
-- 留着会把 COGS 抬高、把毛利率从 29.4% 压到 25.0%。
-- 拿不到箱规就无法还原，所以这部分直接不入毛利统计。
