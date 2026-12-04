-- 人工填写的箱规。
--
-- 为什么需要一张表：supplier_quotation.unit 对 2.5% 的 SKU 不可用（为空或明显错误），
-- 而报价历史、purchase_item.QtyDescription、Price/CalculatedBuyingPrice 三者互相
-- 只对得上 16–44%，不能自动推断。所以让人填，并集中存一处，避免每个浏览器一份。
--
-- 优先级：forecast 请求的 pack 参数 > 本表 > supplier_quotation.unit
--
-- 运行方式（只需一次）：
--   mysql -h 127.0.0.1 -P 3307 -u da -p prod_20261023 < backend/scripts/pack-override.sql

CREATE TABLE IF NOT EXISTS c_pack_override (
    product_code VARCHAR(20)  NOT NULL,
    pack_unit    SMALLINT     NOT NULL,
    note         VARCHAR(200) NULL,
    updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (product_code),
    KEY idx_updated (updated_at),
    CONSTRAINT chk_pack_unit CHECK (pack_unit BETWEEN 2 AND 240)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
