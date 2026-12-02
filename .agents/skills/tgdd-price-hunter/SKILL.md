---
name: tgdd-price-hunter
description: Quản lý và điều khiển Robot Tương Lai UNIT-01 // TGDD-HUNTER (Phòng B-01: Price Hunter Bay) thuộc dự án Web_checkprice — chuyên đi tuần và quét giá Ổ cứng di động & Loa tại Thế Giới Di Động, CellphoneS, FPT, Hacom, đồng thời dùng chung dữ liệu gốc tại D:\Project_AI\Website\data.
---

# 🤖 UNIT-01 // TGDD-HUNTER — Hồ sơ & Quy trình Điều hành Robot (`Web_checkprice`)

## 1. Định danh Robot & Phạm vi Công việc
- **Dự án phụ trách:** `Web_checkprice` (`D:\Project_AI\Website\Web_checkprice`) — Repo GitHub: `https://github.com/VIETPQ1005/Web_checkprice.git`.
- **Dữ liệu gốc dùng chung:** `D:\Project_AI\Website\data\` (cache `.pv_backlinks_cache.json`, `.pkkn_specs_cache.json` và Excel nguồn) + dữ liệu Master/Sales từ `D:\Project_AI\Website\Web_report\public\data\`.
- **Cổng Local UI:** `http://localhost:8081` (`python scripts/local_server.py 8081`).

## 2. Nhiệm vụ & Quy tắc Nghiệp vụ của `UNIT-01 // TGDD-HUNTER`
1. **Mục tiêu Quét OCGN:** `https://www.thegioididong.com/o-cung-di-dong#o=1&pi=1` (phân trang qua `/Cate/GetproductCateV2`), CellphoneS, FPT Shop, Hacom (`scripts/scrape_tgdd_ocgn.py`).
2. **Mục tiêu Quét LOA:** 7 thương hiệu trên 7 link (`scripts/scrape_loa.py`).
3. **Wall•E & Nén Giá:** Gắn backlink `phongvu.vn` & xuất Excel `so_sanh_gia.xlsx` (`scripts/enrich_pv_backlinks.py` & `scripts/export_price_excel.py`).
4. **PK Kết Nối (`NH11-01-04`):** Deepsearch thông số kỹ thuật sản phẩm (`scripts/build_pkkn_specs.py`).
5. **Bộ lọc Chính xác Giá Hiển thị Web:**
   - Chỉ thu thập sản phẩm có `price > 0`, `isCanBuy == True`, `stock > 0`, và `onlineStatusId not in (2, 3)`.
6. **Thứ tự Ưu tiên Giá Phong Vũ khi so sánh:**
   - **Ưu tiên 1:** `New promotion price` (Col 18 -> Col 17 nếu `> 0`)
   - **Ưu tiên 2:** `New Normal selling price (VAT)` (nếu `Active date <= hôm nay`)
   - **Ưu tiên 3:** `Current Normal selling price (VAT)`
7. **Kỷ luật Anti-Block:**
   - Độ trễ ngẫu nhiên `0.20s – 0.55s` giữa các trang; Cooldown `30 – 60 phút`.

## 3. Lệnh thực thi thủ công cho `Web_checkprice`
Tại `D:\Project_AI\Website\Web_checkprice`:
- `python scripts/scrape_tgdd_ocgn.py`
- `python scripts/scrape_loa.py`
- `python scripts/enrich_pv_backlinks.py`
- `python scripts/build_pkkn_specs.py`
- `python scripts/export_price_excel.py`
