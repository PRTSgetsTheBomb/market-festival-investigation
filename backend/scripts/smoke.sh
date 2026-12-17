#!/usr/bin/env bash
# Usage: bash scripts/smoke.sh [base-url]
set -u
BASE="${1:-http://localhost:3000}"

check() {
    local url="$1"
    local method="${2:-GET}"
    local code
    code=$(curl -s -X "$method" -o /tmp/smoke_body.json -w "%{http_code}" "$url")
    local size
    size=$(wc -c < /tmp/smoke_body.json | tr -d ' ')
    printf "%-88s %s  %s bytes\n" "$method $url" "$code" "$size"
    if [ "$code" != "200" ]; then head -c 300 /tmp/smoke_body.json; echo; fi
}

check "$BASE/api/yoy?holiday=Easter"
check "$BASE/api/yoy?holiday=Easter&biz_group=Fresh%20%26%20Frozen"
check "$BASE/api/trend?holiday=Easter"
check "$BASE/api/trend?holiday=Easter&biz_group=Fresh%20%26%20Frozen"
check "$BASE/api/comparison?holiday=Zhongqiu"
check "$BASE/api/comparison?holiday=Zhongqiu&yr=2024"
check "$BASE/api/top-products?holiday=Zhongqiu&yr=2024&limit=5"
check "$BASE/api/top-products?holiday=Zhongqiu&yr=2026&limit=5&evidence_status=pre_stock"
check "$BASE/api/top-products?holiday=Easter&yr=2024&limit=5"
check "$BASE/api/summary?holiday=Christmas%20%26%20New%20Year&yr=2025"
check "$BASE/api/forecast?holiday=Christmas%20%26%20New%20Year&target_yr=2027&limit=5"
check "$BASE/api/forecast?holiday=Christmas%20%26%20New%20Year&target_yr=2027&limit=5&baseline=recent"

echo
echo "negative tests (expect 400):"
check "$BASE/api/forecast?holiday=Easter&target_yr=2027&baseline=foo"
check "$BASE/api/yoy?holiday=Chuseok"
check "$BASE/api/comparison?holiday=Easter&yr=2019"
check "$BASE/api/top-products?holiday=Easter&limit=999"
check "$BASE/api/top-products?holiday=Easter&evidence_status=bogus"
check "$BASE/api/summary?holiday=Easter"
check "$BASE/api/forecast?holiday=Easter&target_yr=2030"