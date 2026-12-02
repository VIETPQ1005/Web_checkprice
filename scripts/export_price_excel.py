#!/usr/bin/env python3
"""
Clean Zero-Dependency XLSX Generator for `so_sanh_gia.xlsx`.
Reads `Web_checkprice/public/data/price_compare_ocgn.json` and `price_compare_loa.json`,
and exports `update data/so_sanh_gia.xlsx` + `Web_checkprice/public/data/so_sanh_gia.xlsx`.
"""

import json
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

BASE_DIR = Path(__file__).resolve().parent.parent          # .../Website/Web_checkprice
WORKSPACE_ROOT = BASE_DIR.parent                           # .../Website
UPDATE_DATA_DIR = WORKSPACE_ROOT / "update data"
PUBLIC_DATA_DIR = BASE_DIR / "public" / "data"


def col_idx_to_letters(idx: int) -> str:
    res = []
    n = idx + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        res.append(chr(65 + rem))
    return "".join(reversed(res))


_COL_CACHE = [col_idx_to_letters(i) for i in range(64)]


def _clean_xml_text(s: str) -> str:
    return "".join(ch for ch in s if ch == "\t" or ch == "\n" or ch == "\r" or ord(ch) >= 0x20)


def write_multi_sheet_xlsx(out_path: Path, sheets: list[tuple[str, list[str], list[list]]]):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    shared_map: dict[str, int] = {}
    shared_list: list[str] = []

    def get_si(s: str) -> int:
        idx = shared_map.get(s)
        if idx is None:
            idx = len(shared_list)
            shared_map[s] = idx
            shared_list.append(s)
        return idx

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for s_idx, (_, headers, rows) in enumerate(sheets, start=1):
            lines = [
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
                "<sheetData>",
            ]
            all_rows = [headers] + rows if headers else rows
            for r_num, row in enumerate(all_rows, start=1):
                if not row:
                    continue
                c_parts = []
                for c_idx, val in enumerate(row):
                    if val is None or val == "":
                        continue
                    col_let = _COL_CACHE[c_idx] if c_idx < len(_COL_CACHE) else col_idx_to_letters(c_idx)
                    ref = f"{col_let}{r_num}"
                    if isinstance(val, bool):
                        si = get_si("TRUE" if val else "FALSE")
                        c_parts.append(f'<c r="{ref}" t="s"><v>{si}</v></c>')
                    elif isinstance(val, (int, float)):
                        c_parts.append(f'<c r="{ref}"><v>{val}</v></c>')
                    else:
                        si = get_si(_clean_xml_text(str(val)))
                        c_parts.append(f'<c r="{ref}" t="s"><v>{si}</v></c>')
                lines.append(f'<row r="{r_num}">{"".join(c_parts)}</row>')
            lines.append("</sheetData></worksheet>")
            zf.writestr(f"xl/worksheets/sheet{s_idx}.xml", "\n".join(lines).encode("utf-8"))

        ss_lines = [
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
            f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(shared_list)}" uniqueCount="{len(shared_list)}">',
        ]
        for s in shared_list:
            ss_lines.append(f'<si><t xml:space="preserve">{escape(s)}</t></si>')
        ss_lines.append("</sst>")
        zf.writestr("xl/sharedStrings.xml", "\n".join(ss_lines).encode("utf-8"))

        wb_sheets, wb_rels, ct_overrides = [], [], []
        for s_idx, (sname, _, _) in enumerate(sheets, start=1):
            safe_name = escape(sname[:31])
            wb_sheets.append(f'<sheet name="{safe_name}" sheetId="{s_idx}" r:id="rId{s_idx}"/>')
            wb_rels.append(
                f'<Relationship Id="rId{s_idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{s_idx}.xml"/>'
            )
            ct_overrides.append(
                f'<Override PartName="/xl/worksheets/sheet{s_idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            )

        ss_rid = len(sheets) + 1
        wb_rels.append(
            f'<Relationship Id="rId{ss_rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
        )
        zf.writestr(
            "xl/workbook.xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                f'<sheets>{"".join(wb_sheets)}</sheets>'
                "</workbook>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                f'{"".join(wb_rels)}'
                "</Relationships>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "_rels/.rels",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                "</Relationships>"
            ).encode("utf-8"),
        )
        zf.writestr(
            "[Content_Types].xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                '<Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
                f'{"".join(ct_overrides)}'
                "</Types>"
            ).encode("utf-8"),
        )


