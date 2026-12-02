# PHONG VŨ // ACCY CHECKPRICE & SPEC EVALUATOR — Workspace Rules

## 1. Kiến trúc & Dữ liệu Dùng chung
- **Repository GitHub:** `https://github.com/VIETPQ1005/Web_checkprice.git` (nhánh `main`).
- **Dữ liệu gốc dùng chung:** Toàn bộ file Excel đầu vào (`Master Product.xlsx`, `Bao_cao_quan_ly_gia.xlsx`, `Inventory_SKU_Level.xlsx`...) và cache quét web (`.pv_backlinks_cache.json`, `.pkkn_specs_cache.json`) dùng chung tại **`D:\Project_AI\Website\data\`**.
- Dữ liệu Master/Velocity JSON của Phong Vũ được đọc từ `D:\Project_AI\Website\Web_report\public\data\`.

## 2. Chạy Local & Vận hành Agent
- **Chạy Local:** Chạy từ thư mục `D:\Project_AI\Website\Web_checkprice`:
  ```powershell
  python scripts/local_server.py 8081
  ```
  Truy cập **`http://localhost:8081`**.
- **Tất cả Agent đều thuộc dự án `Web_checkprice`:**
  - `python scripts/scrape_tgdd_ocgn.py` — Quét giá **OCGN** (TGDĐ, CellphoneS, FPT, Hacom)
  - `python scripts/scrape_loa.py` — Quét giá **LOA** (7 thương hiệu)
  - `python scripts/enrich_pv_backlinks.py` — Gắn backlink Phong Vũ + xuất `so_sanh_gia.xlsx`
  - `python scripts/build_pkkn_specs.py` — Deepsearch thông số kỹ thuật `NH11-01-04 Phụ kiện kết nối`
  - Skill `tgdd-price-hunter` (`UNIT-01 // TGDD-HUNTER`): `.agents/skills/tgdd-price-hunter/SKILL.md`

## 3. Quy chuẩn Giao diện
- Đồng bộ 2 chế độ **Dark Mode & Light Mode** (`body.theme-light`), đầy đủ Mobile/Tablet responsive và chống cache khi chỉnh sửa (`?v=...` trong `public/index.html`).
