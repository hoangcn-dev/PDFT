import * as pdfjsLib from "./pdfjs/pdf.min.mjs";

globalThis.pdfjsLib = pdfjsLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./pdfjs/pdf.worker.min.mjs", import.meta.url).href;
const { EventBus, PDFLinkService, PDFFindController, PDFViewer } = await import("./pdfjs/pdf_viewer.mjs");

const $ = (id) => document.getElementById(id);
const Native = window.Android || null;

// ---------- Lưu cài đặt ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const settings = {
  lang: store.get("lang", "vi"),
  auto: store.get("auto", true),
  night: store.get("night", false),
  mode: store.get("mode", "compact"), // "compact" = bong bóng trên chữ, "full" = bảng dưới
};

// ---------- Viewer ----------
const container = $("viewerContainer");
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({ eventBus, linkService });
const pdfViewer = new PDFViewer({
  container,
  eventBus,
  linkService,
  findController,
  removePageBorders: true,
  maxCanvasPixels: 16777216,
});
linkService.setViewer(pdfViewer);

let pdfDoc = null;
let currentName = "";
let docKey = "";
let fitMode = true; // true = tự vừa chiều ngang màn hình (kể cả khi xoay)

eventBus.on("pagesinit", () => {
  pdfViewer.currentScaleValue = "page-width";
  const saved = store.get("page:" + docKey, 1);
  if (saved > 1 && saved <= pdfViewer.pagesCount) pdfViewer.currentPageNumber = saved;
});
eventBus.on("pagechanging", (e) => {
  $("pageInput").value = e.pageNumber;
  if (docKey) store.set("page:" + docKey, e.pageNumber);
});

async function loadDocument(name, nonce) {
  showLoading("Đang mở…");
  try {
    if (pdfDoc) { await pdfDoc.destroy(); pdfDoc = null; }
    const res = await fetch("/doc.pdf?t=" + encodeURIComponent(nonce || Date.now()));
    if (!res.ok) throw new Error("Không đọc được file");
    const data = new Uint8Array(await res.arrayBuffer());
    const task = pdfjsLib.getDocument({
      data,
      cMapUrl: "./pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "./pdfjs/standard_fonts/",
      isEvalSupported: false,
    });
    task.onPassword = (cb, reason) => {
      const pw = prompt(reason === 2 ? "Sai mật khẩu, nhập lại:" : "File có mật khẩu, nhập mật khẩu:");
      if (pw === null) { task.destroy(); return; }
      cb(pw);
    };
    task.onProgress = ({ loaded, total }) => {
      if (total) $("loadingText").textContent = `Đang mở… ${Math.round((loaded / total) * 100)}%`;
    };
    pdfDoc = await task.promise;
    docKey = (name || "doc") + ":" + pdfDoc.numPages;
    fitMode = true;
    pdfViewer.setDocument(pdfDoc);
    linkService.setDocument(pdfDoc, null);
    currentName = name || "PDF";
    $("title").textContent = currentName;
    $("pageCount").textContent = "/ " + pdfDoc.numPages;
    $("pageInput").max = pdfDoc.numPages;
    closeLibrary();
    closeSheet();
    if (!$("searchBar").hidden && $("searchInput").value) setTimeout(() => doFind(""), 300);
  } catch (err) {
    console.error(err);
    toast("Không mở được PDF: " + (err && err.message ? err.message : err));
    if (!pdfDoc) openLibrary();
  } finally {
    hideLoading();
  }
}
window.loadDocument = loadDocument;

function showLoading(t) { $("loadingText").textContent = t; $("loading").hidden = false; }
function hideLoading() { $("loading").hidden = true; }
function toast(msg) { Native ? Native.toast(msg) : console.log(msg); }

// ---------- Xoay màn hình / đổi kích thước ----------
let resizeTimer = 0;
let lastW = window.innerWidth;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!pdfDoc) return;
    const w = window.innerWidth;
    if (w === lastW) return; // chỉ bàn phím bật/tắt
    lastW = w;
    const page = pdfViewer.currentPageNumber;
    if (fitMode) pdfViewer.currentScaleValue = "page-width";
    pdfViewer.currentPageNumber = page;
  }, 150);
});

