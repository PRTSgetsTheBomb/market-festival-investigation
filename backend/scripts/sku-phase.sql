-- c_sku_phase: per-SKU phase (before / during / after) evidence for the 11 API holidays.
-- Schema only. Data is rebuilt by backend/scripts/build-sku-phase.mjs, which applies
-- rule A conflict attribution (only core dates owned by the holiday count as "during")
-- and fills evidence_status / qty_ratio / sales_ratio for each holiday-year.
USE prod_20261023;

CREATE TABLE IF NOT EXISTS c_sku_phase (
  holiday VARCHAR(40) NOT NULL,
  yr SMALLINT NOT NULL,
  product_code VARCHAR(20) NOT NULL,
  qty_before DOUBLE NOT NULL DEFAULT 0,
  sales_before DOUBLE NOT NULL DEFAULT 0,
  qty_during DOUBLE NOT NULL DEFAULT 0,
  sales_during DOUBLE NOT NULL DEFAULT 0,
  qty_after DOUBLE NOT NULL DEFAULT 0,
  sales_after DOUBLE NOT NULL DEFAULT 0,
  days_before SMALLINT NOT NULL,
  days_during SMALLINT NOT NULL,
  days_after SMALLINT NOT NULL,
  base_days SMALLINT NOT NULL,
  base_qty_per_day DOUBLE NOT NULL DEFAULT 0,
  base_sales_per_day DOUBLE NOT NULL DEFAULT 0,
  expected_qty DOUBLE NOT NULL DEFAULT 0,
  expected_sales DOUBLE NOT NULL DEFAULT 0,
  qty_uplift DOUBLE,
  qty_ratio DOUBLE,
  sales_uplift DOUBLE,
  sales_ratio DOUBLE,
  evidence_status VARCHAR(20) NOT NULL,
  flag VARCHAR(12) NOT NULL DEFAULT 'small',
  first_seen DATE NULL,
  PRIMARY KEY (holiday, yr, product_code),
  KEY idx_sku (product_code, holiday),
  KEY idx_status (holiday, yr, evidence_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