def _build_sheets_for_category(payload: dict, cat_suffix: str, cap_label: str) -> list[tuple[str, list[str], list[list]]]:
    meta = payload.get("meta") or {}
    cur_at = meta.get("scrapedAt", "")
    prev_at = meta.get("previousScrapedAt", "")
    window_label = meta.get("updateWindowLabel", "")
    changes = payload.get("priceChanges") or []
    matrix = payload.get("matrixRows") or []
    unmatched = payload.get("unmatchedRows") or []

    s1_headers = [
        "Thời điểm cập nhật trước", "Thời điểm cập nhật mới", "Khung thời gian giữa 2 lần cập nhật",
        "Trinh sát báo cáo", "Mã đối thủ", "Loại biến động", "SKU Phong Vũ", "Tên sản phẩm",
        "Brand", cap_label, "Giá kỳ trước (VND)", "Giá kỳ này (VND)",
        "Chênh lệch Giá Đối thủ (VND)", "Chênh lệch (%)", "Giá Phong Vũ hiện tại (VND)",
        "Link Phong Vũ", "PV vs Đối thủ (VND)", "Link sản phẩm",
    ]
    s1_rows = []
    if changes:
        for ch in changes:
            sku_c = str(ch.get("pvSku") or "").strip()
            pv_u = ch.get("pvUrl") or (f"https://phongvu.vn/--s{sku_c}" if sku_c else "")
            s1_rows.append([
                ch.get("prevScrapedAt", prev_at), ch.get("currScrapedAt", cur_at),
                ch.get("windowLabel", window_label), ch.get("agentName", f"Trinh Sát {ch.get('compShort', '')}"),
                ch.get("compShort", ""), ch.get("changeTypeLabel", ch.get("changeType", "Thay đổi giá")),
                sku_c, ch.get("productName", ""), ch.get("brand", ""), ch.get("capacity", ""),
                ch.get("oldCompPrice", 0), ch.get("newCompPrice", 0), ch.get("deltaVnd", 0),
                ch.get("deltaPct", 0.0), ch.get("pvPrice", 0), pv_u, ch.get("pvVsCompVnd", 0), ch.get("url", ""),
            ])
    else:
        for r in matrix[:15]:
            sku_c = str(r.get("pvSku") or "").strip()
            pv_u = r.get("pvUrl") or (f"https://phongvu.vn/--s{sku_c}" if sku_c else "")
            for cid, cinfo in (r.get("competitors") or {}).items():
                s1_rows.append([
                    prev_at, cur_at, window_label, f"Trinh Sát {cid.upper()} → Wall•E Nén Giá",
                    cid.upper(), "Khởi tạo / Xác nhận giá", sku_c, r.get("pvName", ""),
                    r.get("pvBrand", ""), r.get("capacity", ""), cinfo.get("oldPrice") or cinfo.get("price", 0),
                    cinfo.get("price", 0), (cinfo.get("price", 0) - (cinfo.get("oldPrice") or cinfo.get("price", 0))),
                    -float(cinfo.get("discountPct") or 0), r.get("pvPrice", 0), pv_u,
                    cinfo.get("diffVnd", 0), cinfo.get("url", ""),
                ])

    s2_headers = [
        "PV SKU", "Tên sản phẩm Phong Vũ", "Brand", "Loại", cap_label, "Trạng thái PV",
        "Giá PV Hiện tại (VND)", "Giá PV Niêm yết (VND)", "Giá PV KM (VND)", "Link Phong Vũ",
        "Tồn kho PV", "Bán 7D PV", "Bán 30D PV",
        "Giá TGDĐ (VND)", "Giá gốc TGDĐ (VND)", "Tên SP TGDĐ", "Link TGDĐ",
        "Giá CellphoneS (VND)", "Giá gốc CellphoneS (VND)", "Tên SP CellphoneS", "Link CellphoneS",
        "Giá FPT Shop (VND)", "Giá gốc FPT Shop (VND)", "Tên SP FPT Shop", "Link FPT Shop",
        "Giá Hacom (VND)", "Giá gốc Hacom (VND)", "Tên SP Hacom", "Link Hacom",
        "Đối thủ Rẻ nhất", "Giá Đối thủ Rẻ nhất (VND)", "Chênh lệch PV vs Rẻ nhất (VND)",
        "Chênh lệch PV vs Rẻ nhất (%)", "Vị thế Giá PV",
    ]
    s2_rows = []
    for r in matrix:
        comps = r.get("competitors") or {}
        tg, cp, fp, hc = comps.get("tgdd") or {}, comps.get("cps") or {}, comps.get("fpt") or {}, comps.get("hacom") or {}
        sku_c = str(r.get("pvSku") or "").strip()
        pv_u = r.get("pvUrl") or (f"https://phongvu.vn/--s{sku_c}" if sku_c else "")
        s2_rows.append([
            sku_c, r.get("pvName", ""), r.get("pvBrand", ""), r.get("driveType", ""), r.get("capacity", ""),
            r.get("pvStatus", "Normal"), r.get("pvPrice", 0), r.get("pvNormalPrice", 0), r.get("pvPromoPrice", 0),
            pv_u, r.get("pvInvQty", 0), r.get("pvS7d", 0), r.get("pvS30d", 0),
            tg.get("price", ""), tg.get("oldPrice", ""), tg.get("name", ""), tg.get("url", ""),
            cp.get("price", ""), cp.get("oldPrice", ""), cp.get("name", ""), cp.get("url", ""),
            fp.get("price", ""), fp.get("oldPrice", ""), fp.get("name", ""), fp.get("url", ""),
            hc.get("price", ""), hc.get("oldPrice", ""), hc.get("name", ""), hc.get("url", ""),
            str(r.get("bestCompId") or "").upper(), r.get("bestCompPrice", 0),
            r.get("diffVsBestVnd", 0), r.get("diffVsBestPct", 0.0), r.get("position", ""),
        ])

    s3_headers = [
        "Mã Đối thủ", "Tên sản phẩm Đối thủ", "Brand", "Loại", cap_label,
        "Giá bán (VND)", "Giá gốc (VND)", "Giảm giá (%)", "Tình trạng", "Ghi chú tồn/bán", "Link sản phẩm",
    ]
    s3_rows = []
    for u in unmatched:
        s3_rows.append([
            u.get("compShort", ""), u.get("name", ""), u.get("brand", ""), u.get("driveType", ""),
            u.get("capacity", ""), u.get("price", 0), u.get("oldPrice", 0), u.get("discountPct", 0),
            "Còn hàng" if u.get("inStock", True) else "Hàng sắp về", u.get("sold", ""), u.get("url", ""),
        ])

    if cat_suffix == "OCGN":
        return [
            ("Thong_Bao_Thay_Doi_Gia", s1_headers, s1_rows),
            ("Ma_Tran_Nen_Gia_PV", s2_headers, s2_rows),
            ("SP_Doi_Thu_Chua_Khop_PV", s3_headers, s3_rows),
        ]
    return [
        (f"Thong_Bao_Gia_{cat_suffix}", s1_headers, s1_rows),
        (f"Ma_Tran_Nen_Gia_{cat_suffix}", s2_headers, s2_rows),
        (f"SP_Chua_Khop_{cat_suffix}", s3_headers, s3_rows),
    ]