// ---------- Thu phóng (pinch + nút) ----------
function zoomBy(factor, origin) {
  if (!pdfDoc) return;
  fitMode = false;
  pdfViewer.updateScale({ scaleFactor: factor, origin });
}
$("zoomIn").onclick = () => zoomBy(1.25);
$("zoomOut").onclick = () => zoomBy(0.8);
$("zoomFit").onclick = () => { fitMode = true; pdfViewer.currentScaleValue = "page-width"; };

let pinch = null;
const viewerEl = $("viewer");
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
container.addEventListener("touchstart", (e) => {
  if (e.touches.length === 2 && pdfDoc) {
    const r = container.getBoundingClientRect();
    const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
    const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
    pinch = { d0: dist(e.touches), ratio: 1, cx, cy };
    hideBubble();
    viewerEl.classList.add("pinching");
    viewerEl.style.transformOrigin = `${cx + container.scrollLeft}px ${cy + container.scrollTop}px`;
  }
}, { passive: true });
container.addEventListener("touchmove", (e) => {
  if (pinch && e.touches.length === 2) {
    e.preventDefault();
    pinch.ratio = Math.max(0.25, Math.min(6, dist(e.touches) / pinch.d0));
    viewerEl.style.transform = `scale(${pinch.ratio})`;
  }
}, { passive: false });
function endPinch(e) {
  if (pinch && e.touches.length < 2) {
    const { ratio, cx, cy } = pinch;
    pinch = null;
    viewerEl.classList.remove("pinching");
    viewerEl.style.transform = "";
    viewerEl.style.transformOrigin = "";
    if (Math.abs(ratio - 1) > 0.03) zoomBy(ratio, [cx, cy]);
  }
}
container.addEventListener("touchend", endPinch);
container.addEventListener("touchcancel", endPinch);
// Chặn mọi kiểu zoom của trình duyệt (double-tap, ctrl+wheel) — chỉ zoom bằng 2 ngón
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });
container.addEventListener("wheel", (e) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.1 : 0.9); } }, { passive: false });

// ---------- Trang ----------
$("pageInput").addEventListener("change", () => {
  const n = parseInt($("pageInput").value, 10);
  if (pdfDoc && n >= 1 && n <= pdfDoc.numPages) pdfViewer.currentPageNumber = n;
  else $("pageInput").value = pdfViewer.currentPageNumber;
  $("pageInput").blur();
});

