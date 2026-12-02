/* ==========================================================================
   PHONG VŨ // ACCY CHECKPRICE & SPEC EVALUATOR — Standalone JS Engine
   Views:
     1. So Sánh Giá Đa Đối Thủ (OCGN & LOA: TGDD, CellphoneS, FPT, Hacom)
     2. Thông Số Kỹ Thuật & Đánh Giá Sản Phẩm Mới NCC (NH11-01-04 PK Kết Nối)
   ========================================================================== */

(() => {
  "use strict";

  const state = {
    activeView: "pricecompare",
    theme: localStorage.getItem("cyberpulse_theme") === "light" ? "light" : "dark",
    priceCompare: {
      cat: "ocgn",
      datasets: { ocgn: null, loa: null },
      loadedByCat: { ocgn: false, loa: false },
      loaded: false,
      loading: false,
      data: null,
      mode: "matrix",
      compFilter: "all",
      status: "all",
      brand: "",
      driveType: "",
      capacity: "",
      hasPvStock: false,
      search: "",
      sortCol: "diffVsBestVnd",
      sortDir: "desc",
      lastExport: { headers: [], rows: [], filename: "so_sanh_gia_ocgn.csv" },
    },
    pkknSpecs: {
      loaded: false,
      loading: false,
      data: null,
      stockMode: "in_stock",
      group: "",
      brand: "",
      inputPort: "",
      resolution: "",
      search: "",
      sortCol: "invQty",
      sortDir: "desc",
      matchedSkus: new Set(),
      lastExport: { headers: [], rows: [], filename: "thong_so_phu_kien_ket_noi.csv" },
    },
  };

  // --- FORMATTERS & HELPERS ---
  const fmtInt = (n) => Math.round(n || 0).toLocaleString("vi-VN");
  const fmtVndFull = (n) => `${Math.round(n || 0).toLocaleString("vi-VN")} ₫`;

  function fmtCompactVnd(val) {
    const abs = Math.abs(val || 0);
    const sign = val < 0 ? "-" : "";
    if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)} Tỷ`;
    if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)} Tr`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(0)} K`;
    return `${sign}${Math.round(abs)}`;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatIsoVn(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleString("vi-VN", {
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  }

  function parseNumericVal(v) {
    if (typeof v === "number") return isFinite(v) ? v : 0;
    if (v === null || v === undefined) return 0;
    const s = String(v).trim().replace(/,/g, "");
    if (!s) return 0;
    const n = Number(s);
    return isFinite(n) ? n : 0;
  }

  function statusBadgeClass(st) {
    const s = String(st || "").toLowerCase();
    if (s.includes("discontinued") || s.includes("ngừng")) return "disc";
    if (s.includes("shortage") || s.includes("eol")) return "status-shortage";
    if (s.includes("normal")) return "normal";
    return "other";
  }

  function downloadCsv(arg1, arg2, arg3) {
    // Support both (headers, rows, filename) and (filename, headers, rows)
    let headers, rows, filename;
    if (typeof arg1 === "string" && Array.isArray(arg2)) {
      filename = arg1; headers = arg2; rows = arg3 || [];
    } else {
      headers = arg1 || []; rows = arg2 || []; filename = arg3 || "export.csv";
    }
    const escCsv = (v) => {
      const s = String(v ?? "");
      return (s.includes(",") || s.includes('"') || s.includes("\n")) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = "\uFEFF" + [headers.map(escCsv).join(","), ...rows.map((r) => r.map(escCsv).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const el = document.getElementById("toastNotice");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("error", Boolean(isError));
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 4200);
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  // --- LOCAL INDEXEDDB CACHE ---
  const IDB_NAME = "pv_checkprice_db";
  const IDB_STORE = "datasets";
  function openLocalDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB unavailable")); return; }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGetKey(key) {
    try {
      const db = await openLocalDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch { return null; }
  }
  async function idbSetKey(key, value) {
    try {
      const db = await openLocalDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch { return false; }
  }
  async function idbDeleteKey(key) {
    try {
      const db = await openLocalDb();
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch { /* ignore */ }
  }

  // --- THEME & NAVIGATION ---
  function applyTheme(themeName, persist = false) {
    const isLight = themeName === "light";
    state.theme = isLight ? "light" : "dark";
    document.body.classList.toggle("theme-light", isLight);
    document.querySelectorAll("#themeSwitchGroup .theme-switch-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === state.theme);
    });
    const railLbl = document.getElementById("railThemeLabel");
    if (railLbl) railLbl.textContent = isLight ? "Chế độ Tối" : "Chế độ Sáng";
    if (persist) localStorage.setItem("cyberpulse_theme", state.theme);
  }

  function switchView(view) {
    state.activeView = view;
    document.querySelectorAll("#railMenu .rail-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    document.querySelectorAll(".view-pane").forEach((p) => p.classList.remove("active"));
    document.getElementById(`view-${view}`)?.classList.add("active");

    const bannerTitle = document.getElementById("invTopBannerTitle");
    if (bannerTitle) {
      bannerTitle.textContent = view === "pkknspecs"
        ? "🔌 THÔNG SỐ KỸ THUẬT & ĐÁNH GIÁ SP MỚI NCC — PHỤ KIỆN KẾT NỐI"
        : "⚖️ SO SÁNH GIÁ ĐA ĐỐI THỦ:";
    }
    document.getElementById("pcTopBannerCatSwitch")?.classList.toggle("hidden", view !== "pricecompare");

    if (view === "pricecompare" && !state.priceCompare.loaded) {
      ensurePriceCompareLoaded();
    }
    if (view === "pkknspecs" && !state.pkknSpecs.loaded) {
      ensurePkknSpecsLoaded();
    }
    const activeRailBtn = document.querySelector(`#railMenu .rail-item[data-view="${view}"]`);
    if (activeRailBtn && window.innerWidth <= 960) {
      activeRailBtn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }

  // --- QUICK SKU DETAIL MODAL (IN-APP) ---
  function openCheckPriceSkuModal(skuCode, sourceTab = "pricecompare") {
    const modal = document.getElementById("cpSkuDetailModal");
    const titleEl = document.getElementById("cpSkuModalTitle");
    const subEl = document.getElementById("cpSkuModalSub");
    const bodyEl = document.getElementById("cpSkuModalBody");
    if (!modal || !bodyEl) return;

    const pkItem = (state.pkknSpecs.data?.items || []).find((x) => String(x.sku) === String(skuCode));
    const pcItem = (state.priceCompare.data?.matrixRows || []).find((x) => String(x.pvSku) === String(skuCode));
    const item = pkItem || pcItem;
    const name = pkItem?.name || pcItem?.pvName || `SKU ${skuCode}`;
    const pvUrl = pkItem?.pvUrl || pcItem?.pvUrl || `https://phongvu.vn/--s${skuCode}`;
    const invQty = pkItem?.invQty ?? pcItem?.pvInvQty ?? 0;
    const sellP = pkItem?.sellingPrice ?? pcItem?.pvPrice ?? 0;
    const costP = pkItem?.costPrice ?? 0;
    const s30d = pkItem?.s30d ?? pcItem?.pvS30d ?? 0;
    const brand = pkItem?.brand || pcItem?.pvBrand || "—";
    const status = pkItem?.status || pcItem?.pvStatus || "Normal";

    if (titleEl) titleEl.textContent = `🔎 SKU ${skuCode} — ${brand}`;
    if (subEl) subEl.textContent = name;

    const specsRow = pkItem
      ? `<div class="cp-sku-kv" style="grid-column:1 / -1">
           <span class="cp-sku-kv-lbl">Thông số Deepsearch (${esc(pkItem.productGroup)})</span>
           <span class="cp-sku-kv-val" style="font-size:12px;font-weight:500">${esc(pkItem.deepSpecs)} • In: ${esc(pkItem.inputPort)} → Out: ${esc(pkItem.outputPorts)}</span>
         </div>`
      : "";

    bodyEl.innerHTML = `
      <div class="cp-sku-kv-grid">
        <div class="cp-sku-kv"><span class="cp-sku-kv-lbl">Trạng thái</span><span class="cp-sku-kv-val">${esc(status)}</span></div>
        <div class="cp-sku-kv"><span class="cp-sku-kv-lbl">Tồn kho PV</span><span class="cp-sku-kv-val mono" style="color:#00E5FF">${fmtInt(invQty)} sp</span></div>
        <div class="cp-sku-kv"><span class="cp-sku-kv-lbl">Sức bán 30D</span><span class="cp-sku-kv-val mono" style="color:#12D37A">${fmtInt(s30d)} / 30D</span></div>
        <div class="cp-sku-kv"><span class="cp-sku-kv-lbl">Giá bán PV</span><span class="cp-sku-kv-val mono">${sellP > 0 ? esc(fmtVndFull(sellP)) : "—"}</span></div>
        <div class="cp-sku-kv"><span class="cp-sku-kv-lbl">Giá nhập (WCOGS)</span><span class="cp-sku-kv-val mono">${costP > 0 ? esc(fmtVndFull(costP)) : "—"}</span></div>
        <div class="cp-sku-kv"><span class="cp-sku-kv-lbl">Biên lãi (GM%)</span><span class="cp-sku-kv-val mono">${pkItem ? `${pkItem.gmPct.toFixed(1)}%` : "—"}</span></div>
        ${specsRow}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;padding-top:4px">
        <button type="button" class="btn-mini" id="cpCopySkuBtn">📋 Copy SKU ${esc(skuCode)}</button>
        <a href="${esc(pvUrl)}" target="_blank" rel="noopener noreferrer" class="btn-primary-blue" style="text-decoration:none">🌐 Mở trên PhongVu.vn ↗</a>
      </div>`;

    bodyEl.querySelector("#cpCopySkuBtn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(String(skuCode));
        showToast(`📋 Đã copy mã SKU ${skuCode}`);
      } catch {
        showToast(`SKU: ${skuCode}`);
      }
    });

    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
  }

  // =========================================================================
  // MULTI-COMPETITOR PRICE COMPARE (PHONG VŨ vs TGDD • CELLPHONES • FPT • HACOM — OCGN & LOA)
  // =========================================================================
  function canonPcBrand(b) {
    const s = String(b || "").trim();
    const low = s.toLowerCase();
    if (low === "adata") return "Adata";
    if (low === "sandisk" || low === "sankdisk" || low === "san disk") return "SanDisk";
    if (low === "wd" || low === "western digital") return "WD";
    if (low === "lacie") return "LaCie";
    if (low === "sony") return "Sony";
    if (low === "alpha works" || low === "alphaworks" || low === "alpha-works") return "Alpha Works";
    if (low === "havit") return "Havit";
    if (low === "microlab") return "Microlab";
    if (low === "soundmax" || low === "sound max") return "SoundMax";
    if (low === "tronsmart") return "Tronsmart";
    if (low === "marshall") return "Marshall";
    return s;
  }

  function renderCompLogoChip(compId, compName, extraCls = "") {
    const cid = String(compId || "").toLowerCase();
    const validIds = new Set(["tgdd", "cps", "fpt", "hacom"]);
    if (!validIds.has(cid)) {
      return `<span class="pc-comp-pill">${esc(compName || cid.toUpperCase())}</span>`;
    }
    return `<span class="pc-logo-chip is-${esc(cid)} ${extraCls}" title="${esc(compName || cid.toUpperCase())}"><img src="./logos/${esc(cid)}.png" alt="${esc(compName || cid.toUpperCase())}" /></span>`;
  }

  function normalizePriceComparePayload(payload) {
    if (!payload) return payload;
    (payload.matrixRows || []).forEach((r) => { r.pvBrand = canonPcBrand(r.pvBrand); });
    (payload.unmatchedRows || []).forEach((r) => { r.brand = canonPcBrand(r.brand); });
    return payload;
  }

  async function ensurePriceCompareLoaded(targetCat) {
    const pc = state.priceCompare;
    const catKey = targetCat || pc.cat || "ocgn";
    pc.cat = catKey;

    // Sync active class on both top banner & view filter bar OCGN / LOA buttons
    document.querySelectorAll("[data-pc-cat]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.pcCat === catKey);
    });

    if (pc.loadedByCat?.[catKey] && pc.datasets?.[catKey]) {
      pc.data = pc.datasets[catKey];
      pc.loaded = true;
      populatePriceCompareFilters();
      if (state.activeView === "pricecompare") renderPriceCompareView();
      return;
    }
    if (pc.loading) return;
    pc.loading = true;
    const insight = document.getElementById("pcInsightText");
    if (insight) insight.textContent = `Đang tải dữ liệu so sánh giá đa đối thủ (${catKey.toUpperCase()})...`;
    try {
      let json = null;
      const cloudType = catKey === "loa" ? "price-compare-loa" : "price-compare";
      const staticFile = catKey === "loa" ? "./data/price_compare_loa.json" : "./data/price_compare_ocgn.json";
      try {
        const cloudRes = await fetchWithTimeout(`/api/report-data?type=${cloudType}&t=${Date.now()}`, { cache: "no-store" }, 3500);
        if (cloudRes && cloudRes.ok && (cloudRes.headers.get("content-type") || "").includes("application/json")) {
          const cand = await cloudRes.json();
          if (cand && Array.isArray(cand.matrixRows) && cand.matrixRows.length > 0) {
            json = cand;
          }
        }
      } catch {
        // fallback to static baseline
      }
      if (!json) {
        const res = await fetch(`${staticFile}?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        json = await res.json();
      }
      const norm = normalizePriceComparePayload(json);
      if (!pc.datasets) pc.datasets = {};
      if (!pc.loadedByCat) pc.loadedByCat = {};
      pc.datasets[catKey] = norm;
      pc.loadedByCat[catKey] = true;
      pc.data = norm;
      pc.loaded = true;
      populatePriceCompareFilters();
      if (state.activeView === "pricecompare") renderPriceCompareView();
    } catch (err) {
      if (insight) insight.textContent = `Không tải được dữ liệu so sánh giá (${catKey.toUpperCase()}): ${err.message}`;
    } finally {
      pc.loading = false;
    }
  }

  function populatePriceCompareFilters() {
    const pc = state.priceCompare;
    const isLoa = pc.cat === "loa";
    const matrix = pc.data?.matrixRows || [];
    const unmatched = pc.data?.unmatchedRows || [];
    const brands = Array.from(new Set([
      ...matrix.map((r) => r.pvBrand),
      ...unmatched.map((r) => r.brand),
    ].filter(Boolean))).sort();

    const types = Array.from(new Set([
      ...matrix.map((r) => r.driveType),
      ...unmatched.map((r) => r.driveType),
    ].filter((t) => t && t !== "UNKNOWN"))).sort();

    const capOrder = ["128GB", "256GB", "500GB", "512GB", "1TB", "2TB", "4TB", "5TB", "8TB"];
    const caps = Array.from(new Set([
      ...matrix.map((r) => r.capacity),
      ...unmatched.map((r) => r.capacity),
    ].filter(Boolean))).sort((a, b) => {
      if (!isLoa) {
        const ia = capOrder.indexOf(a);
        const ib = capOrder.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
      }
      const na = parseFloat(String(a).replace(/[^\d.]/g, ""));
      const nb = parseFloat(String(b).replace(/[^\d.]/g, ""));
      if (isFinite(na) && isFinite(nb) && na !== nb) return na - nb;
      return a.localeCompare(b);
    });

    const brSel = document.getElementById("pcFilterBrand");
    if (brSel) {
      brSel.innerHTML = `<option value="">Tất cả Brand (${brands.length})</option>` +
        brands.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
      brSel.value = pc.brand || "";
    }
    const typeSel = document.getElementById("pcFilterType");
    if (typeSel) {
      const defaultLbl = isLoa ? "Loại Loa" : "SSD / HDD";
      const typeOpts = types.length ? types : (isLoa ? ["Loa Bluetooth", "Loa vi tính"] : ["SSD", "HDD"]);
      typeSel.innerHTML = `<option value="">${defaultLbl}</option>` +
        typeOpts.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
      typeSel.value = pc.driveType || "";
    }
    const capSel = document.getElementById("pcFilterCap");
    if (capSel) {
      const capLbl = isLoa ? "Công suất (W)" : "Dung lượng";
      capSel.innerHTML = `<option value="">${capLbl}</option>` +
        caps.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
      capSel.value = pc.capacity || "";
    }
  }

  function bindPriceCompareEvents() {
    const pc = state.priceCompare;
    const switchPriceCompareCategory = (newCat) => {
      if (!newCat || (newCat === pc.cat && pc.loadedByCat?.[newCat])) return;
      pc.cat = newCat;
      pc.brand = "";
      pc.driveType = "";
      pc.capacity = "";
      pc.search = "";
      const sr = document.getElementById("pcSearchInput");
      if (sr) sr.value = "";
      document.querySelectorAll("[data-pc-cat]").forEach((b) => {
        b.classList.toggle("active", b.dataset.pcCat === newCat);
      });
      ensurePriceCompareLoaded(newCat);
    };

    document.getElementById("pcCatSwitchGroup")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pc-cat]");
      if (btn) switchPriceCompareCategory(btn.dataset.pcCat);
    });
    document.getElementById("pcTopBannerCatSwitch")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pc-cat]");
      if (btn) switchPriceCompareCategory(btn.dataset.pcCat);
    });

    document.getElementById("pcModeTabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn[data-val]");
      if (!btn) return;
      pc.mode = btn.dataset.val;
      document.querySelectorAll("#pcModeTabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("pcStatusTabs")?.classList.toggle("hidden", pc.mode === "unmatched");
      renderPriceCompareView();
    });
    document.getElementById("pcCompTabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn[data-val]");
      if (!btn) return;
      pc.compFilter = btn.dataset.val;
      document.querySelectorAll("#pcCompTabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderPriceCompareView();
    });
    document.getElementById("pcStatusTabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn[data-val]");
      if (!btn) return;
      pc.status = btn.dataset.val;
      document.querySelectorAll("#pcStatusTabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderPriceCompareView();
    });
    document.getElementById("pcFilterBrand")?.addEventListener("change", (e) => {
      pc.brand = e.target.value;
      renderPriceCompareView();
    });
    document.getElementById("pcFilterType")?.addEventListener("change", (e) => {
      pc.driveType = e.target.value;
      renderPriceCompareView();
    });
    document.getElementById("pcFilterCap")?.addEventListener("change", (e) => {
      pc.capacity = e.target.value;
      renderPriceCompareView();
    });
    document.getElementById("pcSearchInput")?.addEventListener("input", (e) => {
      pc.search = e.target.value.trim();
      renderPriceCompareView();
    });
    document.getElementById("pcHasPvStockCheckbox")?.addEventListener("change", (e) => {
      pc.hasPvStock = Boolean(e.target.checked);
      document.getElementById("pcHasStockToggleLabel")?.classList.toggle("is-checked", pc.hasPvStock);
      renderPriceCompareView();
    });
    document.getElementById("pcResetBtn")?.addEventListener("click", () => {
      pc.mode = "matrix";
      pc.compFilter = "all";
      pc.status = "all";
      pc.brand = "";
      pc.driveType = "";
      pc.capacity = "";
      pc.hasPvStock = false;
      pc.search = "";
      pc.sortCol = "diffVsBestVnd";
      pc.sortDir = "desc";
      document.querySelectorAll("#pcModeTabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === "matrix"));
      document.querySelectorAll("#pcCompTabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === "all"));
      document.querySelectorAll("#pcStatusTabs .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === "all"));
      document.getElementById("pcStatusTabs")?.classList.remove("hidden");
      const br = document.getElementById("pcFilterBrand"); if (br) br.value = "";
      const tp = document.getElementById("pcFilterType"); if (tp) tp.value = "";
      const cp = document.getElementById("pcFilterCap"); if (cp) cp.value = "";
      const stChk = document.getElementById("pcHasPvStockCheckbox"); if (stChk) stChk.checked = false;
      document.getElementById("pcHasStockToggleLabel")?.classList.remove("is-checked");
      const sr = document.getElementById("pcSearchInput"); if (sr) sr.value = "";
      renderPriceCompareView();
    });
    document.getElementById("pcExportCsvBtn")?.addEventListener("click", () => {
      const exp = pc.lastExport;
      if (exp && exp.rows.length) {
        downloadCsv(exp.filename, exp.headers, exp.rows);
        showToast(`⬇ Đã xuất ${exp.rows.length} dòng so sánh giá ra CSV.`);
      }
    });

    // Admin Update Price Changes Modal (Insert so_sanh_gia.xlsx or Trigger 4 Scouts -> Wall-E)
    const scanModal = document.getElementById("pcScanModal");
    const openScanModal = () => {
      if (!scanModal) return;
      const lastBar = document.getElementById("pcScanLastTimeInfo");
      const fb = document.getElementById("pcScanFeedback");
      if (fb) { fb.className = "update-feedback hidden"; fb.textContent = ""; }

      const meta = pc.data?.meta || {};
      const scrapedAt = meta.scrapedAt;
      const prevAt = meta.previousScrapedAt;
      const winLbl = meta.updateWindowLabel;
      if (lastBar) {
        if (winLbl) {
          lastBar.className = "pc-scan-last-bar";
          lastBar.innerHTML = `🕒 <strong>Khung thời gian giữa 2 lần cập nhật:</strong> ${esc(winLbl)} • <strong>${fmtInt((pc.data?.priceChanges || []).length)}</strong> thông báo thay đổi giá từ Agent.`;
        } else if (scrapedAt) {
          lastBar.className = "pc-scan-last-bar";
          lastBar.innerHTML = `🕒 <strong>Khung thời gian cập nhật:</strong> ${prevAt ? `${esc(formatIsoVn(prevAt))} → ` : ""}${esc(formatIsoVn(scrapedAt))}`;
        } else {
          lastBar.className = "pc-scan-last-bar";
          lastBar.textContent = "Khung thời gian giữa 2 lần cập nhật: Chưa xác định";
        }
      }
      scanModal.classList.add("open");
      scanModal.setAttribute("aria-hidden", "false");
    };
    const closeScanModal = () => {
      if (!scanModal) return;
      scanModal.classList.remove("open");
      scanModal.setAttribute("aria-hidden", "true");
    };

    document.getElementById("pcOpenScanModalBtn")?.addEventListener("click", openScanModal);
    document.getElementById("pcCloseScanModalBtn")?.addEventListener("click", closeScanModal);
    document.getElementById("pcCancelScanModalBtn")?.addEventListener("click", closeScanModal);
    scanModal?.addEventListener("click", (e) => {
      if (e.target === scanModal) closeScanModal();
    });

    document.getElementById("pcToggleChangesBtn")?.addEventListener("click", () => {
      document.getElementById("pcChangeAlertBody")?.classList.toggle("hidden");
    });

    // Option 1: Admin Inserts Form Excel `so_sanh_gia.xlsx`
    const pcInsertBtn = document.getElementById("pcInsertExcelBtn");
    const pcFileInp = document.getElementById("pcExcelFileInput");
    if (pcInsertBtn && pcFileInp) {
      pcInsertBtn.addEventListener("click", () => {
        pcFileInp.value = "";
        pcFileInp.click();
      });
      pcFileInp.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const fb = document.getElementById("pcScanFeedback");
        if (fb) {
          fb.className = "update-feedback info";
          fb.textContent = `Đang đọc Form Excel "${file.name}" và đối chiếu thay đổi giá...`;
        }
        try {
          const buf = await file.arrayBuffer();
          const wb = XLSX.read(buf, { type: "array", raw: true });
          const prevPayload = pc.data || {};
          const prevMeta = prevPayload.meta || {};
          const prevAtIso = prevMeta.scrapedAt || new Date(Date.now() - 1800000).toISOString();
          const nowIso = new Date().toISOString();
          const diffMin = Math.max(1, Math.round((Date.now() - new Date(prevAtIso).getTime()) / 60000));
          const durStr = diffMin >= 60 ? `${Math.floor(diffMin / 60)} giờ ${diffMin % 60} phút` : `${diffMin} phút`;
          const winLabel = `Từ ${formatIsoVn(prevAtIso)} đến ${formatIsoVn(nowIso)} (${durStr})`;

          const isLoa = pc.cat === "loa";
          const prevBySku = new Map((prevPayload.matrixRows || []).map((r) => [String(r.pvSku), r]));
          const matrixSheetName = wb.SheetNames.find((n) => {
            const low = n.toLowerCase();
            if (isLoa) return low.includes("loa") && (low.includes("ma_tran") || low.includes("matrix"));
            return (low.includes("ma_tran") || low.includes("matrix")) && !low.includes("loa");
          }) || wb.SheetNames.find((n) => n.toLowerCase().includes("ma_tran") || n.toLowerCase().includes("matrix")) || wb.SheetNames[1] || wb.SheetNames[0];
          const sheetM = wb.Sheets[matrixSheetName];
          const rows2d = sheetM ? XLSX.utils.sheet_to_json(sheetM, { header: 1, raw: true, defval: "" }) : [];

          const newChanges = [];
          const updatedMatrix = [];

          if (rows2d.length >= 2) {
            const hdrs = rows2d[0].map((h) => String(h || "").trim().toLowerCase());
            const idxOf = (kw) => hdrs.findIndex((h) => h.includes(kw));
            const iSku = idxOf("pv sku") >= 0 ? idxOf("pv sku") : 0;
            const iName = idxOf("tên sản phẩm phong vũ") >= 0 ? idxOf("tên sản phẩm phong vũ") : 1;
            const iBrand = idxOf("brand") >= 0 ? idxOf("brand") : 2;
            const iType = idxOf("loại") >= 0 ? idxOf("loại") : 3;
            const iCap = idxOf("dung lượng") >= 0 ? idxOf("dung lượng") : 4;
            const iStatus = idxOf("trạng thái") >= 0 ? idxOf("trạng thái") : 5;
            const iPvP = idxOf("giá pv hiện tại") >= 0 ? idxOf("giá pv hiện tại") : 6;
            const iPvNorm = idxOf("giá pv niêm yết") >= 0 ? idxOf("giá pv niêm yết") : 7;
            const iPvPromo = idxOf("giá pv km") >= 0 ? idxOf("giá pv km") : 8;
            const iPvUrl = idxOf("link phong vũ");
            const iInv = idxOf("tồn kho pv") >= 0 ? idxOf("tồn kho pv") : 9;
            const iS7 = idxOf("bán 7d") >= 0 ? idxOf("bán 7d") : 10;
            const compCols = [
              { id: "tgdd", short: "TGDD", agent: "Trinh Sát TGDĐ → Wall•E", pIdx: idxOf("giá tgdđ") >= 0 ? idxOf("giá tgdđ") : 12 },
              { id: "cps", short: "CPS", agent: "Trinh Sát CellphoneS → Wall•E", pIdx: idxOf("giá cellphones") >= 0 ? idxOf("giá cellphones") : 16 },
              { id: "fpt", short: "FPT", agent: "Trinh Sát FPT → Wall•E", pIdx: idxOf("giá fpt") >= 0 ? idxOf("giá fpt") : 20 },
              { id: "hacom", short: "HACOM", agent: "Trinh Sát Hacom → Wall•E", pIdx: idxOf("giá hacom") >= 0 ? idxOf("giá hacom") : 24 },
            ];

            for (let rIdx = 1; rIdx < rows2d.length; rIdx++) {
              const row = rows2d[rIdx];
              const sku = String(row[iSku] || "").trim();
              if (!sku) continue;
              const prevR = prevBySku.get(sku) || {};
              const pvP = Math.round(parseNumericVal(row[iPvP])) || prevR.pvPrice || 0;
              const pvNorm = Math.round(parseNumericVal(row[iPvNorm])) || prevR.pvNormalPrice || pvP;
              const pvPromo = Math.round(parseNumericVal(row[iPvPromo])) || prevR.pvPromoPrice || 0;
              const pvUrl = (iPvUrl >= 0 && String(row[iPvUrl] || "").trim())
                ? String(row[iPvUrl]).trim()
                : (prevR.pvUrl || `https://phongvu.vn/--s${sku}`);
              const comps = {};
              let bestId = "";
              let bestPrice = 0;
              let hiCnt = 0, chCnt = 0, eqCnt = 0;

              compCols.forEach((cc) => {
                const cpPrice = Math.round(parseNumericVal(row[cc.pIdx]));
                if (cpPrice <= 0) return;
                const cpOld = Math.round(parseNumericVal(row[cc.pIdx + 1])) || 0;
                const cpName = String(row[cc.pIdx + 2] || prevR.competitors?.[cc.id]?.name || row[iName] || "").trim();
                const cpUrl = String(row[cc.pIdx + 3] || prevR.competitors?.[cc.id]?.url || "").trim();
                const diff = pvP - cpPrice;
                const diffPct = Number(((diff / cpPrice) * 100).toFixed(1));
                const discPct = cpOld > cpPrice ? Math.round(((cpOld - cpPrice) / cpOld) * 100) : 0;

                if (Math.abs(diff) <= 10000) eqCnt++;
                else if (diff > 0) hiCnt++;
                else chCnt++;
                if (bestPrice === 0 || cpPrice < bestPrice) {
                  bestPrice = cpPrice;
                  bestId = cc.id;
                }
                comps[cc.id] = {
                  name: cpName,
                  price: cpPrice,
                  oldPrice: cpOld,
                  discountPct: discPct,
                  inStock: true,
                  sold: "",
                  url: cpUrl,
                  diffVnd: diff,
                  diffPct,
                };

                const oldLoggedP = prevR.competitors?.[cc.id]?.price || 0;
                if (oldLoggedP > 0 && oldLoggedP !== cpPrice) {
                  const dVnd = cpPrice - oldLoggedP;
                  const dPct = Number(((dVnd / oldLoggedP) * 100).toFixed(1));
                  newChanges.push({
                    prevScrapedAt: formatIsoVn(prevAtIso),
                    currScrapedAt: formatIsoVn(nowIso),
                    windowLabel: winLabel,
                    agentName: cc.agent,
                    compId: cc.id,
                    compShort: cc.short,
                    changeType: dVnd < 0 ? "price_down" : "price_up",
                    changeTypeLabel: dVnd < 0 ? "🔻 Admin/Agent Giảm giá" : "🔺 Admin/Agent Tăng giá",
                    pvSku: sku,
                    productName: String(row[iName] || prevR.pvName || "").trim(),
                    brand: canonPcBrand(row[iBrand] || prevR.pvBrand || ""),
                    capacity: String(row[iCap] || prevR.capacity || "").trim(),
                    oldCompPrice: oldLoggedP,
                    newCompPrice: cpPrice,
                    deltaVnd: dVnd,
                    deltaPct: dPct,
                    pvPrice: pvP,
                    pvUrl,
                    pvVsCompVnd: diff,
                    url: cpUrl,
                  });
                }
              });

              const compCnt = Object.keys(comps).length;
              if (compCnt === 0) continue;
              const diffBest = bestPrice > 0 ? pvP - bestPrice : 0;
              const diffBestPct = bestPrice > 0 ? Number(((diffBest / bestPrice) * 100).toFixed(1)) : 0;
              const pos = hiCnt === compCnt ? "pv_higher_all" : hiCnt > 0 ? "pv_higher_some" : chCnt > 0 ? "pv_cheapest" : "pv_equal";

              updatedMatrix.push({
                ...prevR,
                pvSku: sku,
                pvUrl,
                pvName: String(row[iName] || prevR.pvName || "").trim(),
                pvBrand: canonPcBrand(row[iBrand] || prevR.pvBrand || ""),
                driveType: String(row[iType] || prevR.driveType || "SSD").trim(),
                capacity: String(row[iCap] || prevR.capacity || "").trim(),
                pvStatus: String(row[iStatus] || prevR.pvStatus || "Normal").trim(),
                pvPrice: pvP,
                pvNormalPrice: pvNorm,
                pvPromoPrice: pvPromo,
                pvIsPromo: pvPromo > 0 && pvPromo !== pvNorm,
                pvInvQty: Math.round(parseNumericVal(row[iInv])) || prevR.pvInvQty || 0,
                pvS7d: Math.round(parseNumericVal(row[iS7])) || prevR.pvS7d || 0,
                pvS30d: Math.round(parseNumericVal(row[iS30])) || prevR.pvS30d || 0,
                competitors: comps,
                compCount: compCnt,
                bestCompId: bestId,
                bestCompPrice: bestPrice,
                diffVsBestVnd: diffBest,
                diffVsBestPct: diffBestPct,
                higherCount: hiCnt,
                cheaperCount: chCnt,
                equalCount: eqCnt,
                position: pos,
              });
            }
          }

          const finalChanges = newChanges.length > 0 ? newChanges.concat(prevPayload.priceChanges || []).slice(0, 40) : (prevPayload.priceChanges || []);
          const nextPcPayload = {
            ...prevPayload,
            meta: {
              ...prevMeta,
              previousScrapedAt: prevAtIso,
              scrapedAt: nowIso,
              updateWindowLabel: winLabel,
              priceChangeCount: finalChanges.length,
              matrixCount: updatedMatrix.length || (prevPayload.matrixRows || []).length,
            },
            priceChanges: finalChanges,
            matrixRows: updatedMatrix.length ? updatedMatrix : (prevPayload.matrixRows || []),
          };

          const normPayload = normalizePriceComparePayload(nextPcPayload);
          const curCat = pc.cat || "ocgn";
          pc.data = normPayload;
          if (!pc.datasets) pc.datasets = {};
          if (!pc.loadedByCat) pc.loadedByCat = {};
          pc.datasets[curCat] = normPayload;
          pc.loadedByCat[curCat] = true;
          pc.loaded = true;
          populatePriceCompareFilters();
          renderPriceCompareView();
          // Also persist to Netlify Blobs (/api/report-data?type=price-compare[-loa]) & local server if active
          const pcJsonStr = JSON.stringify(pc.data);
          const cloudType = curCat === "loa" ? "price-compare-loa" : "price-compare";
          fetch(`/api/report-data?type=${cloudType}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: pcJsonStr,
          }).catch(() => {});
          fetch(`/api/save-price-compare?cat=${curCat}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: pcJsonStr,
          }).catch(() => {});
          closeScanModal();
          showToast(`✅ Admin đã cập nhật thay đổi giá (${curCat.toUpperCase()}) từ "${file.name}" (${newChanges.length} biến động mới)!`);
        } catch (err) {
          if (fb) {
            fb.className = "update-feedback error";
            fb.textContent = `Lỗi đọc Form Excel so_sanh_gia.xlsx: ${err.message}`;
          }
        }
      });
    }

    document.getElementById("pcConfirmScanBtn")?.addEventListener("click", async () => {
      const btn = document.getElementById("pcConfirmScanBtn");
      const fb = document.getElementById("pcScanFeedback");
      if (!btn) return;
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = "⏳ 4 Trinh Sát đang báo giá về Wall•E & điền so_sanh_gia.xlsx...";
      if (fb) {
        fb.className = "update-feedback info";
        fb.textContent = "4 Trinh Sát (TGDĐ, CellphoneS, FPT, Hacom) đang quét thay đổi giá, gửi về Wall•E nén giá và ghi vào `update data/so_sanh_gia.xlsx` (~15–25 giây)...";
      }
      try {
        const res = await fetch("/api/scan-prices", { method: "POST" });
        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
          throw new Error("Máy chủ hiện tại là bản tĩnh. Hãy dùng nút 'Chọn & Insert Form Excel so_sanh_gia.xlsx' phía trên hoặc chạy `python scripts/local_server.py`.");
        }
        const body = await res.json();
        if (!res.ok || !body.ok) {
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        pc.data = normalizePriceComparePayload(body.data);
        pc.loaded = true;
        populatePriceCompareFilters();
        renderPriceCompareView();
        closeScanModal();
        showToast("✅ 4 Trinh Sát & Wall•E đã cập nhật thay đổi giá và lưu vào update data/so_sanh_gia.xlsx!");
      } catch (err) {
        if (fb) {
          fb.className = "update-feedback error";
          fb.textContent = `Không thể chạy Agent trực tiếp: ${err.message}`;
        }
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });
  }

  function renderPriceCompareView() {
    const pc = state.priceCompare;
    const isLoa = pc.cat === "loa";
    const catCodeLabel = isLoa ? "NH06-03-01 • LOA (7 BRAND)" : "NH11-01-07 • OCGN";
    const catFullBadge = isLoa
      ? "NH06-03-01 LOA (SONY • ALPHA WORKS • HAVIT • MICROLAB • SOUNDMAX • TRONSMART • MARSHALL)"
      : "NH11-01-07 Ổ CỨNG GẮN NGOÀI (OCGN)";

    // Sync active class on OCGN / LOA hero switchers
    document.querySelectorAll("[data-pc-cat]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.pcCat === (pc.cat || "ocgn"));
    });

    if (!pc.loaded || !pc.loadedByCat?.[pc.cat || "ocgn"]) {
      ensurePriceCompareLoaded(pc.cat || "ocgn");
      return;
    }
    const payload = pc.data || {};
    const meta = payload.meta || {};
    const compsMeta = meta.competitors || [
      { id: "tgdd", name: "Thế Giới Di Động", short: "TGDD", url: isLoa ? "https://www.thegioididong.com/loa-laptop#o=1&pi=2" : "https://www.thegioididong.com/o-cung-di-dong" },
      { id: "cps", name: "CellphoneS", short: "CPS", url: isLoa ? "https://cellphones.com.vn/thiet-bi-am-thanh/loa/loa-bluetooth.html" : "https://cellphones.com.vn/phu-kien/o-cung-di-dong.html" },
      { id: "fpt", name: "FPT Shop", short: "FPT", url: isLoa ? "https://fptshop.com.vn/phu-kien/loa" : "https://fptshop.com.vn/phu-kien/o-cung-di-dong" },
      { id: "hacom", name: "Hacom", short: "HACOM", url: isLoa ? "https://hacom.vn/loa-bluetooth" : "https://hacom.vn/o-cung-di-dong" },
    ];
    const matrixAll = payload.matrixRows || [];
    const unmatchedAll = payload.unmatchedRows || [];
    const changesAll = payload.priceChanges || [];

    // Populate Price Change Notification Banner & Time Window Between 2 Updates
    const winBadge = document.getElementById("pcUpdateWindowBadge");
    const cntBadge = document.getElementById("pcChangeCountBadge");
    const chBody = document.getElementById("pcChangeTableBody");
    const winText = meta.updateWindowLabel || (meta.previousScrapedAt && meta.scrapedAt
      ? `Từ ${formatIsoVn(meta.previousScrapedAt)} đến ${formatIsoVn(meta.scrapedAt)}`
      : `Cập nhật lúc ${formatIsoVn(meta.scrapedAt) || "—"}`);
    if (winBadge) winBadge.textContent = `🕒 Khung thời gian giữa 2 lần cập nhật (${isLoa ? "LOA" : "OCGN"}): ${winText}`;
    if (cntBadge) cntBadge.textContent = `${fmtInt(changesAll.length)} thông báo thay đổi giá`;
    if (chBody) {
      const scopedChanges = changesAll.filter((ch) => {
        if (pc.compFilter !== "all" && pc.compFilter !== "both" && ch.compId !== pc.compFilter) return false;
        if (pc.brand && ch.brand !== pc.brand) return false;
        if (pc.capacity && ch.capacity !== pc.capacity) return false;
        return true;
      });
      if (!scopedChanges.length) {
        chBody.innerHTML = `<tr><td colspan="9" class="muted">Không có thông báo biến động giá nào trong bộ lọc hiện tại.</td></tr>`;
      } else {
        chBody.innerHTML = scopedChanges.slice(0, 15).map((ch) => {
          const dVnd = Number(ch.deltaVnd || 0);
          const dPct = Number(ch.deltaPct || 0);
          const dSign = dVnd > 0 ? "+" : "";
          const dCls = dVnd < 0 ? "pc-diff-neg" : dVnd > 0 ? "pc-diff-pos" : "pc-diff-eq";
          return `
            <tr>
              <td class="mono" style="font-size:10.5px">${esc(ch.windowLabel || winText)}</td>
              <td><strong>${esc(ch.agentName || `Trinh Sát ${ch.compShort} → Wall•E`)}</strong></td>
              <td>${renderCompLogoChip(ch.compId, ch.compShort, "is-sm")}</td>
              <td><span class="inv-badge ${dVnd < 0 ? "bad-normal" : "listing-active"}">${esc(ch.changeTypeLabel || "Thay đổi giá")}</span></td>
              <td class="pc-pv-col">
                <strong class="mono" style="color:#38BDF8">${esc(ch.pvSku)}</strong> — ${esc(ch.productName)}
              </td>
              <td class="num mono">${ch.oldCompPrice ? esc(fmtVndFull(ch.oldCompPrice)) : "—"}</td>
              <td class="num mono">
                <a href="${esc(ch.url || "#")}" target="_blank" rel="noopener noreferrer" class="pc-comp-price-link">
                  <strong>${esc(fmtVndFull(ch.newCompPrice))}</strong> ↗
                </a>
              </td>
              <td class="num mono ${dCls}">
                <strong>${dVnd !== 0 ? `${dSign}${esc(fmtVndFull(dVnd))} (${dSign}${dPct.toFixed(1)}%)` : "Giá mới"}</strong>
              </td>
              <td class="num mono">
                <a href="${esc(ch.pvUrl || (ch.pvSku ? `https://phongvu.vn/--s${ch.pvSku}` : "#"))}" target="_blank" rel="noopener noreferrer" class="pc-comp-price-link" title="Click mở trang sản phẩm ${esc(ch.pvSku)} trên Phong Vũ">
                  <strong>${esc(fmtVndFull(ch.pvPrice))}</strong> ↗
                </a>
              </td>
            </tr>`;
        }).join("");
      }
    }

    // Populate the 5 Source Data Telemetry Boxes (Phong Vũ SKU count + each competitor scanned count with official Logo)
    const srcGrid = document.getElementById("pcSourceCardsGrid");
    if (srcGrid) {
      const pvPriced = meta.pvPricedCount || 0;
      const pvTotal = meta.pvTotalCount || 0;
      const pvCatUrl = meta.pvCategoryUrl || (isLoa ? "https://phongvu.vn/c/loa" : "https://phongvu.vn/c/o-cung-di-dong");
      const pvCardHtml = `
        <div class="pc-source-card is-pv">
          <div class="pc-src-head">
            <span class="pc-src-badge is-pv">PHONG VŨ (PV)</span>
            <a href="${esc(pvCatUrl)}" target="_blank" rel="noopener noreferrer" class="pc-src-link">${esc(pvCatUrl.replace("https://", ""))} ↗</a>
          </div>
          <div class="pc-src-val mono">${fmtInt(pvPriced)} SKU có giá</div>
          <div class="pc-src-sub">Tổng danh mục: <strong>${fmtInt(pvTotal)} SKU</strong> • Đã khớp &amp; gắn Backlink PV: <strong>${fmtInt(matrixAll.length)} SKU</strong></div>
        </div>`;
      const compCardsHtml = compsMeta.map((c) => {
        const urlsList = Array.isArray(c.urls) && c.urls.length ? c.urls : [c.url];
        const linksHtml = urlsList.map((u, idx) => {
          const host = String(u || "").replace(/^https?:\/\/(www\.)?/, "").split("/")[0] || c.short;
          const pathShort = String(u || "").replace(/^https?:\/\/[^/]+/, "");
          const lbl = urlsList.length > 1
            ? (pathShort.includes("karaoke") ? "Loa Karaoke" : pathShort.includes("vi-tinh") ? "Loa vi tính" : "Loa Bluetooth")
            : host;
          return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" class="pc-src-link">${esc(lbl)} ↗</a>`;
        }).join(" • ");
        return `
          <div class="pc-source-card is-${esc(c.id)}">
            <div class="pc-src-head">
              ${renderCompLogoChip(c.id, c.name)}
              <div style="text-align:right;font-size:11px">${linksHtml}</div>
            </div>
            <div class="pc-src-val mono">${fmtInt(c.totalCount || 0)} SKU quét được</div>
            <div class="pc-src-sub">Khớp mã PV: <strong>${fmtInt(c.matchedCount || 0)} SKU</strong> • Chưa khớp: <strong>${fmtInt(c.unmatchedCount || 0)} SP</strong></div>
          </div>`;
      }).join("");
      srcGrid.innerHTML = pvCardHtml + compCardsHtml;
    }

    const fmtDmy = (iso) => {
      const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
    };

    // Scoped matrix for KPIs (by Brand / Type / Cap / Có Tồn Phong Vũ)
    const scopedMatrix = matrixAll.filter((r) => {
      if (pc.brand && r.pvBrand !== pc.brand) return false;
      if (pc.driveType && r.driveType !== pc.driveType) return false;
      if (pc.capacity && r.capacity !== pc.capacity) return false;
      if (pc.hasPvStock && !(Number(r.pvInvQty) > 0)) return false;
      return true;
    });

    const higherAny = scopedMatrix.filter((r) => r.higherCount > 0);
    const winRows = scopedMatrix.filter((r) => r.higherCount === 0);
    const cheapestRows = scopedMatrix.filter((r) => r.position === "pv_cheapest");
    const equalRows = scopedMatrix.filter((r) => r.position === "pv_equal");
    const avgHigherDiff = higherAny.length
      ? Math.round(higherAny.reduce((s, r) => s + Math.max(0, r.diffVsBestVnd || 0), 0) / higherAny.length)
      : 0;

    // Per-competitor quick scorecard
    const compStats = compsMeta.map((cm) => {
      const sub = scopedMatrix.filter((r) => Boolean(r.competitors?.[cm.id]));
      const hi = sub.filter((r) => r.competitors[cm.id].diffVnd > 10000).length;
      const ch = sub.filter((r) => r.competitors[cm.id].diffVnd < -10000).length;
      const eq = sub.length - hi - ch;
      return { short: cm.short, total: sub.length, hi, ch, eq };
    });

    document.getElementById("pcKpiTotal").textContent = `${fmtInt(scopedMatrix.length)} SKU khớp`;
    document.getElementById("pcKpiTotalSub").textContent =
      compsMeta.map((c) => `${c.short}: ${fmtInt(c.matchedCount || 0)}/${fmtInt(c.totalCount || 0)}`).join(" • ");
    document.getElementById("pcKpiHigher").textContent = `${fmtInt(higherAny.length)} SKU`;
    document.getElementById("pcKpiHigherSub").textContent = higherAny.length
      ? `${((higherAny.length / Math.max(1, scopedMatrix.length)) * 100).toFixed(0)}% SKU khớp • Cao hơn TB +${fmtVndFull(avgHigherDiff)}`
      : "Không có SKU nào cao hơn thị trường";
    document.getElementById("pcKpiCheaper").textContent = `${fmtInt(winRows.length)} SKU`;
    document.getElementById("pcKpiCheaperSub").textContent = `${fmtInt(cheapestRows.length)} rẻ nhất • ${fmtInt(equalRows.length)} bằng giá`;
    document.getElementById("pcKpiOnlyTgdd").textContent = compStats.map((s) => `${s.short} ${s.hi}↑/${s.ch + s.eq}✓`).join(" • ");
    document.getElementById("pcKpiOnlyTgddSub").textContent = `SP đối thủ chưa khớp PV: ${fmtInt(unmatchedAll.length)} SP`;

    const insightEl = document.getElementById("pcInsightText");
    if (insightEl) {
      const linksHtml = compsMeta
        .map((c) => `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" class="pc-tgdd-link">${esc(c.name)} ↗</a>`)
        .join(" &nbsp;•&nbsp; ");
      insightEl.innerHTML =
        `Danh mục: <strong style="color:#38BDF8">${isLoa ? "🔊 LOA (7 Thương hiệu)" : "💾 OCGN (Ổ cứng gắn ngoài)"}</strong> • Nguồn: ${linksHtml} • Cập nhật: <strong class="mono">${esc(formatIsoVn(meta.scrapedAt) || "—")}</strong>`;
    }

    // Active chips
    const chipsEl = document.getElementById("pcActiveChips");
    if (chipsEl) {
      const chips = [isLoa ? "Nhóm: 🔊 LOA" : "Nhóm: 💾 OCGN"];
      if (pc.hasPvStock) chips.push("📦 Có Tồn Phong Vũ (>0)");
      if (pc.compFilter !== "all") chips.push(`Đối thủ: ${pc.compFilter === "both" ? "≥2 đối thủ" : pc.compFilter.toUpperCase()}`);
      if (pc.mode === "matrix" && pc.status !== "all") chips.push(pc.status === "pv_higher" ? "PV Cao hơn" : "PV Rẻ / Bằng");
      if (pc.brand) chips.push(`Brand: ${pc.brand}`);
      if (pc.driveType) chips.push(`Loại: ${pc.driveType}`);
      if (pc.capacity) chips.push(`${isLoa ? "Công suất" : "Dung lượng"}: ${pc.capacity}`);
      if (pc.search) chips.push(`Tìm: "${pc.search}"`);
      chipsEl.innerHTML = chips.map((c) => `<span class="chip">${esc(c)}</span>`).join("");
    }

    const q = (pc.search || "").toLowerCase();
    const thead = document.getElementById("pcTableHead");
    const tbody = document.getElementById("pcTableBody");
    const titleEl = document.getElementById("pcTableTitle");
    const hintEl = document.getElementById("pcTableCountInfo");

    // -----------------------------------------------------------------------
    // MODE B: UNMATCHED COMPETITOR PRODUCTS (OPPORTUNITY / ASSORTMENT GAP)
    // -----------------------------------------------------------------------
    if (pc.mode === "unmatched") {
      if (titleEl) {
        titleEl.innerHTML = `Sản phẩm Đối thủ chưa khớp tại Phong Vũ (${isLoa ? "LOA" : "OCGN"}) <span class="badge-blue">CƠ HỘI MỞ RỘNG DANH MỤC</span>`;
      }
      const filteredU = unmatchedAll.filter((r) => {
        if (pc.compFilter !== "all" && pc.compFilter !== "both" && r.compId !== pc.compFilter) return false;
        if (pc.brand && r.brand !== pc.brand) return false;
        if (pc.driveType && r.driveType !== pc.driveType) return false;
        if (pc.capacity && r.capacity !== pc.capacity) return false;
        if (q) {
          const hay = `${r.compShort} ${r.name} ${r.brand} ${r.capacity} ${r.driveType}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      if (hintEl) hintEl.textContent = `Hiển thị ${fmtInt(filteredU.length)} / ${fmtInt(unmatchedAll.length)} sản phẩm đang bán tại đối thủ chưa khớp mã Phong Vũ`;

      if (thead) {
        thead.innerHTML = `
          <tr>
            <th>Đối thủ</th>
            <th class="pc-pv-col">Tên sản phẩm Đối thủ</th>
            <th>Brand</th>
            <th>${isLoa ? "Loại Loa / Công suất" : "Loại / Dung lượng"}</th>
            <th class="num">Giá bán (VAT)</th>
            <th class="num">Giá gốc / Giảm</th>
          </tr>`;
      }
      if (tbody) {
        if (!filteredU.length) {
          tbody.innerHTML = `<tr><td colspan="6" class="muted">Không có sản phẩm nào phù hợp với bộ lọc.</td></tr>`;
        } else {
          tbody.innerHTML = filteredU.map((r) => `
            <tr>
              <td>${renderCompLogoChip(r.compId, r.compShort, "is-sm")}</td>
              <td class="pc-pv-col">
                <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" class="pc-tgdd-link">${esc(r.name)} ↗</a>
              </td>
              <td><span class="inv-badge other">${esc(r.brand)}</span></td>
              <td>
                ${r.driveType && r.driveType !== "UNKNOWN" ? `<span class="inv-badge listing-active">${esc(r.driveType)}</span>` : ""}
                ${r.capacity ? `<span class="inv-badge normal">${esc(r.capacity)}</span>` : ""}
              </td>
              <td class="num mono"><strong>${r.price ? esc(fmtVndFull(r.price)) : "—"}</strong></td>
              <td class="num mono">
                ${r.oldPrice > r.price ? `<span class="pc-old-price">${esc(fmtVndFull(r.oldPrice))}</span> <span class="pc-disc-tag">-${r.discountPct}%</span>` : "—"}
              </td>
            </tr>`).join("");
        }
      }
      pc.lastExport = {
        headers: ["Competitor", "Product Name", "Brand", "Type", isLoa ? "Wattage" : "Capacity", "Price", "Old Price", "Discount %", "URL"],
        rows: filteredU.map((r) => [r.compShort, r.name, r.brand, r.driveType, r.capacity, r.price, r.oldPrice, r.discountPct, r.url]),
        filename: `sp_doi_thu_chua_khop_${pc.cat || "ocgn"}_${new Date().toISOString().slice(0, 10)}.csv`,
      };
      return;
    }

    // -----------------------------------------------------------------------
    // MODE A: MULTI-COMPETITOR MATRIX (1 ROW = 1 PV SKU vs ALL COMPETITORS)
    // -----------------------------------------------------------------------
    if (titleEl) {
      titleEl.innerHTML = `Ma trận So Sánh Giá <span class="badge-blue">${esc(catFullBadge)}</span> <span class="pc-lowest-legend-badge">🟢 Ô nền xanh = Giá Rẻ Nhất trên dòng (bằng giá rẻ nhất cùng xanh)</span>`;
    }

    const filteredM = scopedMatrix.filter((r) => {
      if (pc.compFilter === "both" && r.compCount < 2) return false;
      if (pc.compFilter !== "all" && pc.compFilter !== "both" && !r.competitors?.[pc.compFilter]) return false;
      if (pc.status === "pv_higher" && r.higherCount === 0) return false;
      if (pc.status === "pv_win" && r.higherCount > 0) return false;
      if (q) {
        const compNames = Object.values(r.competitors || {}).map((c) => c.name).join(" ");
        const hay = `${r.pvSku} ${r.pvName} ${r.pvBrand} ${r.capacity} ${r.driveType} ${compNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = pc.sortDir === "asc" ? 1 : -1;
    filteredM.sort((a, b) => {
      const col = pc.sortCol;
      if (col === "pvName") return dir * a.pvName.localeCompare(b.pvName);
      if (col === "pvPrice") return dir * ((a.pvPrice || 0) - (b.pvPrice || 0));
      if (compsMeta.some((c) => c.id === col)) {
        return dir * ((a.competitors?.[col]?.price || 0) - (b.competitors?.[col]?.price || 0));
      }
      if (col === "diffVsBestPct") return dir * ((a.diffVsBestPct || 0) - (b.diffVsBestPct || 0));
      if (col === "pvInvQty") return dir * ((a.pvInvQty || 0) - (b.pvInvQty || 0));
      return dir * ((a.diffVsBestVnd || 0) - (b.diffVsBestVnd || 0));
    });

    if (hintEl) {
      hintEl.textContent = `Hiển thị ${fmtInt(filteredM.length)} / ${fmtInt(matrixAll.length)} SKU Phong Vũ khớp đối thủ • Ô nền Xanh lá hiển thị mức giá rẻ nhất trên từng dòng (nếu 2 hoặc nhiều bên bằng giá rẻ nhất thì cùng tô xanh)`;
    }

    if (thead) {
      const cols = [
        { key: "pvName", label: "Sản phẩm Phong Vũ (SKU & Tên SP)", cls: "pc-pv-col", isLogo: false },
        { key: "pvPrice", label: "Giá PV Hiện tại", cls: "num", isLogo: false },
        ...compsMeta.map((c) => ({ key: c.id, label: c.name, compId: c.id, cls: "num pc-comp-col", isLogo: true })),
        { key: "diffVsBestVnd", label: "PV vs Giá Thấp Nhất", cls: "num", isLogo: false },
        { key: "diffVsBestPct", label: "Vị thế Giá PV", cls: "", isLogo: false },
        { key: "pvInvQty", label: "Tồn / 30D PV", cls: "num", isLogo: false, isStockCol: true },
      ];
      thead.innerHTML = `<tr>${cols.map((c) => {
        const arrow = pc.sortCol === c.key ? (pc.sortDir === "asc" ? " ▲" : " ▼") : "";
        let innerHtml = `${esc(c.label)}${arrow}`;
        if (c.isLogo) {
          innerHtml = `<div class="pc-th-logo-wrap">${renderCompLogoChip(c.compId, c.label)}<span class="pc-th-sort-arrow">${arrow}</span></div>`;
        } else if (c.isStockCol) {
          innerHtml = `
            <div class="pc-th-stock-wrap">
              <span class="pc-th-stock-title">${esc(c.label)}${arrow}</span>
              <label class="pc-th-stock-check ${pc.hasPvStock ? "is-checked" : ""}" title="Tick chọn để chỉ lọc các SKU đang Có Tồn Phong Vũ (Tồn > 0)">
                <input type="checkbox" class="pc-th-stock-inp" ${pc.hasPvStock ? "checked" : ""} />
                <span>Có Tồn Phong Vũ</span>
              </label>
            </div>`;
        }
        return `<th class="${c.cls} sortable" data-pc-sort="${c.key}">${innerHtml}</th>`;
      }).join("")}</tr>`;
      thead.querySelectorAll(".pc-th-stock-check").forEach((lbl) => {
        lbl.addEventListener("click", (e) => {
          e.stopPropagation();
        });
      });
      thead.querySelectorAll(".pc-th-stock-inp").forEach((inp) => {
        inp.addEventListener("change", (e) => {
          e.stopPropagation();
          pc.hasPvStock = Boolean(e.target.checked);
          const topChk = document.getElementById("pcHasPvStockCheckbox");
          if (topChk) topChk.checked = pc.hasPvStock;
          document.getElementById("pcHasStockToggleLabel")?.classList.toggle("is-checked", pc.hasPvStock);
          renderPriceCompareView();
        });
      });
      thead.querySelectorAll("th[data-pc-sort]").forEach((th) => {
        th.addEventListener("click", () => {
          const k = th.dataset.pcSort;
          if (pc.sortCol === k) pc.sortDir = pc.sortDir === "asc" ? "desc" : "asc";
          else { pc.sortCol = k; pc.sortDir = k === "pvName" ? "asc" : "desc"; }
          renderPriceCompareView();
        });
      });
    }

    const renderCompCell = (offer, compShort, isRowLowest) => {
      if (!offer) return `<td class="num pc-comp-col pc-empty-cell">—</td>`;
      const sign = offer.diffVnd > 0 ? "+" : "";
      const deltaCls = offer.diffVnd > 10000 ? "pc-diff-pos" : offer.diffVnd < -10000 ? "pc-diff-neg" : "pc-diff-eq";
      const deltaText = Math.abs(offer.diffVnd) <= 10000
        ? "Bằng giá PV"
        : `PV ${sign}${fmtCompactVnd(offer.diffVnd)} (${sign}${offer.diffPct.toFixed(1)}%)`;
      return `
        <td class="num pc-comp-col ${isRowLowest ? "pc-lowest-price-cell" : ""}">
          <div class="pc-comp-price-line mono">
            <a href="${esc(offer.url)}" target="_blank" rel="noopener noreferrer" class="pc-comp-price-link" title="${esc(offer.name)} — Click để mở trang ${esc(compShort)}">
              <strong>${esc(fmtVndFull(offer.price))}</strong> ↗
            </a>
            ${isRowLowest ? `<span class="pc-lowest-mini-tag" title="Giá rẻ nhất trên dòng">RẺ NHẤT</span>` : ""}
          </div>
          ${offer.oldPrice > offer.price
            ? `<div class="pc-old-price mono">${esc(fmtVndFull(offer.oldPrice))} <span class="pc-disc-tag">-${offer.discountPct}%</span></div>`
            : ""}
          <div class="pc-comp-delta mono ${deltaCls}">${esc(deltaText)}</div>
        </td>`;
    };

    if (tbody) {
      if (!filteredM.length) {
        tbody.innerHTML = `<tr><td colspan="${5 + compsMeta.length}" class="muted">Không có SKU nào phù hợp với bộ lọc hiện tại.</td></tr>`;
      } else {
        tbody.innerHTML = filteredM.map((r) => {
          const posBadge = {
            pv_higher_all: `<span class="inv-badge bad-verybad">🚨 Cao hơn tất cả</span>`,
            pv_higher_some: `<span class="inv-badge bad-bad">⚠️ Cao hơn 1 đối thủ</span>`,
            pv_cheapest: `<span class="inv-badge bad-normal">🏆 PV Rẻ nhất</span>`,
            pv_equal: `<span class="inv-badge listing-active">⚖️ Bằng giá TT</span>`,
          }[r.position] || `<span class="inv-badge other">—</span>`;

          // Compute exact row minimum price across Phong Vũ AND all present competitors
          const allRowPrices = [];
          if (r.pvPrice > 0) allRowPrices.push(r.pvPrice);
          compsMeta.forEach((c) => {
            const cp = r.competitors?.[c.id]?.price;
            if (cp && cp > 0) allRowPrices.push(cp);
          });
          const minRowPrice = allRowPrices.length ? Math.min(...allRowPrices) : 0;
          const isPvLowest = minRowPrice > 0 && r.pvPrice === minRowPrice;

          const bestSign = r.diffVsBestVnd > 0 ? "+" : "";
          const bestCls = r.diffVsBestVnd > 10000 ? "pc-diff-pos" : r.diffVsBestVnd < -10000 ? "pc-diff-neg" : "pc-diff-eq";
          const bestCompShort = (compsMeta.find((c) => c.id === r.bestCompId)?.short || r.bestCompId || "").toUpperCase();
          const pvPromoNoteHtml = r.pvIsPromo && r.pvNormalPrice > 0
            ? `<div class="pc-old-price">${esc(fmtVndFull(r.pvNormalPrice))} <span class="pc-disc-tag">Giá KM</span></div>`
            : "";
          const pvUpcomingHtml = r.pvPriceState === "upcoming" && r.pvNewPrice > 0
            ? `<div class="pc-pv-sub">📅 ${fmtDmy(r.pvActiveDate)} → ${esc(fmtVndFull(r.pvNewPrice))}</div>`
            : "";

          const pvBacklink = r.pvUrl || (r.pvSku ? `https://phongvu.vn/--s${r.pvSku}` : "https://phongvu.vn");

          return `
            <tr>
              <td class="pc-pv-col">
                <div class="pc-pv-head">
                  <button type="button" class="link-sku-btn" data-pc-jump-sku="${esc(r.pvSku)}" title="Click để mở Hồ sơ Tra cứu 360° của SKU ${esc(r.pvSku)}">${esc(r.pvSku)}</button>
                  <span class="inv-badge other">${esc(r.pvBrand)}</span>
                  ${r.driveType && r.driveType !== "UNKNOWN" ? `<span class="inv-badge listing-active">${esc(r.driveType)}</span>` : ""}
                  ${r.capacity ? `<span class="inv-badge normal">${esc(r.capacity)}</span>` : ""}
                  <span class="inv-badge ${statusBadgeClass(r.pvStatus)}">${esc(r.pvStatus || "Normal")}</span>
                </div>
                <div class="pc-pv-name-wrap">${esc(r.pvName)}</div>
              </td>
              <td class="num mono pc-pv-price-cell ${isPvLowest ? "pc-lowest-price-cell" : ""}">
                <div>
                  <a href="${esc(pvBacklink)}" target="_blank" rel="noopener noreferrer" class="pc-comp-price-link" title="${esc(r.pvName)} — Click mở trực tiếp trang sản phẩm trên PhongVu.vn">
                    <strong>${esc(fmtVndFull(r.pvPrice))}</strong> ↗
                  </a>
                  ${isPvLowest ? `<span class="pc-lowest-mini-tag" title="Giá rẻ nhất trên dòng">RẺ NHẤT</span>` : ""}
                </div>
                ${pvPromoNoteHtml}
                ${pvUpcomingHtml}
              </td>
              ${compsMeta.map((c) => {
                const offer = r.competitors?.[c.id];
                const isCompLowest = Boolean(offer && offer.price > 0 && minRowPrice > 0 && offer.price === minRowPrice);
                return renderCompCell(offer, c.short, isCompLowest);
              }).join("")}
              <td class="num mono ${bestCls}">
                <div><strong>${bestSign}${esc(fmtVndFull(r.diffVsBestVnd))}</strong></div>
                <div class="pc-best-sub">${bestSign}${r.diffVsBestPct.toFixed(1)}% vs ${esc(bestCompShort)}</div>
              </td>
              <td>${posBadge}</td>
              <td class="num mono">
                <div style="color:#00E5FF"><strong>${fmtInt(r.pvInvQty)}</strong> tồn</div>
                <div class="pc-vel-sub" style="color:#12D37A">${fmtInt(r.pvS30d)} / 30D</div>
              </td>
            </tr>`;
        }).join("");

        tbody.querySelectorAll("[data-pc-jump-sku]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const sku = btn.dataset.pcJumpSku;
            if (sku) openCheckPriceSkuModal(sku, "pricecompare");
          });
        });
      }
    }

    pc.lastExport = {
      headers: [
        "PV SKU", "PV Name", "Brand", "Type", isLoa ? "Wattage" : "Capacity", "PV Status", "PV Price", "PV URL",
        ...compsMeta.flatMap((c) => [`${c.short} Price`, `${c.short} Diff VND`, `${c.short} URL`]),
        "Best Comp", "Best Comp Price", "PV vs Best VND", "PV vs Best %", "Position", "PV Inv QTY", "PV 30D Sales",
      ],
      rows: filteredM.map((r) => [
        r.pvSku, r.pvName, r.pvBrand, r.driveType, r.capacity, r.pvStatus, r.pvPrice,
        r.pvUrl || (r.pvSku ? `https://phongvu.vn/--s${r.pvSku}` : ""),
        ...compsMeta.flatMap((c) => {
          const o = r.competitors?.[c.id];
          return o ? [o.price, o.diffVnd, o.url] : ["", "", ""];
        }),
        r.bestCompId.toUpperCase(), r.bestCompPrice, r.diffVsBestVnd, r.diffVsBestPct, r.position, r.pvInvQty, r.pvS30d,
      ]),
      filename: `ma_tran_so_sanh_gia_${pc.cat || "ocgn"}_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  // =========================================================================
  // 11. PHỤ KIỆN KẾT NỐI (NH11-01-04) — IN-STOCK TECHNICAL SPECS &
  //     SUPPLIER NEW PRODUCT OFFER EVALUATOR
  // =========================================================================
  const PKKN_IDB_KEY = "latest_pkkn_specs_v1";

  function parseSpecsFromTextClient(name, rawSpecs, brand = "Khác", warrantyMo = 18) {
    const nl = String(name || "").toLowerCase();
    const cl = `${name || ""} ${rawSpecs || ""}`.toLowerCase();
    const fullRaw = `${name || ""} ${rawSpecs || ""}`;

    // 0. Brand detection from name/specs if not explicitly passed
    let detectedBrand = brand && brand !== "Khác" ? brand : "";
    const knownBrands = [
      ["ugreen", "Ugreen"], ["baseus", "Baseus"], ["orico", "Orico"], ["tp-link", "Tplink"],
      ["tplink", "Tplink"], ["tp link", "Tplink"], ["kingmaster", "Kingmaster"], ["rapoo", "Rapoo"],
      ["unitek", "Unitek"], ["asus", "Asus"], ["hyperdrive", "HyperDrive"], ["targus", "Targus"],
      ["elecom", "Elecom"], ["letouch", "Letouch"], ["philips", "Philips"], ["veggieg", "VegGieg"],
      ["hp ", "HP"], ["belkin", "Belkin"], ["anker", "Anker"], ["mazer", "Mazer"],
    ];
    if (!detectedBrand) {
      for (const [kw, bName] of knownBrands) {
        if (cl.includes(kw)) {
          detectedBrand = bName;
          break;
        }
      }
    }

    // 1. Model / Part Number (extract all model tokens like CM511, 15596, UH6120C, HD175, 45430...)
    const modelTokens = [];
    const parenMatches = String(name || "").matchAll(/\(([A-Za-z0-9\-\s/\.]{3,28})\)/g);
    for (const pm of parenMatches) {
      const tok = pm[1].trim();
      if (!["đen", "trắng", "xám", "bạc", "xám bạc", "màu đen", "1.8m", "4k", "8k", "pd 100w"].includes(tok.toLowerCase())) {
        modelTokens.push(tok.toUpperCase());
      }
    }
      const regexTokens = fullRaw.matchAll(/\b(UG-\d+|\d{5}|CM\d{3}|CR\d{3}|MM\d{3}|US\d{3}|HD\d{3}[A-Z0-9\-]*|DP\d{3}|HM\d{2}[A-Z0-9\-]*|UH\d{4}C|UA\d{3}C|UE\d{3}C?|XD\d{2,3}|DC\d{3}|DOCK\d{3}[A-Z]*|V-V\d{3}|KY-[A-Z0-9\-]+|8TH72AA|8WW45AA|8G9Q9AA|CAC-[A-Z0-9]+|UT[JK]-U3-BK|PAPW[A-Z0-9\-]+|PW11-[A-Z0-9\-]+|AH-12F[A-Z0-9\-]*|CAHUB-[A-Z0-9]+|DLK\d+[A-Z0-9/]*)\b/gi);
    for (const rm of regexTokens) {
      const tok = rm[1].trim().toUpperCase();
      if (!modelTokens.includes(tok)) modelTokens.push(tok);
    }
    // Cross-map known Ugreen part numbers <-> model codes (e.g. CM888 <-> 35998, CM511 <-> 15596, CM478 <-> 15495)
    const MODEL_ALIAS_MAP = {
      "CM888": "35998", "35998": "CM888",
      "CM511": "15596", "15596": "CM511",
      "CM478": "15495", "15495": "CM478",
      "CM512": "45000", "45000": "CM512",
      "CM219": "50985", "50985": "CM219",
      "CR113": "20290", "20290": "CR113",
      "CR111": "20256", "20256": "CR111",
      "US372": "30205", "30205": "US372",
      "HD175": "45430", "HD150": "40179", "HD171": "25908", "DP120": "25905", "DP131": "55568", "DP115": "80395",
    };
    [...modelTokens].forEach((t) => {
      const alias = MODEL_ALIAS_MAP[t];
      if (alias && !modelTokens.includes(alias)) modelTokens.push(alias);
    });
    const model = modelTokens.length ? modelTokens.join(" / ") : "Tiêu chuẩn";

    // 2. Port Count & Multi-port detection
    let portCount = 1;
    const inOneM = cl.match(/\b(\d{1,2})\s*(?:in|-in-|trong)\s*1\b/);
    if (inOneM) portCount = Number(inOneM[1]);
    else if (cl.includes("1 ra 8") || cl.includes("8xhdmi")) portCount = 8;
    else if (cl.includes("4xusb") || cl.includes("4 cổng")) portCount = 4;
    else if (cl.includes("1 ra 2")) portCount = 2;

    // 3. Input Port & Output Ports (Split input vs output context accurately)
    let inputText = nl;
    let outputText = cl;
    const outSplit = cl.split(/\b(?:output|đầu ra|cổng ra|sang|->)\s*:?/i);
    if (outSplit.length > 1) {
      inputText = outSplit[0];
      outputText = outSplit.slice(1).join(" ");
    }

    let inputPort = "Tiêu chuẩn";
    if (inputText.includes("usb-c") || inputText.includes("type-c") || inputText.includes("type c")) inputPort = "USB Type-C";
    else if (inputText.includes("mini displayport") || inputText.includes("minidp")) inputPort = "Mini DisplayPort";
    else if (inputText.includes("micro hdmi")) inputPort = "Micro HDMI";
    else if (inputText.includes("displayport")) {
      inputPort = cl.includes("2.1") ? "DisplayPort 2.1 Male" : cl.includes("1.4") ? "DisplayPort 1.4 Male" : "DisplayPort";
    } else if (inputText.includes("usb 3.0") || inputText.includes("usb-a")) inputPort = "USB-A 3.0";
    else if (cl.includes("usb-c") || cl.includes("type-c") || cl.includes("type c")) inputPort = "USB Type-C";
    else if (inputText.includes("hdmi")) inputPort = cl.includes("2.1") ? "HDMI 2.1 Male" : cl.includes("2.0") ? "HDMI 2.0 Male" : "HDMI Male";
    else if (inputText.includes("vga")) inputPort = "VGA (DB15 Male)";
    else if (cl.includes("máy in")) inputPort = "USB-A 2.0";

    const outputPorts = [];
    if (outputText.includes("hdmi")) outputPorts.push(cl.includes("8k") ? "HDMI 8K" : cl.includes("4k") ? "HDMI 4K" : "HDMI");
    if (outputText.includes("displayport") || /\bdp\b/.test(outputText)) outputPorts.push("DisplayPort");
    if (outputText.includes("vga")) outputPorts.push("VGA");
    if (outputText.includes("lan") || outputText.includes("rj45") || outputText.includes("1000mbps") || outputText.includes("gigabit")) outputPorts.push("LAN Gigabit RJ45");
    if (outputText.includes("sd") || outputText.includes("tf") || outputText.includes("msd")) outputPorts.push("Khe thẻ SD/microSD");
    if (outputText.includes("3.5")) outputPorts.push("Audio 3.5mm");
    if (outputText.includes("pd") || outputText.includes("100w") || outputText.includes("65w") || outputText.includes("85w") || /1\s*(?:x\s*)?(?:usb[\s\-]*)?type[\s\-]*c/i.test(outputText) || /\+\s*\d*c\b/i.test(outputText)) {
      outputPorts.push("1×USB-C (PD/Data)");
    }
    const usbACountM = outputText.match(/(\d+)\s*(?:x\s*|cổng\s*)?(?:usb[\s\-]*a|usb\s*3\.0|usb\s*2\.0|\+\s*(\d+)a\b)/i);
    if (usbACountM) {
      const cnt = usbACountM[1] || usbACountM[2] || "";
      outputPorts.push(cnt ? `${cnt}×USB-A 3.0` : "USB-A 3.0");
    } else if (outputText.includes("usb 3.0") || outputText.includes("usb-a") || outputText.includes("5gbps")) {
      outputPorts.push("USB-A 3.0");
    }
    if (cl.includes("máy in")) outputPorts.push("USB-B 2.0 (Máy in)");

    // 4. Product Group (accurately classify multi-port Adapter/Hub vs single video cable)
    let productGroup = "Cáp & Phụ kiện kết nối";
    const isMultiPortHub = Boolean(
      inOneM ||
      portCount >= 3 ||
      cl.includes("bộ chia") ||
      cl.includes("hub") ||
      modelTokens.some((t) => /^(CM\d{3}|UH\d{4}C|XD\d{2,3}|DC\d{3}|CAHUB)/i.test(t)) ||
      (outputPorts.length >= 2 && (cl.includes("usb 3.0") || cl.includes("usb-a") || cl.includes("pd") || cl.includes("sd")))
    );

    if (cl.includes("docking")) productGroup = "Docking Station";
    else if (cl.includes("hdmi sang") || cl.includes("multi hdmi") || cl.includes("splitter") || cl.includes("1 ra 2") || cl.includes("1 ra 8")) {
      productGroup = "Bộ chia HDMI (Splitter)";
    } else if (isMultiPortHub) {
      productGroup = "Bộ chia / Hub đa năng";
      if (portCount <= 1 && outputPorts.length > 1) portCount = outputPorts.length;
    } else if ((cl.includes("lan") || cl.includes("rj45")) && !inOneM) {
      productGroup = "Bộ chuyển USB/Type-C sang LAN";
    } else if (cl.includes("dây nguồn") || cl.includes("cáp nguồn")) productGroup = "Dây / Cáp nguồn";
    else if (cl.includes("máy in")) productGroup = "Cáp USB Máy in";
    else if (cl.includes("audio") || cl.includes("3.5")) productGroup = "Cáp âm thanh AUX 3.5mm";
    else if (cl.includes("rs232") || cl.includes(" com ")) productGroup = "Cáp điều khiển USB to RS232/COM";
    else if (cl.includes("nối dài") || cl.includes("cáp nối")) productGroup = "Cáp nối dài (Extension)";
    else if (cl.includes("adapter") || cl.includes("bộ chuyển") || cl.includes("đầu chuyển") || cl.includes("cáp chuyển") || cl.includes(" sang ") || cl.includes(" to ") || cl.includes("->")) {
      if (cl.includes("hdmi") || cl.includes("displayport") || cl.includes("vga") || cl.includes("dp")) productGroup = "Cáp / Bộ chuyển Tín hiệu Hình ảnh";
      else productGroup = "Cáp / Đầu chuyển Dữ liệu & OTG";
    } else if (cl.includes("hdmi")) productGroup = "Cáp HDMI";
    else if (cl.includes("displayport") || cl.includes(" dp ")) productGroup = "Cáp DisplayPort";
    else if (cl.includes("vga")) productGroup = "Cáp VGA";

    if (!outputPorts.length) outputPorts.push(productGroup);

    // 5. Resolution
    let resolution = "—";
    if (cl.includes("16k")) resolution = "16K@60Hz / 8K@120Hz";
    else if (cl.includes("8k")) resolution = "8K@60Hz / 4K@120Hz-240Hz";
    else if (cl.includes("4k@60") || cl.includes("4k 60hz") || cl.includes("hdmi 2.0")) resolution = "4K@60Hz (3840×2160)";
    else if (cl.includes("4k")) resolution = "4K@30Hz / Full HD 1080P@60Hz";
    else if (cl.includes("1080p") || cl.includes("full hd") || cl.includes("vga")) resolution = "Full HD 1080P@60Hz";

    // 6. Speed & Power
    const sp = [];
    if (cl.includes("80gbps")) sp.push("Băng thông 80Gbps");
    else if (cl.includes("48gbps") || cl.includes("hdmi 2.1")) sp.push("Băng thông 48Gbps");
    else if (cl.includes("32.4gbps") || cl.includes("dp 1.4") || cl.includes("displayport 1.4")) sp.push("Băng thông 32.4Gbps");
    else if (cl.includes("18gbps") || cl.includes("hdmi 2.0")) sp.push("Băng thông 18Gbps");

    if (cl.includes("1000mbps") || cl.includes("gigabit") || cl.includes("1gbps")) sp.push("LAN Gigabit 1000Mbps");
    else if (cl.includes("100mbps")) sp.push("LAN 100Mbps");

    if (cl.includes("10gbps") || cl.includes("gen 2")) sp.push("USB 3.1 Gen 2 (10Gbps)");
    else if (cl.includes("5gbps") || cl.includes("usb 3.0") || cl.includes("usb 3.2")) sp.push("USB 3.0 (5Gbps)");
    else if (cl.includes("480mbps") || cl.includes("usb 2.0")) sp.push("USB 2.0 (480Mbps)");

    const pdM = cl.match(/\b(\d{2,3})\s*w\b/);
    if (pdM || cl.includes("pd")) sp.push(`Sạc nhanh PD ${pdM ? `${pdM[1]}W` : "100W"}`);

    // 7. Cable Length
    let cableLength = "—";
    const lenM = cl.match(/\b(\d+(?:\.\d+)?)\s*(m|cm)\b/);
    if (lenM) cableLength = `${lenM[1]}${lenM[2]}`;
    else if (productGroup.includes("Hub") || productGroup.includes("LAN")) cableLength = "15cm (Hub/Adapter)";

    // 8. Material & Warranty
    let material = "Lõi đồng nguyên chất, vỏ PVC/ABS bền bỉ";
    if (cl.includes("nhôm") || cl.includes("aluminum")) material = "Vỏ hợp kim nhôm Aluminum tản nhiệt";
    else if (cl.includes("bọc dù") || cl.includes("bện")) material = "Dây bọc dù nylon chống đứt, đầu mạ vàng";
    else if (cl.includes("mạ vàng")) material = "Đầu kết nối mạ vàng 24K, lõi đồng nguyên chất";

    const wM = cl.match(/(\d{1,2})\s*tháng/);
    const warranty = wM ? `${wM[1]} tháng` : `${warrantyMo || 18} tháng`;

    return {
      brand: detectedBrand || "Khác",
      model,
      modelTokens,
      productGroup,
      portCount,
      inputPort,
      outputPorts: Array.from(new Set(outputPorts)).join(", "),
      resolution,
      speedAndPower: sp.length ? sp.join(" • ") : "Tiêu chuẩn",
      cableLength,
      material,
      warranty,
      deepSpecs: rawSpecs || `${productGroup} | ${inputPort} → ${outputPorts.join(", ")} | ${resolution}`,
    };
  }

  async function ensurePkknSpecsLoaded(forceReload = false) {
    const pk = state.pkknSpecs;
    if (pk.loaded && pk.data && !forceReload) return true;
    if (pk.loading) return false;
    pk.loading = true;
    try {
      const isHttp = location.protocol === "http:" || location.protocol === "https:";
      const [baseRes, cloudRes, idbData] = await Promise.all([
        fetch("./data/pkkn_specs.json", { cache: "no-store" }).catch(() => null),
        isHttp ? fetchWithTimeout("/api/report-data?type=pkkn-specs", { cache: "no-store" }, 3500).catch(() => null) : Promise.resolve(null),
        idbGetKey(PKKN_IDB_KEY),
      ]);

      let baseJson = null;
      if (baseRes && baseRes.ok) {
        baseJson = await baseRes.json().catch(() => null);
      }
      let cloudJson = null;
      if (cloudRes && cloudRes.ok) {
        cloudJson = await cloudRes.json().catch(() => null);
      }

      const pickNewest = (a, b) => {
        if (!a || !Array.isArray(a.items)) return b;
        if (!b || !Array.isArray(b.items)) return a;
        const ta = Date.parse(a.meta?.updatedAt || "") || 0;
        const tb = Date.parse(b.meta?.updatedAt || "") || 0;
        return tb > ta ? b : a;
      };

      let chosen = pickNewest(baseJson, cloudJson);
      chosen = pickNewest(chosen, idbData);

      if (chosen && Array.isArray(chosen.items)) {
        pk.data = chosen;
        pk.loaded = true;
        populatePkknFilters();
        if (state.activeView === "pkknspecs") {
          renderPkknSpecsView();
        }
        return true;
      }
      return false;
    } finally {
      pk.loading = false;
    }
  }

  async function refreshPkknInStockSpecs() {
    const btn = document.getElementById("pkknRefreshStockBtn");
    const txt = document.getElementById("pkknRefreshBtnText");
    if (btn) {
      btn.disabled = true;
      btn.classList.add("is-syncing");
    }
    if (txt) txt.textContent = "Đang quét mã có tồn kho mới...";

    try {
      // 1. Try local Python deepsearch endpoint first (`POST /api/refresh-pkkn-specs`)
      const isHttp = location.protocol === "http:" || location.protocol === "https:";
      if (isHttp) {
        const res = await fetchWithTimeout("/api/refresh-pkkn-specs", { method: "POST" }, 45000).catch(() => null);
        if (res && res.ok) {
          const json = await res.json().catch(() => null);
          if (json && json.ok && json.data && Array.isArray(json.data.items)) {
            const prevCount = state.pkknSpecs.data?.items?.length || 0;
            state.pkknSpecs.data = json.data;
            state.pkknSpecs.loaded = true;
            await idbSetKey(PKKN_IDB_KEY, json.data);
            populatePkknFilters();
            renderPkknSpecsView();
            const newCount = json.data.items.length;
            const diff = newCount - prevCount;
            showToast(
              diff > 0
                ? `Đã quét & Deepsearch thành công ${newCount} SKU có tồn kho (+${diff} mã mới)!`
                : `Đã làm mới Bảng Thông Số Phụ kiện kết nối: ${newCount} SKU đang có tồn kho.`
            );
            return;
          }
        }
      }

      // 2. Cloud / JSON live reload fallback (when not connected to Local Python server)
      await idbDeleteKey(PKKN_IDB_KEY);
      state.pkknSpecs.loaded = false;
      const ok = await ensurePkknSpecsLoaded(true);
      if (ok) {
        const cnt = (state.pkknSpecs.data?.items || []).filter((x) => x.invQty > 0).length;
        showToast(`Đã làm mới Bảng Thông Số Phụ kiện kết nối (${cnt} SKU có tồn kho).`);
      } else {
        showToast("Không thể làm mới dữ liệu Phụ kiện kết nối.", true);
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("is-syncing");
      }
      if (txt) txt.textContent = "🔄 Refresh (Quét mã có tồn kho mới)";
    }
  }

  function populatePkknFilters() {
    const items = state.pkknSpecs.data?.items || [];
    const fillSelect = (id, placeholder, values, curVal) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = `<option value="">${esc(placeholder)} (${values.length})</option>`;
      values.forEach((v) => el.add(new Option(v, v)));
      el.value = values.includes(curVal) ? curVal : "";
    };

    const groups = Array.from(new Set(items.map((x) => x.productGroup).filter(Boolean))).sort();
    const brands = Array.from(new Set(items.map((x) => x.brand).filter(Boolean))).sort();
    const inPorts = Array.from(new Set(items.map((x) => x.inputPort).filter((v) => v && v !== "—"))).sort();
    const resList = Array.from(new Set(items.map((x) => x.resolution).filter((v) => v && v !== "—"))).sort();

    fillSelect("pkknFilterGroup", "Tất cả Nhóm SP", groups, state.pkknSpecs.group);
    fillSelect("pkknFilterBrand", "Tất cả Thương hiệu", brands, state.pkknSpecs.brand);
    fillSelect("pkknFilterInputPort", "Tất cả Cổng Đầu vào", inPorts, state.pkknSpecs.inputPort);
    fillSelect("pkknFilterResolution", "Tất cả Độ phân giải", resList, state.pkknSpecs.resolution);
  }

  function parseVndNumberInput(str) {
    const digits = String(str || "").replace(/[^\d]/g, "");
    return digits ? Number(digits) : 0;
  }

  function formatVndInputOnBlur(inp) {
    if (!inp) return;
    const val = parseVndNumberInput(inp.value);
    inp.value = val > 0 ? val.toLocaleString("vi-VN") : "";
  }

  function extractOutputCapabilities(outputStr, speedStr = "", nameStr = "") {
    const s = `${outputStr || ""} ${speedStr || ""} ${nameStr || ""}`.toLowerCase();
    const caps = new Set();
    if (s.includes("hdmi")) caps.add("HDMI");
    if (s.includes("displayport") || /\bdp\b/.test(s)) caps.add("DP");
    if (s.includes("vga")) caps.add("VGA");
    if (s.includes("lan") || s.includes("rj45") || s.includes("1000mbps") || s.includes("gigabit")) caps.add("LAN");
    if (s.includes("sd") || s.includes("tf") || s.includes("msd")) caps.add("SD/TF");
    if (s.includes("3.5") || s.includes("audio")) caps.add("AUX3.5");
    if (s.includes("pd") || s.includes("100w") || s.includes("65w") || s.includes("1×usb-c") || s.includes("2×usb-c") || /\+\s*\d*c\b/.test(s)) caps.add("USB-C/PD");
    if (s.includes("usb-a") || s.includes("usb 3.0") || s.includes("usb 2.0") || /\+\s*\d*a\b/.test(s) || /\d+xusb/i.test(s)) caps.add("USB-A");
    if (s.includes("máy in") || s.includes("usb-b")) caps.add("USB-B");
    if (s.includes("rs232") || s.includes("db9")) caps.add("RS232");
    return caps;
  }

  function computeSimilarityScore(newSpec, newCost, newSell, item) {
    let score = 0;
    const reasons = [];
    let isExactModel = false;

    // 0. Exact SKU / Model / Part Number match (e.g., 15596, CM511, 15495, UH6120C, 80401)
    const itemTextUpper = `${item.sku || ""} ${item.model || ""} ${item.name || ""}`.toUpperCase();
    const matchedTokens = (newSpec.modelTokens || []).filter((tok) => {
      if (!tok || tok.length < 3) return false;
      const escTok = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?:^|[^A-Z0-9])${escTok}(?:$|[^A-Z0-9])`, "i").test(itemTextUpper);
    });
    if (matchedTokens.length > 0) {
      isExactModel = true;
      reasons.push(`🎯 Trùng đúng mã Model/SKU: ${matchedTokens.join(" / ")}`);
    }

    // 1. Product Group compatibility (Strict separation: never mix Hub/Adapter with single HDMI/DP/VGA cables)
    const isNewHub = newSpec.productGroup === "Bộ chia / Hub đa năng" || newSpec.productGroup === "Docking Station";
    const isItemHub = item.productGroup === "Bộ chia / Hub đa năng" || item.productGroup === "Docking Station";
    const isItemPlainCable = ["Cáp HDMI", "Cáp DisplayPort", "Cáp VGA", "Cáp USB Máy in", "Dây / Cáp nguồn", "Cáp âm thanh AUX 3.5mm"].includes(item.productGroup);
    const isNewPlainCable = ["Cáp HDMI", "Cáp DisplayPort", "Cáp VGA", "Cáp USB Máy in", "Dây / Cáp nguồn", "Cáp âm thanh AUX 3.5mm"].includes(newSpec.productGroup);

    if (newSpec.productGroup === item.productGroup) {
      score += 38;
      reasons.push(`Cùng nhóm ${item.productGroup}`);
    } else if (isNewHub && item.productGroup === "Cáp / Bộ chuyển Tín hiệu Hình ảnh" && item.inputPort === newSpec.inputPort) {
      score += 14;
    } else if (isNewHub && isItemPlainCable) {
      // Prevent plain HDMI/VGA/DP cables from appearing when searching for a Multi-port Hub
      return { score: isExactModel ? 95 : 0, reasons, isExactModel };
    } else if (isNewPlainCable && isItemHub) {
      return { score: isExactModel ? 95 : 0, reasons, isExactModel };
    } else if (newSpec.productGroup !== item.productGroup) {
      // Different functional group (e.g. HDMI cable vs DP cable) -> reject unless exact model
      if (!isExactModel) return { score: 5, reasons, isExactModel: false };
    }

    // 2. Input Port match (+18 pts)
    const normIn = (s) => String(s || "").toLowerCase().replace(/\s+/g, "");
    if (normIn(newSpec.inputPort) && normIn(newSpec.inputPort) === normIn(item.inputPort)) {
      score += 18;
      reasons.push(`Đầu vào ${item.inputPort}`);
    } else if (normIn(newSpec.inputPort).includes("type-c") && normIn(item.inputPort).includes("type-c")) {
      score += 16;
      reasons.push(`Đầu vào USB-C`);
    } else if (normIn(newSpec.inputPort).includes("hdmi") && normIn(item.inputPort).includes("hdmi")) {
      score += 14;
    } else if (normIn(newSpec.inputPort) !== "tiêuchuẩn" && normIn(item.inputPort) !== "—") {
      // Different input port (e.g. USB-C vs USB-A or HDMI) -> penalize
      score -= 12;
    }

    // 3. Normalized Output Capabilities match (+22 pts)
    const newCaps = extractOutputCapabilities(newSpec.outputPorts, newSpec.speedAndPower);
    const itemCaps = extractOutputCapabilities(item.outputPorts, item.speedAndPower, item.name);
    if (newCaps.size > 0) {
      let hitCaps = 0;
      const hitNames = [];
      newCaps.forEach((c) => {
        if (itemCaps.has(c)) {
          hitCaps++;
          hitNames.push(c);
        }
      });
      const capRatio = hitCaps / Math.max(newCaps.size, itemCaps.size || 1);
      const recallRatio = hitCaps / newCaps.size;
      const capPts = Math.round((recallRatio * 0.65 + capRatio * 0.35) * 22);
      score += capPts;
      if (hitNames.length) {
        reasons.push(`Cổng ra: ${hitNames.join(" + ")}`);
      }
    }

    // 4. Port Count similarity for Hubs (+12 pts)
    if (newSpec.portCount > 1 || item.portCount > 1) {
      const diffPorts = Math.abs((newSpec.portCount || 1) - (item.portCount || 1));
      if (diffPorts === 0 && newSpec.portCount > 1) {
        score += 12;
        reasons.push(`Đúng cấu hình ${item.portCount} in 1`);
      } else if (diffPorts === 1) {
        score += 7;
        reasons.push(`Gần cấu hình (${item.portCount} in 1)`);
      } else if (diffPorts === 2) {
        score += 3;
      }
    }

    // 5. Resolution / Standard / PD match (+6 pts)
    if (newSpec.resolution !== "—" && item.resolution !== "—") {
      const nr = newSpec.resolution.slice(0, 2);
      if (item.resolution.includes(nr)) {
        score += 6;
        reasons.push(`Chuẩn ${nr}`);
      }
    }

    // 6. Cable Length or Same Brand bonus (+4 pts)
    if (newSpec.brand && newSpec.brand !== "Khác" && newSpec.brand.toLowerCase() === String(item.brand || "").toLowerCase()) {
      score += 4;
      reasons.push(`Cùng hãng ${item.brand}`);
    } else if (newSpec.cableLength !== "—" && newSpec.cableLength === item.cableLength) {
      score += 4;
    }

    if (isExactModel) {
      score = 100;
    } else {
      score = Math.max(0, Math.min(96, Math.round(score)));
    }

    return { score, reasons, isExactModel };
  }

  function evaluateSupplierNewProduct() {
    const nameInp = document.getElementById("pkknNewProdName");
    const specsInp = document.getElementById("pkknNewProdSpecs");
    const costInp = document.getElementById("pkknNewProdCost");
    const sellInp = document.getElementById("pkknNewProdSell");
    const box = document.getElementById("pkknEvalResultBox");
    if (!box) return;

    const newName = (nameInp?.value || "").trim();
    const newSpecsText = (specsInp?.value || "").trim();
    const newCost = parseVndNumberInput(costInp?.value);
    const newSell = parseVndNumberInput(sellInp?.value);

    if (!newName && !newSpecsText) {
      showToast("Vui lòng nhập Tên Sản phẩm mới và Thông số kỹ thuật NCC để đánh giá.", true);
      nameInp?.focus();
      return;
    }

    const items = state.pkknSpecs.data?.items || [];
    if (!items.length) {
      showToast("Đang tải dữ liệu bảng thông số, vui lòng thử lại sau giây lát.", true);
      return;
    }

    const parsedNew = parseSpecsFromTextClient(newName, newSpecsText);
    const newGp = (newSell > 0 && newCost > 0) ? (newSell - newCost) : 0;
    const newGmPct = (newSell > 0 && newCost > 0) ? ((newGp / newSell) * 100) : 0;
    const newMarkupPct = (newCost > 0 && newSell > 0) ? ((newGp / newCost) * 100) : 0;

    // Score all 641 Master SKUs (both in-stock and out-of-stock) to detect exact matches and comparable peers
    const scoredAll = items.map((it) => {
      const sim = computeSimilarityScore(parsedNew, newCost, newSell, it);
      return { item: it, score: sim.score, reasons: sim.reasons, isExactModel: sim.isExactModel };
    }).sort((a, b) => (Number(b.isExactModel) - Number(a.isExactModel)) || (b.score - a.score) || (b.item.invQty - a.item.invQty) || (b.item.s30d - a.item.s30d));

    const exactMatches = scoredAll.filter((x) => x.isExactModel);
    const inStockComparable = scoredAll.filter((x) => !x.isExactModel && (x.item.invQty > 0) && x.score >= 52).slice(0, 6);
    const fallbackInStock = scoredAll.filter((x) => !x.isExactModel && (x.item.invQty > 0) && x.score >= 35).slice(0, 5);
    const peerList = inStockComparable.length ? inStockComparable : fallbackInStock;
    const activePeers = [...exactMatches, ...peerList].slice(0, 7);

    // Highlight matched SKUs in the main table below
    state.pkknSpecs.matchedSkus = new Set(activePeers.map((x) => x.item.sku));

    // Calculate Peer Benchmarks from IN-STOCK peers (or include exact match if priced)
    const benchmarkSource = (inStockComparable.length ? inStockComparable : activePeers)
      .map((x) => x.item)
      .filter((it) => it.costPrice > 0 && it.sellingPrice > 0);
    const pricedPeers = benchmarkSource;
    const avgPeerCost = pricedPeers.length
      ? Math.round(pricedPeers.reduce((s, it) => s + it.costPrice, 0) / pricedPeers.length)
      : 0;
    const avgPeerSell = pricedPeers.length
      ? Math.round(pricedPeers.reduce((s, it) => s + it.sellingPrice, 0) / pricedPeers.length)
      : 0;
    const avgPeerGm = pricedPeers.length
      ? Number((pricedPeers.reduce((s, it) => s + it.gmPct, 0) / pricedPeers.length).toFixed(1))
      : 32.0;
    const inStockPeersOnly = (inStockComparable.length ? inStockComparable : fallbackInStock).map((x) => x.item);
    const totalPeerInv = inStockPeersOnly.reduce((s, it) => s + (it.invQty || 0), 0);
    const totalPeerS30d = inStockPeersOnly.reduce((s, it) => s + (it.s30d || 0), 0);
    const peerStockDays = totalPeerS30d > 0 ? Math.round((totalPeerInv / totalPeerS30d) * 30) : 999;

    const costDiffPct = (avgPeerCost > 0 && newCost > 0) ? (((newCost - avgPeerCost) / avgPeerCost) * 100) : 0;
    const sellDiffPct = (avgPeerSell > 0 && newSell > 0) ? (((newSell - avgPeerSell) / avgPeerSell) * 100) : 0;
    const gmDiffPt = (newSell > 0 && newCost > 0) ? (newGmPct - avgPeerGm) : 0;

    // Decision scoring (0 - 100) & Verdict classification
    let fitScore = 70;
    const evalNotes = [];

    // 0. Exact SKU Already Exists in Master Product (In-Stock vs Out-of-Stock Check)
    if (exactMatches.length > 0) {
      const ex = exactMatches[0].item;
      if (ex.invQty > 0) {
        evalNotes.push(
          `🎯 <strong>PHÁT HIỆN TRÙNG ĐÚNG MÃ ĐANG CÓ TỒN KHO TẠI PHONG VŨ (Độ khớp 100%):</strong> Sản phẩm này chính là SKU <a href="${esc(ex.pvUrl)}" target="_blank" rel="noopener noreferrer" class="pc-tgdd-link"><strong>[${esc(ex.sku)}] ${esc(ex.name)}</strong> ↗</a> — Hiện đang <strong>CÒN TỒN KHO: ${fmtInt(ex.invQty)} sp</strong> (Bán 30D: <strong>${fmtInt(ex.s30d)} sp</strong> ~ ${Math.round(ex.stockDays || 0)} ngày tồn) • <strong>Giá nhập (WCOGS): ${fmtVndFull(ex.costPrice)}</strong> • <strong>Giá bán PV: ${fmtVndFull(ex.sellingPrice)}</strong> (GM <strong>${ex.gmPct.toFixed(1)}%</strong>).`
        );
      } else {
        fitScore += 6;
        evalNotes.push(
          `⚠️ <strong>PHÁT HIỆN ĐÃ CÓ MÃ TRÊN HỆ THỐNG PHONG VŨ NHƯNG ĐANG HẾT TỒN KHO (Tồn = 0):</strong> Sản phẩm này đã được tạo mã SKU <a href="${esc(ex.pvUrl)}" target="_blank" rel="noopener noreferrer" class="pc-tgdd-link"><strong>[${esc(ex.sku)}] ${esc(ex.name)}</strong> ↗</a> (Trạng thái mua: <strong>${esc(ex.status)}</strong>, Range: <strong>${esc(ex.range || "No")}</strong>) — <strong>Giá nhập lịch sử (WCOGS/Last Purchase): ${ex.costPrice > 0 ? fmtVndFull(ex.costPrice) : "Chưa có"}</strong> • <strong>Giá bán niêm yết PV: ${ex.sellingPrice > 0 ? fmtVndFull(ex.sellingPrice) : "Chưa có"}</strong> (GM lịch sử: <strong>${ex.gmPct.toFixed(1)}%</strong>). <em>Không cần tạo mã SKU mới khi nhập lại hàng (Re-order)!</em>`
        );
      }
      if (newCost > 0 && ex.costPrice > 0) {
        const diffEx = newCost - ex.costPrice;
        const diffExPct = (diffEx / ex.costPrice) * 100;
        if (diffEx < -1000) {
          fitScore += 12;
          evalNotes.push(`✅ <strong>Giá chào mới của NCC tốt hơn giá nhập cũ trên hệ thống:</strong> Thấp hơn <strong>${fmtVndFull(Math.abs(diffEx))} (${diffExPct.toFixed(1)}%)</strong> so với giá vốn SKU [${esc(ex.sku)}] (${fmtVndFull(ex.costPrice)}).`);
        } else if (diffEx > 1000) {
          fitScore -= 18;
          evalNotes.push(`🚨 <strong>Giá chào của NCC cao hơn giá vốn của chính mã này trên hệ thống:</strong> Cao hơn <strong>+${fmtVndFull(diffEx)} (+${diffExPct.toFixed(1)}%)</strong> so với SKU [${esc(ex.sku)}] (${fmtVndFull(ex.costPrice)}). Yêu cầu NCC giảm về tối đa <strong>${fmtVndFull(ex.costPrice)}</strong>.`);
        }
      }
    }

    if (newCost > 0 && newSell > 0) {
      // 1. Margin Evaluation
      if (newGmPct >= avgPeerGm + 2 && newGmPct >= 28) {
        fitScore += 14;
        evalNotes.push(`✅ <strong>Biên lợi nhuận gộp rất tốt (${newGmPct.toFixed(1)}% | Markup +${newMarkupPct.toFixed(0)}%):</strong> Cao hơn mức trung bình phân khúc tại Phong Vũ (${avgPeerGm.toFixed(1)}%) là <strong>+${gmDiffPt.toFixed(1)} điểm %</strong> (Lãi gộp ${fmtVndFull(newGp)}/sp).`);
      } else if (newGmPct >= 22) {
        fitScore += 4;
        evalNotes.push(`⚖️ <strong>Biên lợi nhuận đạt chuẩn (${newGmPct.toFixed(1)}%):</strong> Tương đương mặt bằng nhóm ${parsedNew.productGroup} hiện tại (${avgPeerGm.toFixed(1)}%).`);
      } else {
        fitScore -= 22;
        evalNotes.push(`⚠️ <strong>Biên lợi nhuận thấp (${newGmPct.toFixed(1)}%):</strong> Thấp hơn trung bình nhóm đang kinh doanh (${avgPeerGm.toFixed(1)}%). Cần đàm phán giảm Giá nhập NCC xuống khoảng <strong>${fmtVndFull(Math.round(newSell * (1 - avgPeerGm / 100)))}</strong> để đạt chuẩn GM%.`);
      }

      // 2. Cost Price Competitiveness vs Existing SKUs
      if (avgPeerCost > 0) {
        if (costDiffPct <= -5) {
          fitScore += 10;
          evalNotes.push(`✅ <strong>Giá nhập NCC cạnh tranh (${fmtVndFull(newCost)}):</strong> Thấp hơn ${Math.abs(costDiffPct).toFixed(1)}% so với giá vốn TB các mã tương đương đang tồn kho (${fmtVndFull(avgPeerCost)}).`);
        } else if (costDiffPct <= 10) {
          evalNotes.push(`⚖️ <strong>Giá nhập NCC ở mức hợp lý (${fmtVndFull(newCost)}):</strong> Chênh lệch ${costDiffPct >= 0 ? "+" : ""}${costDiffPct.toFixed(1)}% so với giá vốn TB các SKU tương đồng (${fmtVndFull(avgPeerCost)}).`);
        } else {
          fitScore -= 14;
          evalNotes.push(`⚠️ <strong>Giá nhập NCC cao hơn mặt bằng (+${costDiffPct.toFixed(1)}%):</strong> Giá chào ${fmtVndFull(newCost)} cao hơn đáng kể so với giá vốn TB nhóm tương đương (${fmtVndFull(avgPeerCost)}).`);
        }
      }

      // 3. Selling Price Competitiveness
      if (avgPeerSell > 0) {
        if (sellDiffPct <= 5) {
          fitScore += 6;
          evalNotes.push(`✅ <strong>Giá bán dự kiến dễ ra hàng (${fmtVndFull(newSell)}):</strong> ${sellDiffPct <= 0 ? `Rẻ hơn ${Math.abs(sellDiffPct).toFixed(1)}%` : "Tương đương"} so với giá bán lẻ TB các mã cùng cấu hình (${fmtVndFull(avgPeerSell)}).`);
        } else if (sellDiffPct > 15) {
          fitScore -= 10;
          evalNotes.push(`⚠️ <strong>Giá bán dự kiến khá cao (${fmtVndFull(newSell)}):</strong> Cao hơn +${sellDiffPct.toFixed(1)}% so với các SKU cùng phân khúc (${fmtVndFull(avgPeerSell)}), có thể khó cạnh tranh nếu không có tính năng vượt trội.`);
        }
      }
    } else {
      evalNotes.push(`💡 Bạn có thể nhập thêm <strong>Giá nhập NCC</strong> và <strong>Giá bán dự kiến</strong> để hệ thống chấm điểm Biên lợi nhuận (GM%) & đề xuất mức giá đàm phán tối ưu.`);
    }

    // 4. Assortment & Inventory Health Assessment
    if (totalPeerS30d >= 60 && peerStockDays <= 75) {
      fitScore += 8;
      evalNotes.push(`🔥 <strong>Phân khúc có sức bán rất tốt:</strong> ${activePeers.length} mã tương đương đang bán <strong>${fmtInt(totalPeerS30d)} sp / 30 ngày</strong> (Tồn ${fmtInt(totalPeerInv)} sp ~ ${peerStockDays} ngày bán). Phù hợp nhập bổ sung nguồn hàng.`);
    } else if (peerStockDays > 150 && totalPeerInv > 80) {
      fitScore -= 12;
      evalNotes.push(`📦 <strong>Lưu ý tồn kho phân khúc:</strong> Các mã tương đương đang tồn <strong>${fmtInt(totalPeerInv)} sp</strong> trong khi sức bán 30D là ${fmtInt(totalPeerS30d)} sp (~${peerStockDays} ngày tồn). Chỉ nên nhập số lượng test nhỏ (MOQ thấp) hoặc yêu cầu NCC hỗ trợ công nợ/đổi trả.`);
    } else {
      evalNotes.push(`📊 <strong>Sức mua phân khúc ổn định:</strong> Nhóm ${activePeers.length} SKU tương đương đang tồn <strong>${fmtInt(totalPeerInv)} sp</strong>, bán <strong>${fmtInt(totalPeerS30d)} sp / 30 ngày</strong>.`);
    }

    fitScore = Math.max(15, Math.min(98, Math.round(fitScore)));

    let verdictCls = "verdict-good";
    let verdictBadge = "✅ ĐÁNH GIÁ: PHÙ HỢP NHẬP KINH DOANH";
    let verdictAction = "Biên lợi nhuận và cấu hình kỹ thuật cạnh tranh tốt so với danh mục Phụ kiện kết nối hiện hữu.";
    if (fitScore < 55 || (newSell > 0 && newCost > 0 && newGmPct < 18)) {
      verdictCls = "verdict-bad";
      verdictBadge = "🚨 ĐÁNH GIÁ: CHƯA PHÙ HỢP — CẦN ĐÀM PHÁN LẠI GIÁ NHẬP";
      verdictAction = "Biên lợi nhuận thấp hoặc giá nhập NCC cao hơn các mã tương đương đang có sẵn tồn kho tại Phong Vũ.";
    } else if (fitScore < 72) {
      verdictCls = "verdict-warn";
      verdictBadge = "⚖️ ĐÁNH GIÁ: CÂN NHẮC / ĐÀM PHÁN THÊM VỚI NCC";
      verdictAction = "Thông số phù hợp nhưng nên thương lượng giảm thêm 5%–10% giá nhập hoặc nhập test số lượng nhỏ.";
    }

    box.classList.remove("hidden");
    box.innerHTML = `
      <div class="pkkn-verdict-banner ${verdictCls}">
        <div class="pkkn-verdict-main">
          <div class="pkkn-verdict-title">
            <span>${verdictBadge}</span>
            <span class="badge-blue mono">${esc(parsedNew.productGroup)}</span>
          </div>
          <div class="pkkn-verdict-sub">
            <strong>${esc(newName || "Sản phẩm NCC chào hàng")}</strong> — ${esc(verdictAction)}
          </div>
        </div>
        <div class="pkkn-verdict-score-box">
          <span style="font-size:10px;color:var(--text-muted);font-weight:700">ĐIỂM PHÙ HỢP</span>
          <span class="pkkn-score-num">${fitScore}/100</span>
        </div>
      </div>

      <div class="pkkn-eval-metrics-grid">
        <div class="pkkn-eval-card">
          <span class="inv-kpi-lbl">Thông số kỹ thuật bóc tách từ NCC</span>
          <div style="font-size:12px;font-weight:700;color:var(--text-main)">${esc(parsedNew.inputPort)} → ${esc(parsedNew.outputPorts)}</div>
          <div class="inv-kpi-sub mono">${esc(parsedNew.resolution !== "—" ? parsedNew.resolution : parsedNew.speedAndPower)} • Dài: ${esc(parsedNew.cableLength)}</div>
        </div>
        <div class="pkkn-eval-card">
          <span class="inv-kpi-lbl">Giá nhập NCC vs TB Đang Kinh Doanh</span>
          <div class="inv-kpi-val mono" style="font-size:1.15rem">${newCost > 0 ? esc(fmtVndFull(newCost)) : "Chưa nhập"}</div>
          <div class="inv-kpi-sub mono ${costDiffPct <= 0 ? "pos" : "neg"}">
            TB PV: ${avgPeerCost > 0 ? esc(fmtVndFull(avgPeerCost)) : "—"} ${newCost > 0 && avgPeerCost > 0 ? `(${costDiffPct >= 0 ? "+" : ""}${costDiffPct.toFixed(1)}%)` : ""}
          </div>
        </div>
        <div class="pkkn-eval-card">
          <span class="inv-kpi-lbl">Giá bán dự kiến vs TB Đang Kinh Doanh</span>
          <div class="inv-kpi-val mono" style="font-size:1.15rem">${newSell > 0 ? esc(fmtVndFull(newSell)) : "Chưa nhập"}</div>
          <div class="inv-kpi-sub mono ${sellDiffPct <= 5 ? "pos" : "warn"}">
            TB PV: ${avgPeerSell > 0 ? esc(fmtVndFull(avgPeerSell)) : "—"} ${newSell > 0 && avgPeerSell > 0 ? `(${sellDiffPct >= 0 ? "+" : ""}${sellDiffPct.toFixed(1)}%)` : ""}
          </div>
        </div>
        <div class="pkkn-eval-card">
          <span class="inv-kpi-lbl">Lãi gộp (GP) &amp; Biên GM% Dự Kiến</span>
          <div class="inv-kpi-val mono" style="font-size:1.15rem;color:${newGmPct >= avgPeerGm ? "#12D37A" : "#F59E0B"}">
            ${newSell > 0 && newCost > 0 ? `${newGmPct.toFixed(1)}% (${esc(fmtCompactVnd(newGp))})` : "—"}
          </div>
          <div class="inv-kpi-sub mono">
            Chuẩn phân khúc PV: <strong>${avgPeerGm.toFixed(1)}%</strong> • Markup: ${newMarkupPct > 0 ? `+${newMarkupPct.toFixed(1)}%` : "—"}
          </div>
        </div>
      </div>

      <div>
        <div style="font-size:12px;font-weight:700;margin-bottom:6px;color:var(--text-main)">📌 Phân tích chi tiết &amp; Khuyến nghị nhập hàng:</div>
        <ul class="pkkn-eval-reasons">
          ${evalNotes.map((n) => `<li>${n}</li>`).join("")}
        </ul>
      </div>

      <div>
        <div style="font-size:12px;font-weight:700;margin-bottom:6px;color:var(--text-main)">
          🔍 Top ${activePeers.length} SKU Phong Vũ đang kinh doanh có thông số gần nhất (Đã tô xanh trong bảng bên dưới):
        </div>
        <div class="table-wrap">
          <table class="dark-table" style="font-size:11.5px">
            <thead>
              <tr>
                <th>Độ khớp</th>
                <th>SKU &amp; Tên sản phẩm đang KD tại Phong Vũ</th>
                <th>Thông số kỹ thuật (Đầu vào → Đầu ra • Chuẩn)</th>
                <th class="num">Giá nhập PV</th>
                <th class="num">Giá bán PV</th>
                <th class="num">GM% (Lãi gộp)</th>
                <th class="num">Tồn / Bán 30D</th>
              </tr>
            </thead>
            <tbody>
              ${activePeers.map(({ item, score, reasons, isExactModel }) => {
                const cDiff = newCost > 0 && item.costPrice > 0 ? newCost - item.costPrice : 0;
                const sDiff = newSell > 0 && item.sellingPrice > 0 ? newSell - item.sellingPrice : 0;
                return `
                  <tr class="${isExactModel ? "pkkn-row-matched-highlight" : ""}">
                    <td class="mono">
                      <span class="inv-badge ${isExactModel ? "bad-normal" : score >= 75 ? "listing-active" : "other"}">${isExactModel ? "🎯 100% (Trùng mã)" : `${score}%`}</span>
                      ${reasons && reasons.length ? `<div class="muted" style="font-size:9.5px;margin-top:3px;white-space:normal;max-width:140px">${esc(reasons.slice(0, 2).join(" • "))}</div>` : ""}
                    </td>
                    <td style="white-space:normal;min-width:220px">
                      <a href="${esc(item.pvUrl)}" target="_blank" rel="noopener noreferrer" class="pc-tgdd-link">${esc(item.sku)} ↗</a>
                      <span class="inv-badge other">${esc(item.brand)}</span>
                      <div style="margin-top:2px;color:var(--text-secondary)">${esc(item.name)}</div>
                    </td>
                    <td style="white-space:normal;min-width:210px">
                      <div><strong style="color:#38BDF8">${esc(item.inputPort)}</strong> → <strong style="color:#6EE7B7">${esc(item.outputPorts)}</strong></div>
                      <div class="muted" style="font-size:10.5px">${esc(item.resolution !== "—" ? item.resolution : "")} ${esc(item.speedAndPower)} • Dài: ${esc(item.cableLength)}</div>
                    </td>
                    <td class="num mono">
                      <div><strong>${esc(fmtVndFull(item.costPrice))}</strong></div>
                      ${newCost > 0 && item.costPrice > 0
                        ? `<div style="font-size:10px" class="${cDiff <= 0 ? "pc-diff-neg" : "pc-diff-pos"}">NCC ${cDiff >= 0 ? "+" : ""}${esc(fmtCompactVnd(cDiff))}</div>`
                        : ""}
                    </td>
                    <td class="num mono">
                      <div><strong>${esc(fmtVndFull(item.sellingPrice))}</strong></div>
                      ${newSell > 0 && item.sellingPrice > 0
                        ? `<div style="font-size:10px" class="${sDiff <= 0 ? "pc-diff-neg" : "pc-diff-pos"}">NCC ${sDiff >= 0 ? "+" : ""}${esc(fmtCompactVnd(sDiff))}</div>`
                        : ""}
                    </td>
                    <td class="num mono">
                      <strong style="color:${item.gmPct >= 30 ? "#12D37A" : "#38BDF8"}">${item.gmPct.toFixed(1)}%</strong>
                      <div class="muted" style="font-size:10px">+${esc(fmtCompactVnd(item.gpVnd))}</div>
                    </td>
                    <td class="num mono">
                      ${item.invQty > 0
                        ? `<div style="color:#00E5FF"><strong>${fmtInt(item.invQty)}</strong> tồn</div>`
                        : `<div style="color:#F43F5E"><strong>HẾT TỒN (0)</strong></div>`}
                      <div style="color:#12D37A;font-size:10.5px">${fmtInt(item.s30d)} / 30D</div>
                    </td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    renderPkknSpecsView();
  }

  function renderPkknSpecsView() {
    const pk = state.pkknSpecs;
    if (!pk.loaded && !pk.loading) {
      ensurePkknSpecsLoaded();
      return;
    }
    const data = pk.data;
    if (!data || !Array.isArray(data.items)) return;

    const allItems = data.items;
    const inStockTotal = allItems.filter((x) => x.invQty > 0).length;
    const oosTotal = allItems.length - inStockTotal;
    const stockSel = document.getElementById("pkknFilterStockMode");
    if (stockSel && stockSel.options.length >= 3) {
      stockSel.options[0].textContent = `📦 Đang có tồn kho (${fmtInt(inStockTotal)} SKU)`;
      stockSel.options[1].textContent = `🗂️ Toàn bộ Master (${fmtInt(allItems.length)} SKU — Cả hết tồn)`;
      stockSel.options[2].textContent = `⚠️ Đã có mã PV nhưng Hết tồn (${fmtInt(oosTotal)} SKU)`;
      stockSel.value = pk.stockMode || "in_stock";
    }

    const q = (pk.search || "").trim().toLowerCase();

    const filtered = allItems.filter((it) => {
      const isMatchedFromEval = pk.matchedSkus && pk.matchedSkus.has(it.sku);
      if (!isMatchedFromEval && !q) {
        if (pk.stockMode === "in_stock" && !(it.invQty > 0)) return false;
        if (pk.stockMode === "out_of_stock" && it.invQty > 0) return false;
      } else if (q && pk.stockMode === "out_of_stock" && it.invQty > 0) {
        return false;
      }
      if (pk.group && it.productGroup !== pk.group) return false;
      if (pk.brand && it.brand !== pk.brand) return false;
      if (pk.inputPort && it.inputPort !== pk.inputPort) return false;
      if (pk.resolution && it.resolution !== pk.resolution) return false;
      if (q) {
        const hay = `${it.sku} ${it.name} ${it.brand} ${it.model} ${it.productGroup} ${it.inputPort} ${it.outputPorts} ${it.resolution} ${it.speedAndPower} ${it.cableLength} ${it.deepSpecs}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = pk.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      // Float matched SKUs from Supplier Evaluator to the top of the table
      if (pk.matchedSkus && pk.matchedSkus.size > 0) {
        const am = pk.matchedSkus.has(a.sku) ? 1 : 0;
        const bm = pk.matchedSkus.has(b.sku) ? 1 : 0;
        if (am !== bm) return bm - am;
      }
      const col = pk.sortCol;
      if (col === "name" || col === "brand" || col === "productGroup" || col === "model") {
        return dir * String(a[col] || "").localeCompare(String(b[col] || ""));
      }
      return dir * ((Number(a[col]) || 0) - (Number(b[col]) || 0));
    });

    // Update 4 KPI Cards
    const totInvQty = filtered.reduce((s, x) => s + (x.invQty || 0), 0);
    const totInvVal = filtered.reduce((s, x) => s + (x.invVal || 0), 0);
    const totS30d = filtered.reduce((s, x) => s + (x.s30d || 0), 0);
    const totS90d = filtered.reduce((s, x) => s + (x.s90d || 0), 0);
    const priced = filtered.filter((x) => x.costPrice > 0 && x.sellingPrice > 0);
    const avgCost = priced.length ? Math.round(priced.reduce((s, x) => s + x.costPrice, 0) / priced.length) : 0;
    const avgSell = priced.length ? Math.round(priced.reduce((s, x) => s + x.sellingPrice, 0) / priced.length) : 0;
    const avgGm = priced.length ? (priced.reduce((s, x) => s + x.gmPct, 0) / priced.length) : 0;
    const avgMarkup = priced.length ? (priced.reduce((s, x) => s + x.markupPct, 0) / priced.length) : 0;
    const grpSet = new Set(filtered.map((x) => x.productGroup));
    const brSet = new Set(filtered.map((x) => x.brand));
    const avgStockDays = totS30d > 0 ? Math.round((totInvQty / totS30d) * 30) : 0;

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt("pkknKpiSkuCount", `${fmtInt(filtered.length)} / ${fmtInt(allItems.length)} SKU`);
    setTxt("pkknKpiSkuSub", `${grpSet.size} nhóm kỹ thuật • ${brSet.size} thương hiệu`);
    setTxt("pkknKpiInvQty", `${fmtInt(totInvQty)} sản phẩm`);
    setTxt("pkknKpiInvVal", `Giá trị tồn: ${fmtCompactVnd(totInvVal)} (${fmtVndFull(totInvVal)})`);
    setTxt("pkknKpiAvgGm", `${avgGm.toFixed(1)}% (Markup +${avgMarkup.toFixed(0)}%)`);
    setTxt("pkknKpiAvgGmSub", `Giá nhập TB: ${fmtCompactVnd(avgCost)} → Giá bán TB: ${fmtCompactVnd(avgSell)}`);
    setTxt("pkknKpiSales30d", `${fmtInt(totS30d)} sp / 30D`);
    setTxt("pkknKpiSales90d", `90D: ${fmtInt(totS90d)} sp • Stock Days TB: ~${fmtInt(avgStockDays)} ngày`);
    setTxt("pkknTableBadge", `${fmtInt(filtered.length)} SKU CÓ TỒN`);

    // Active Chips & Insight
    const chipsEl = document.getElementById("pkknActiveChips");
    if (chipsEl) {
      const chips = ["Subcat: NH11-01-04-Phụ kiện kết nối", "Trạng thái: Có tồn kho (>0)"];
      if (pk.group) chips.push(`Nhóm: ${pk.group}`);
      if (pk.brand) chips.push(`Hãng: ${pk.brand}`);
      if (pk.inputPort) chips.push(`Đầu vào: ${pk.inputPort}`);
      if (pk.resolution) chips.push(`Độ phân giải: ${pk.resolution}`);
      if (pk.search) chips.push(`Tìm: "${pk.search}"`);
      chipsEl.innerHTML = chips.map((c) => `<span class="chip">${esc(c)}</span>`).join("");
    }
    const insightEl = document.getElementById("pkknInsightText");
    if (insightEl) {
      insightEl.innerHTML = `Cập nhật Deepsearch: <strong class="mono">${esc(data.meta?.updatedAt || "—")}</strong> • Giá bán ưu tiên <strong>Giá KM mới (Bao_cao_quan_ly_gia)</strong> • Giá nhập lấy theo <strong>WCOGS / Giá mua gần nhất</strong>`;
    }

    // Render Table Header
    const thead = document.getElementById("pkknTableHead");
    const tbody = document.getElementById("pkknTableBody");
    const cols = [
      { key: "name", label: "SKU • Thương hiệu • Tên sản phẩm & Model", cls: "pkkn-col-prod" },
      { key: "productGroup", label: "Nhóm SP & Kết nối (Đầu vào → Đầu ra)", cls: "pkkn-col-ports" },
      { key: "resolution", label: "Thông số kỹ thuật (Chuẩn • Tốc độ/PD • Dài)", cls: "pkkn-col-tech" },
      { key: "deepSpecs", label: "Chi tiết Deepsearch & Chất liệu / Bảo hành", cls: "pkkn-col-deep" },
      { key: "costPrice", label: "Giá Nhập (Vốn)", cls: "num" },
      { key: "sellingPrice", label: "Giá Bán PV", cls: "num" },
      { key: "gmPct", label: "Lãi Gộp & GM%", cls: "num" },
      { key: "invQty", label: "Tồn Kho", cls: "num" },
      { key: "s30d", label: "Bán 30D / 90D", cls: "num" },
    ];

    if (thead) {
      thead.innerHTML = `<tr>${cols.map((c) => {
        const arrow = pk.sortCol === c.key ? (pk.sortDir === "asc" ? " ▲" : " ▼") : "";
        return `<th class="${c.cls} sortable" data-pkkn-sort="${c.key}">${esc(c.label)}${arrow}</th>`;
      }).join("")}</tr>`;

      thead.querySelectorAll("th[data-pkkn-sort]").forEach((th) => {
        th.addEventListener("click", () => {
          const k = th.dataset.pkknSort;
          if (pk.sortCol === k) pk.sortDir = pk.sortDir === "asc" ? "desc" : "asc";
          else {
            pk.sortCol = k;
            pk.sortDir = (k === "name" || k === "productGroup") ? "asc" : "desc";
          }
          renderPkknSpecsView();
        });
      });
    }

    if (tbody) {
      if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="${cols.length}" class="muted">Không có SKU Phụ kiện kết nối nào khớp bộ lọc.</td></tr>`;
      } else {
        tbody.innerHTML = filtered.map((it) => {
          const isMatched = pk.matchedSkus && pk.matchedSkus.has(it.sku);
          const hasPromo = it.listedPrice > it.sellingPrice && it.sellingPrice > 0;
          const discPct = hasPromo ? Math.round(((it.listedPrice - it.sellingPrice) / it.listedPrice) * 100) : 0;
          const gmColor = it.gmPct >= 35 ? "#12D37A" : it.gmPct >= 22 ? "#38BDF8" : "#F59E0B";

          return `
            <tr class="${isMatched ? "pkkn-row-matched-highlight" : ""}">
              <td class="pkkn-col-prod">
                <div class="pc-pv-head">
                  <button type="button" class="link-sku-btn" data-pkkn-jump-sku="${esc(it.sku)}" title="Mở Hồ sơ Tra cứu 360° SKU ${esc(it.sku)}">${esc(it.sku)}</button>
                  <span class="inv-badge other">${esc(it.brand)}</span>
                  ${it.model && it.model !== "Tiêu chuẩn" ? `<span class="inv-badge listing-active mono">Model: ${esc(it.model)}</span>` : ""}
                  <span class="inv-badge ${statusBadgeClass(it.status)}">${esc(it.status)}</span>
                </div>
                <div class="pc-pv-name-wrap">
                  <a href="${esc(it.pvUrl)}" target="_blank" rel="noopener noreferrer" class="pc-comp-price-link" title="Mở trang sản phẩm trên PhongVu.vn">
                    <strong>${esc(it.name)}</strong> ↗
                  </a>
                </div>
                <button type="button" class="btn-pkkn-pick" data-pkkn-compare-sku="${esc(it.sku)}" title="Đưa thông số &amp; giá của SKU này lên khung So sánh NCC phía trên để làm mốc tham chiếu">
                  ⚖️ Nạp làm mẫu so sánh NCC
                </button>
              </td>
              <td class="pkkn-col-ports">
                <div style="margin-bottom:4px">
                  <span class="inv-badge normal">${esc(it.productGroup)}</span>
                  ${it.portCount > 1 ? `<span class="inv-badge serial-yes mono">${it.portCount} cổng</span>` : ""}
                </div>
                <div class="pkkn-port-flow">
                  <span class="pkkn-port-in">▸ In: ${esc(it.inputPort)}</span>
                  <span class="pkkn-port-out">▸ Out: ${esc(it.outputPorts)}</span>
                </div>
              </td>
              <td class="pkkn-col-tech">
                ${it.resolution && it.resolution !== "—" ? `<div><strong>Độ phân giải:</strong> <span class="mono" style="color:#38BDF8">${esc(it.resolution)}</span></div>` : ""}
                <div><strong>Tốc độ / PD:</strong> <span>${esc(it.speedAndPower)}</span></div>
                <div><strong>Chiều dài:</strong> <span class="mono">${esc(it.cableLength)}</span></div>
              </td>
              <td class="pkkn-col-deep">
                <div>${esc(it.deepSpecs)}</div>
                <div class="muted" style="margin-top:4px;font-size:10.5px">
                  🛠️ ${esc(it.material)} • 🛡️ BH: <strong>${esc(it.warranty)}</strong>
                </div>
              </td>
              <td class="num mono">
                <div><strong style="color:#FBBF24">${it.costPrice > 0 ? esc(fmtVndFull(it.costPrice)) : "—"}</strong></div>
                ${it.lastPurPrice > 0 && it.lastPurPrice !== it.costPrice
                  ? `<div class="muted" style="font-size:10px">Mua cuối: ${esc(fmtVndFull(it.lastPurPrice))}</div>`
                  : `<div class="muted" style="font-size:10px">WCOGS (Vốn)</div>`}
              </td>
              <td class="num mono">
                <div>
                  <a href="${esc(it.pvUrl)}" target="_blank" rel="noopener noreferrer" class="pc-comp-price-link">
                    <strong>${it.sellingPrice > 0 ? esc(fmtVndFull(it.sellingPrice)) : "—"}</strong> ↗
                  </a>
                </div>
                ${hasPromo ? `<div class="pc-old-price">${esc(fmtVndFull(it.listedPrice))} <span class="pc-disc-tag">-${discPct}%</span></div>` : ""}
                <div class="muted" style="font-size:9.5px">${esc(it.priceSource)}</div>
              </td>
              <td class="num mono">
                <div style="color:${gmColor}"><strong>${it.gmPct.toFixed(1)}%</strong></div>
                <div style="font-size:10.5px;color:var(--text-secondary)">+${esc(fmtCompactVnd(it.gpVnd))}</div>
                <div class="muted" style="font-size:9.5px">Markup +${it.markupPct.toFixed(0)}%</div>
              </td>
              <td class="num mono">
                ${it.invQty > 0
                  ? `<div style="color:#00E5FF"><strong>${fmtInt(it.invQty)}</strong> sp</div>
                     <div class="muted" style="font-size:10px">${esc(fmtCompactVnd(it.invVal))}</div>`
                  : `<div><span class="inv-badge bad-verybad">HẾT TỒN (0)</span></div>
                     <div class="muted" style="font-size:9.5px;margin-top:2px">Đã có mã PV</div>`}
              </td>
              <td class="num mono">
                <div style="color:#12D37A"><strong>${fmtInt(it.s30d)}</strong> / 30D</div>
                <div class="muted" style="font-size:10px">${fmtInt(it.s90d)} / 90D</div>
              </td>
            </tr>`;
        }).join("");

        tbody.querySelectorAll("[data-pkkn-jump-sku]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const sku = btn.dataset.pkknJumpSku;
            if (sku) openCheckPriceSkuModal(sku, "pkknspecs");
          });
        });

        tbody.querySelectorAll("[data-pkkn-compare-sku]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const sku = btn.dataset.pkknCompareSku;
            const item = allItems.find((x) => x.sku === sku);
            if (!item) return;
            const nEl = document.getElementById("pkknNewProdName");
            const sEl = document.getElementById("pkknNewProdSpecs");
            const cEl = document.getElementById("pkknNewProdCost");
            const pEl = document.getElementById("pkknNewProdSell");
            if (nEl) nEl.value = `[NCC Chào] Tương đương ${item.name}`;
            if (sEl) sEl.value = `${item.productGroup} | Đầu vào: ${item.inputPort} -> Đầu ra: ${item.outputPorts} | ${item.resolution !== "—" ? item.resolution + " | " : ""}${item.speedAndPower} | Dài: ${item.cableLength}`;
            if (cEl) cEl.value = item.costPrice > 0 ? item.costPrice.toLocaleString("vi-VN") : "";
            if (pEl) pEl.value = item.sellingPrice > 0 ? item.sellingPrice.toLocaleString("vi-VN") : "";
            evaluateSupplierNewProduct();
            document.getElementById("pkknSupplierEvalPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        });
      }
    }

    pk.lastExport = {
      headers: [
        "SKU", "Tên sản phẩm", "Brand", "Model", "Nhóm sản phẩm", "Số cổng", "Đầu vào (Input)",
        "Đầu ra (Output)", "Độ phân giải", "Tốc độ / Công suất PD", "Chiều dài", "Chất liệu",
        "Bảo hành", "Thông số Deepsearch", "Giá nhập (WCOGS)", "Giá mua gần nhất", "Giá bán PV",
        "Giá niêm yết", "Nguồn giá", "Lãi gộp (VND)", "GM (%)", "Markup (%)", "Tồn kho (QTY)",
        "Giá trị tồn (VND)", "Bán 7D", "Bán 30D", "Bán 90D", "Bán 180D", "Link Phong Vũ",
      ],
      rows: filtered.map((it) => [
        it.sku, it.name, it.brand, it.model, it.productGroup, it.portCount, it.inputPort,
        it.outputPorts, it.resolution, it.speedAndPower, it.cableLength, it.material,
        it.warranty, it.deepSpecs, it.costPrice, it.lastPurPrice, it.sellingPrice,
        it.listedPrice, it.priceSource, it.gpVnd, it.gmPct, it.markupPct, it.invQty,
        it.invVal, it.s7d, it.s30d, it.s90d, it.s180d, it.pvUrl,
      ]),
      filename: `thong_so_phu_kien_ket_noi_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  function bindPkknSpecsEvents() {
    const pk = state.pkknSpecs;
    document.getElementById("pkknFilterStockMode")?.addEventListener("change", (e) => {
      pk.stockMode = e.target.value || "in_stock";
      renderPkknSpecsView();
    });
    document.getElementById("pkknFilterGroup")?.addEventListener("change", (e) => {
      pk.group = e.target.value;
      renderPkknSpecsView();
    });
    document.getElementById("pkknFilterBrand")?.addEventListener("change", (e) => {
      pk.brand = e.target.value;
      renderPkknSpecsView();
    });
    document.getElementById("pkknFilterInputPort")?.addEventListener("change", (e) => {
      pk.inputPort = e.target.value;
      renderPkknSpecsView();
    });
    document.getElementById("pkknFilterResolution")?.addEventListener("change", (e) => {
      pk.resolution = e.target.value;
      renderPkknSpecsView();
    });
    document.getElementById("pkknSearchInput")?.addEventListener("input", (e) => {
      pk.search = e.target.value;
      renderPkknSpecsView();
    });
    document.getElementById("pkknResetFilterBtn")?.addEventListener("click", () => {
      pk.stockMode = "in_stock";
      pk.group = "";
      pk.brand = "";
      pk.inputPort = "";
      pk.resolution = "";
      pk.search = "";
      pk.matchedSkus.clear();
      const sInp = document.getElementById("pkknSearchInput");
      if (sInp) sInp.value = "";
      const stSel = document.getElementById("pkknFilterStockMode");
      if (stSel) stSel.value = "in_stock";
      populatePkknFilters();
      renderPkknSpecsView();
    });
    document.getElementById("pkknRefreshStockBtn")?.addEventListener("click", () => {
      refreshPkknInStockSpecs();
    });
    document.getElementById("pkknExportCsvBtn")?.addEventListener("click", () => {
      const { headers, rows, filename } = pk.lastExport;
      if (rows && rows.length) downloadCsv(headers, rows, filename);
    });

    // Supplier Evaluator Form Events
    const costInp = document.getElementById("pkknNewProdCost");
    const sellInp = document.getElementById("pkknNewProdSell");
    costInp?.addEventListener("blur", () => formatVndInputOnBlur(costInp));
    sellInp?.addEventListener("blur", () => formatVndInputOnBlur(sellInp));

    document.getElementById("pkknRunEvalBtn")?.addEventListener("click", () => {
      evaluateSupplierNewProduct();
    });

    ["pkknNewProdName", "pkknNewProdSpecs", "pkknNewProdCost", "pkknNewProdSell"].forEach((id) => {
      document.getElementById(id)?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          evaluateSupplierNewProduct();
        }
      });
    });

    document.getElementById("pkknFillSampleHubBtn")?.addEventListener("click", () => {
      document.getElementById("pkknNewProdName").value = "Bộ chia Hub USB-C 6 in 1 sang HDMI 4K@60Hz + LAN Gigabit + PD 100W + 3xUSB 3.0";
      document.getElementById("pkknNewProdSpecs").value = "Input: USB Type-C | Output: HDMI 4K@60Hz, RJ45 Gigabit 1000Mbps, USB-C PD 100W, 3xUSB-A 3.0 5Gbps | Vỏ hợp kim nhôm | Dài 15cm | BH 18 tháng";
      document.getElementById("pkknNewProdCost").value = "320.000";
      document.getElementById("pkknNewProdSell").value = "549.000";
      evaluateSupplierNewProduct();
    });

    document.getElementById("pkknFillSampleCableBtn")?.addEventListener("click", () => {
      document.getElementById("pkknNewProdName").value = "Cáp HDMI 2.1 Ultra High Speed 8K@60Hz / 4K@120Hz dài 2m bọc dù";
      document.getElementById("pkknNewProdSpecs").value = "Chuẩn HDMI 2.1 Male to Male, độ phân giải 8K@60Hz / 4K@120Hz, băng thông 48Gbps, hỗ trợ eARC/VRR/HDR, dây bọc dù, đầu hợp kim nhôm, dài 2m, BH 18 tháng";
      document.getElementById("pkknNewProdCost").value = "125.000";
      document.getElementById("pkknNewProdSell").value = "229.000";
      evaluateSupplierNewProduct();
    });

    document.getElementById("pkknClearEvalBtn")?.addEventListener("click", () => {
      ["pkknNewProdName", "pkknNewProdSpecs", "pkknNewProdCost", "pkknNewProdSell"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
      });
      pk.matchedSkus.clear();
      document.getElementById("pkknEvalResultBox")?.classList.add("hidden");
      renderPkknSpecsView();
    });
  }


  function bindLocalScanButton() {
    const runBtn = document.getElementById("pcRunLocalScanBtn");
    if (!runBtn) return;
    runBtn.addEventListener("click", async () => {
      const catKey = state.priceCompare.cat || "ocgn";
      runBtn.disabled = true;
      const origHtml = runBtn.innerHTML;
      runBtn.innerHTML = `<span>⏳ Đang cho 4 Trinh sát quét ${catKey.toUpperCase()}...</span>`;
      try {
        const res = await fetchWithTimeout(`/api/scan-prices?cat=${encodeURIComponent(catKey)}`, { method: "POST" }, 120000);
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.ok || !body.data) {
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        const norm = normalizePriceComparePayload(body.data);
        state.priceCompare.datasets[catKey] = norm;
        state.priceCompare.loadedByCat[catKey] = true;
        state.priceCompare.data = norm;
        state.priceCompare.loaded = true;
        populatePriceCompareFilters();
        renderPriceCompareView();
        document.getElementById("pcScanModal")?.classList.remove("open");
        showToast(`✅ 4 Trinh sát & Wall•E đã quét mới ${catKey.toUpperCase()} thành công!`);
      } catch (err) {
        showToast(`Chỉ chạy quét trực tiếp được khi mở Local server (port 8081): ${err.message}`, true);
      } finally {
        runBtn.disabled = false;
        runBtn.innerHTML = origHtml;
      }
    });

    const cpModal = document.getElementById("cpSkuDetailModal");
    document.getElementById("cpCloseSkuModalBtn")?.addEventListener("click", () => {
      cpModal?.classList.remove("open");
      cpModal?.setAttribute("aria-hidden", "true");
    });
    cpModal?.addEventListener("click", (e) => {
      if (e.target === cpModal) {
        cpModal.classList.remove("open");
        cpModal.setAttribute("aria-hidden", "true");
      }
    });
  }

  function initCheckPriceApp() {
    applyTheme(state.theme, false);

    document.getElementById("railMenu")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".rail-item[data-view]");
      if (btn) switchView(btn.dataset.view);
    });
    document.getElementById("themeSwitchGroup")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".theme-switch-btn[data-theme-val]");
      if (btn) applyTheme(btn.dataset.themeVal, true);
    });
    document.getElementById("themeToggleRailBtn")?.addEventListener("click", () => {
      applyTheme(state.theme === "light" ? "dark" : "light", true);
    });

    bindPriceCompareEvents();
    bindPkknSpecsEvents();
    bindLocalScanButton();
    switchView("pricecompare");
  }

  document.addEventListener("DOMContentLoaded", initCheckPriceApp);
})();