def build_price_compare_excel(payload: dict = None) -> Path:
    ocgn_path = PUBLIC_DATA_DIR / "price_compare_ocgn.json"
    loa_path = PUBLIC_DATA_DIR / "price_compare_loa.json"

    ocgn_payload = payload if (payload and (payload.get("meta") or {}).get("categoryKey") != "loa") else (
        json.loads(ocgn_path.read_text(encoding="utf-8")) if ocgn_path.exists() else {}
    )
    loa_payload = payload if (payload and (payload.get("meta") or {}).get("categoryKey") == "loa") else (
        json.loads(loa_path.read_text(encoding="utf-8")) if loa_path.exists() else {}
    )

    sheets = []
    if ocgn_payload:
        sheets.extend(_build_sheets_for_category(ocgn_payload, "OCGN", "Dung lượng"))
    if loa_payload:
        sheets.extend(_build_sheets_for_category(loa_payload, "LOA", "Công suất (W)"))

    out_path = UPDATE_DATA_DIR / "so_sanh_gia.xlsx"
    write_multi_sheet_xlsx(out_path, sheets)
    pub_copy = PUBLIC_DATA_DIR / "so_sanh_gia.xlsx"
    write_multi_sheet_xlsx(pub_copy, sheets)
    print(f"Saved `{out_path}` & `{pub_copy}` ({out_path.stat().st_size / 1024:.1f} KB, {len(sheets)} sheets)")
    return out_path


if __name__ == "__main__":
    build_price_compare_excel()