// ---------- Tìm kiếm ----------
function openSearch() {
  $("searchBar").hidden = false;
  document.body.classList.add("searching");
  $("menu").hidden = true;
  setTimeout(() => $("searchInput").focus(), 50);
}
function closeSearch() {
  $("searchBar").hidden = true;
  document.body.classList.remove("searching");
  $("searchInput").blur();
  $("searchCount").textContent = "";
  eventBus.dispatch("findbarclose", { source: null });
}
function doFind(type, prev = false) {
  const query = $("searchInput").value.trim();
  if (!pdfDoc || !query) { $("searchCount").textContent = ""; return; }
  eventBus.dispatch("find", {
    source: null, type, query,
    caseSensitive: false, entireWord: false, highlightAll: true,
    findPrevious: prev, matchDiacritics: false,
  });
}
let findTimer = 0;
$("btnSearch").onclick = () => ($("searchBar").hidden ? openSearch() : closeSearch());
$("searchClose").onclick = closeSearch;
$("searchInput").addEventListener("input", () => { clearTimeout(findTimer); findTimer = setTimeout(() => doFind(""), 250); });
$("searchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doFind("again", e.shiftKey); $("searchInput").blur(); } });
$("searchNext").onclick = () => doFind("again", false);
$("searchPrev").onclick = () => doFind("again", true);
function showCount(mc, state) {
  const q = $("searchInput").value.trim();
  if (!q) { $("searchCount").textContent = ""; return; }
  if (state === 1 || (mc && mc.total === 0)) $("searchCount").textContent = "0 kết quả";
  else if (mc && mc.total) $("searchCount").textContent = `${mc.current}/${mc.total}${mc.total >= 1000 ? "+" : ""}`;
}
eventBus.on("updatefindmatchescount", (e) => showCount(e.matchesCount));
eventBus.on("updatefindcontrolstate", (e) => showCount(e.matchesCount, e.state));

// ---------- Menu ----------
$("btnMenu").onclick = (e) => { e.stopPropagation(); $("menu").hidden = !$("menu").hidden; };
document.addEventListener("click", (e) => { if (!$("menu").hidden && !$("menu").contains(e.target) && e.target !== $("btnMenu")) $("menu").hidden = true; });
$("langSelect").value = settings.lang;
$("langSelect").onchange = () => { settings.lang = $("langSelect").value; store.set("lang", settings.lang); cache.clear(); if (!$("sheet").hidden && lastText) translate(lastText, true); };
$("autoTranslate").checked = settings.auto;
$("autoTranslate").onchange = () => { settings.auto = $("autoTranslate").checked; store.set("auto", settings.auto); };
$("modeSelect").value = settings.mode;
$("modeSelect").onchange = () => {
  settings.mode = $("modeSelect").value; store.set("mode", settings.mode);
  hideBubble(); closeSheet();
};

// ---------- Khóa xoay màn hình ----------
function setRotUI(on) { $("btnRotate").classList.toggle("on", on); $("rotLock").checked = on; }
let rotLocked = Native ? Native.isRotationLocked() : store.get("rotLock", false);
setRotUI(rotLocked);
function toggleRot(on) {
  rotLocked = on; setRotUI(on);
  if (Native) Native.setRotationLock(on); else store.set("rotLock", on);
}
$("btnRotate").onclick = () => toggleRot(!rotLocked);
$("rotLock").onchange = () => toggleRot($("rotLock").checked);

$("nightMode").checked = settings.night;
document.body.classList.toggle("night", settings.night);
$("nightMode").onchange = () => { settings.night = $("nightMode").checked; store.set("night", settings.night); document.body.classList.toggle("night", settings.night); };

// ---------- Thư viện: lịch sử mở + tất cả PDF trong máy ----------
const lib = { tab: store.get("libTab", "recent"), recent: [], all: null, scanning: false };
const fold = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const fmtSize = (b) => (b == null || b < 0) ? "" : b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toFixed(0) + " KB" : (b / 1048576).toFixed(1) + " MB";
function fmtTime(ms) {
  if (!ms) return "";
  const d = new Date(ms), now = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  const hm = p2(d.getHours()) + ":" + p2(d.getMinutes());
  const day = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (day === 0) return "Hôm nay " + hm;
  if (day === 1) return "Hôm qua " + hm;
  return p2(d.getDate()) + "/" + p2(d.getMonth() + 1) + "/" + d.getFullYear();
}
function savedPage(name) {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith("page:" + name + ":")) {
        const total = k.slice(("page:" + name + ":").length);
        return { page: JSON.parse(localStorage.getItem(k)), total };
      }
    }
  } catch {}
  return null;
}

function openLibrary() {
  $("menu").hidden = true;
  if (!$("searchBar").hidden) closeSearch();
  hideBubble(); closeSheet();
  lib.recent = Native ? JSON.parse(Native.getHistory() || "[]") : store.get("devHistory", []);
  $("library").hidden = false;
  document.body.classList.add("libOpen");
  $("title").textContent = "Thư viện PDF";
  setTab(lib.tab);
}
function closeLibrary() {
  $("library").hidden = true;
  document.body.classList.remove("libOpen");
  $("title").textContent = pdfDoc ? (currentName || "PDF") : "PDF Dịch";
  $("libSearch").blur();
}

function setTab(tab) {
  lib.tab = tab; store.set("libTab", tab);
  document.querySelectorAll(".libTabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  if (tab === "all") ensureScan(false);
  renderLib();
}
document.querySelectorAll(".libTabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

function ensureScan(force) {
  const access = Native ? Native.hasStorageAccess() : true;
  $("libPerm").hidden = access;
  if (!access) return;
  if (lib.scanning || (lib.all && !force)) return;
  lib.scanning = true;
  $("libScanning").hidden = false;
  if (Native) Native.scanPdfs();
  else setTimeout(() => window.onPdfList(JSON.stringify([{ uri: "x", name: "test.pdf", folder: "Download", size: 4096, time: Date.now() }])), 300);
}
window.onPdfList = (json) => {
  lib.scanning = false;
  $("libScanning").hidden = true;
  try { lib.all = JSON.parse(json); } catch { lib.all = []; }
  lib.all.sort((a, b) => (b.time || 0) - (a.time || 0));
  renderLib();
};
window.onPermissionChanged = (ok) => {
  $("libPerm").hidden = ok;
  if (ok) { lib.all = null; ensureScan(true); renderLib(); }
  else toast("Chưa được cấp quyền — bạn vẫn có thể chọn file thủ công");
};
$("btnGrant").onclick = () => Native && Native.requestStorageAccess();
$("btnRescan").onclick = () => { if (lib.tab !== "all") setTab("all"); ensureScan(true); };
$("btnPick").onclick = () => (Native ? Native.openFile() : toast("Chỉ hoạt động trong app"));

let libTimer = 0;
$("libSearch").addEventListener("input", () => { clearTimeout(libTimer); libTimer = setTimeout(renderLib, 120); });

function highlight(name, q) {
  const frag = document.createDocumentFragment();
  if (!q) { frag.append(name); return frag; }
  const f = fold(name), i = f.indexOf(q);
  if (i < 0) { frag.append(name); return frag; }
  const m = document.createElement("mark");
  m.textContent = name.slice(i, i + q.length);
  frag.append(name.slice(0, i), m, name.slice(i + q.length));
  return frag;
}

const LIMIT = 400;
function renderLib() {
  if ($("library").hidden) return;
  const q = fold($("libSearch").value.trim());
  $("recentCount").textContent = lib.recent.length ? `(${lib.recent.length})` : "";
  $("allCount").textContent = lib.all ? `(${lib.all.length})` : "";
  const src = lib.tab === "recent" ? lib.recent : (lib.all || []);
  const items = q ? src.filter((it) => fold(it.name + " " + (it.folder || "")).includes(q)) : src;
  const list = $("libList");
  list.innerHTML = "";
  const empty = $("libEmpty");
  if (!items.length) {
    list.hidden = true;
    empty.hidden = false;
    if (q) empty.textContent = "Không có file nào khớp “" + $("libSearch").value.trim() + "”.";
    else if (lib.tab === "recent") empty.textContent = "Chưa mở file nào. Chuyển sang tab “Tất cả PDF” hoặc chọn file ở nút bên dưới.";
    else if (lib.scanning) empty.textContent = "";
    else if (!$("libPerm").hidden) empty.textContent = "";
    else empty.textContent = "Không tìm thấy file PDF nào trong máy.";
    return;
  }
  list.hidden = false; empty.hidden = true;
  const frag = document.createDocumentFragment();
  items.slice(0, LIMIT).forEach((it) => {
    const row = document.createElement("div");
    row.className = "libItem";
    const ico = document.createElement("div"); ico.className = "pdfIco"; ico.textContent = "PDF";
    const info = document.createElement("div"); info.className = "info";
    const nm = document.createElement("div"); nm.className = "name"; nm.append(highlight(it.name || "PDF", q));
    const sub = document.createElement("div"); sub.className = "sub";
    const parts = [];
    if (lib.tab === "recent") {
      parts.push(fmtTime(it.time));
      const sp = savedPage(it.name);
      if (sp && sp.page > 1) parts.push(`Trang ${sp.page}/${sp.total}`);
    }
    if (it.folder) parts.push(it.folder);
    if (lib.tab === "all") { parts.push(fmtSize(it.size)); parts.push(fmtTime(it.time)); }
    else if (it.size > 0) parts.push(fmtSize(it.size));
    sub.textContent = parts.filter(Boolean).join(" · ");
    info.append(nm, sub);
    row.append(ico, info);
    if (lib.tab === "recent") {
      const del = document.createElement("button");
      del.className = "del"; del.title = "Xóa khỏi lịch sử";
      del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
      del.onclick = (e) => { e.stopPropagation(); removeRecent(it.uri); };
      row.append(del);
    }
    row.onclick = () => openItem(it);
    frag.append(row);
  });
  if (items.length > LIMIT) {
    const n = document.createElement("div"); n.className = "libNote";
    n.textContent = `Đang hiện ${LIMIT}/${items.length} file — gõ tên để lọc thêm.`;
    frag.append(n);
  }
  list.append(frag);
}
function removeRecent(uri) {
  if (Native) Native.removeHistory(uri);
  lib.recent = lib.recent.filter((x) => x.uri !== uri);
  if (!Native) store.set("devHistory", lib.recent);
  renderLib();
}
function openItem(it) {
  if (!Native) { loadDocument(it.name, String(Date.now())); return; }
  if (!Native.openUri(it.uri)) {
    toast("Không mở được: file đã bị xóa, di chuyển hoặc hết quyền truy cập");
    if (lib.tab === "recent") removeRecent(it.uri);
  }
}

$("btnOpen").onclick = () => ($("library").hidden ? openLibrary() : (pdfDoc ? closeLibrary() : null));

// ---------- Bôi đen -> dịch ----------
const cache = new Map();
let lastText = "";
let reqSeq = 0;
let selTimer = 0;
const LANG_NAMES = { vi: "Việt", en: "Anh", "zh-CN": "Trung", "zh-TW": "Trung", ja: "Nhật", ko: "Hàn", fr: "Pháp", de: "Đức", ru: "Nga", es: "TBN", th: "Thái", id: "Indo", it: "Ý", pt: "BĐN" };

function cleanSelection(s) {
  return s
    .replace(/-\s*\n\s*/g, "")      // nối từ bị gạch nối xuống dòng
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function selectionInViewer(sel) {
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
  const node = sel.getRangeAt(0).commonAncestorContainer;
  const el = node.nodeType === 1 ? node : node.parentElement;
  return !!(el && viewerEl.contains(el));
}

document.addEventListener("selectionchange", () => {
  clearTimeout(selTimer);
  selTimer = setTimeout(() => {
    const sel = window.getSelection();
    if (!selectionInViewer(sel)) { $("fabTranslate").hidden = true; hideBubble(); return; }
    const text = cleanSelection(sel.toString());
    if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
    if (settings.auto) translate(text);
    else { $("fabTranslate").hidden = false; $("fabTranslate").dataset.text = text; }
  }, 550);
});
$("fabTranslate").onclick = () => { $("fabTranslate").hidden = true; translate($("fabTranslate").dataset.text || ""); };

let view = "sheet"; // nơi đang hiện kết quả: "sheet" | "bubble"
function translate(text, force = false, forceFull = false) {
  if (!text) return;
  if (text.length > 4500) text = text.slice(0, 4500);
  const useBubble = settings.mode === "compact" && !forceFull;
  if (text === lastText && !force && (useBubble ? !$("bubble").hidden : !$("sheet").hidden)) return;
  lastText = text;
  view = useBubble ? "bubble" : "sheet";
  if (useBubble) {
    $("fabTranslate").hidden = true;
    closeSheet(true);
    const key = settings.lang + "|" + text;
    if (cache.has(key)) { renderBubble(cache.get(key)); return; }
    showBubble("…", "loading");
    const id = String(++reqSeq);
    pending.set(id, key);
    if (Native) Native.translate(id, text, settings.lang, "");
    else webTranslate(id, text, settings.lang);
    return;
  }
  hideBubble();
  openSheet();
  $("srcText").textContent = text;
  $("translit").textContent = "";
  $("dict").innerHTML = "";
  $("engine").textContent = "";
  $("langTag").textContent = "→ " + (LANG_NAMES[settings.lang] || settings.lang);
  const key = settings.lang + "|" + text;
  if (cache.has(key)) { render(cache.get(key)); return; }
  const dst = $("dstText");
  dst.className = "loadingText";
  dst.textContent = "Đang dịch…";
  const id = String(++reqSeq);
  pending.set(id, key);
  if (Native) Native.translate(id, text, settings.lang, "");
  else webTranslate(id, text, settings.lang);
}
const pending = new Map();

window.onTranslated = (id, json) => {
  const key = pending.get(id);
  pending.delete(id);
  let r;
  try { r = JSON.parse(json); } catch { return window.onTranslateError(id, "Lỗi dữ liệu"); }
  if (key) cache.set(key, r);
  if (id !== String(reqSeq)) return; // kết quả cũ
  if (view === "bubble") renderBubble(r); else render(r);
};
window.onTranslateError = (id, msg) => {
  pending.delete(id);
  if (id !== String(reqSeq)) return;
  if (view === "bubble") { showBubble(msg, "error"); return; }
  const dst = $("dstText");
  dst.className = "error";
  dst.textContent = msg;
};

const POS_VI = { noun: "danh từ", verb: "động từ", adjective: "tính từ", adverb: "trạng từ", pronoun: "đại từ", preposition: "giới từ", conjunction: "liên từ", interjection: "thán từ", abbreviation: "viết tắt", article: "mạo từ", prefix: "tiền tố", suffix: "hậu tố", phrase: "cụm từ" };
function render(r) {
  const dst = $("dstText");
  dst.className = "";
  dst.textContent = r.text || "";
  $("translit").textContent = r.translit || "";
  if (r.src) $("langTag").textContent = `${(LANG_NAMES[r.src] || r.src).toString()} → ${LANG_NAMES[settings.lang] || settings.lang}`;
  const dict = $("dict");
  dict.innerHTML = "";
  (r.dict || []).forEach((d) => {
    if (!d.terms || !d.terms.length) return;
    const pos = document.createElement("div");
    pos.className = "pos";
    pos.textContent = (settings.lang === "vi" && POS_VI[d.pos]) || d.pos || "";
    const terms = document.createElement("div");
    terms.className = "terms";
    d.terms.forEach((t) => { const s = document.createElement("span"); s.textContent = t; terms.appendChild(s); });
    dict.append(pos, terms);
  });
  $("engine").textContent = r.engine ? "Dịch bởi " + r.engine : "";
}

function openSheet() { $("sheet").hidden = false; $("fabTranslate").hidden = true; }
function closeSheet(keepText) { $("sheet").hidden = true; if (!keepText) lastText = ""; }

// ---------- Bong bóng dịch thu gọn (ngay trên phần bôi đen) ----------
const bubble = $("bubble");
let bubbleData = null;
function selectionRect() {
  const sel = window.getSelection();
  if (!selectionInViewer(sel)) return null;
  const rects = [...sel.getRangeAt(0).getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  if (!rects.length) return null;
  // Gộp các dòng: lấy biên của toàn vùng, nhưng mũi tên chỉ vào dòng đầu
  const top = Math.min(...rects.map((r) => r.top));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  const first = rects.reduce((a, b) => (b.top < a.top ? b : a));
  const last = rects.reduce((a, b) => (b.bottom > a.bottom ? b : a));
  return { top, bottom, left, right, first, last };
}
function positionBubble() {
  if (bubble.hidden) return;
  const r = selectionRect();
  if (!r) { hideBubble(); return; }
  const tb = container.getBoundingClientRect().top;
  const vw = window.innerWidth, vh = window.innerHeight, m = 8;
  const bw = bubble.offsetWidth, bh = bubble.offsetHeight;
  // Mặc định hiện DƯỚI vùng bôi đen (thanh Copy/Chia sẻ của Android nằm phía trên).
  // Chừa ~26px cho hai núm kéo chọn của Android.
  const GAP = 26;
  let above = false;
  let anchor = r.last;
  let y = anchor.bottom + GAP;
  if (y + bh > vh - m) { // không đủ chỗ phía dưới -> đưa lên trên
    above = true; anchor = r.first;
    y = Math.max(tb + 4, anchor.top - bh - 10);
  }
  const cx = (anchor.left + anchor.right) / 2;
  let x = Math.min(Math.max(m, cx - bw / 2), vw - bw - m);
  bubble.style.left = x + "px";
  bubble.style.top = y + "px";
  bubble.style.setProperty("--arrow-x", Math.min(Math.max(12, cx - x), bw - 12) + "px");
  bubble.classList.toggle("above", above);
  bubble.classList.toggle("below", !above);
}
function showBubble(text, cls = "") {
  $("bubbleText").textContent = text;
  bubble.className = cls;
  bubble.hidden = false;
  positionBubble();
}
function renderBubble(r) { bubbleData = r; showBubble(r.text || "(trống)"); }
function hideBubble() { bubble.hidden = true; bubbleData = null; if (view === "bubble") lastText = ""; }
// Chạm vào bong bóng -> mở bảng đầy đủ (có nghĩa từ điển, sao chép)
bubble.addEventListener("click", () => {
  const t = lastText, data = bubbleData;
  hideBubble();
  if (!t) return;
  view = "sheet"; lastText = t; openSheet();
  $("srcText").textContent = t; $("translit").textContent = ""; $("dict").innerHTML = ""; $("engine").textContent = "";
  $("langTag").textContent = "→ " + (LANG_NAMES[settings.lang] || settings.lang);
  if (data) render(data); else translate(t, true, true);
});
bubble.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });
let bubbleRaf = 0;
const queuePosition = () => { if (!bubble.hidden && !bubbleRaf) bubbleRaf = requestAnimationFrame(() => { bubbleRaf = 0; positionBubble(); }); };
container.addEventListener("scroll", queuePosition, { passive: true });
window.addEventListener("resize", queuePosition);
eventBus.on("scalechanging", () => setTimeout(positionBubble, 60));
$("btnSheetClose").onclick = () => { closeSheet(); window.getSelection().removeAllRanges(); };
$("btnCopy").onclick = () => {
  const t = $("dstText").textContent;
  if (!t) return;
  if (Native) Native.copy(t); else navigator.clipboard?.writeText(t);
};

// Vuốt xuống để đóng bảng dịch
(() => {
  let y0 = null;
  const head = document.querySelector("#sheet .grip");
  const sheet = $("sheet");
  sheet.addEventListener("touchstart", (e) => { if (e.target.closest(".grip, .sheetHead")) y0 = e.touches[0].clientY; }, { passive: true });
  sheet.addEventListener("touchmove", (e) => { if (y0 !== null) { const dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = `translateY(${dy}px)`; } }, { passive: true });
  sheet.addEventListener("touchend", (e) => {
    if (y0 === null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null; sheet.style.transform = "";
    if (dy > 70) { closeSheet(); window.getSelection().removeAllRanges(); }
  });
  void head;
})();

// Dự phòng khi chạy ngoài app (trình duyệt) — chỉ để thử nghiệm
async function webTranslate(id, text, tl) {
  try {
    const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&dt=bd&dj=1&q=${encodeURIComponent(text)}`;
    const j = await (await fetch(u)).json();
    const r = {
      text: (j.sentences || []).map((s) => s.trans || "").join("").trim(),
      src: j.src || "", engine: "Google",
      dict: (j.dict || []).map((d) => ({ pos: d.pos, terms: (d.terms || []).slice(0, 8) })),
    };
    window.onTranslated(id, JSON.stringify(r));
  } catch (e) {
    window.onTranslateError(id, "Không dịch được (chế độ thử trên trình duyệt).");
  }
}

// ---------- Nút Back của Android ----------
window.handleBack = () => {
  if (!$("menu").hidden) { $("menu").hidden = true; return true; }
  if (!$("library").hidden && pdfDoc) { closeLibrary(); return true; }
  if (!bubble.hidden) { hideBubble(); window.getSelection().removeAllRanges(); return true; }
  if (!$("sheet").hidden) { closeSheet(); window.getSelection().removeAllRanges(); return true; }
  if (!$("searchBar").hidden) { closeSearch(); return true; }
  return false;
};

// ---------- Khởi động ----------
if (Native && Native.hasDocument()) {
  loadDocument(Native.documentName(), String(Date.now()));
} else if (!Native && new URLSearchParams(location.search).has("test")) {
  loadDocument("test.pdf", "1");
} else {
  openLibrary();
}
