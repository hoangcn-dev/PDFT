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
    $("title").textContent = name || "PDF";
    $("pageCount").textContent = "/ " + pdfDoc.numPages;
    $("pageInput").max = pdfDoc.numPages;
    $("empty").hidden = true;
    closeSheet();
    if (!$("searchBar").hidden && $("searchInput").value) setTimeout(() => doFind(""), 300);
  } catch (err) {
    console.error(err);
    toast("Không mở được PDF: " + (err && err.message ? err.message : err));
    if (!pdfDoc) $("empty").hidden = false;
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
container.addEventListener("touchend", (e) => {
  if (pinch && e.touches.length < 2) {
    const { ratio, cx, cy } = pinch;
    pinch = null;
    viewerEl.style.transform = "";
    viewerEl.style.transformOrigin = "";
    if (Math.abs(ratio - 1) > 0.03) zoomBy(ratio, [cx, cy]);
  }
});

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
$("nightMode").checked = settings.night;
document.body.classList.toggle("night", settings.night);
$("nightMode").onchange = () => { settings.night = $("nightMode").checked; store.set("night", settings.night); document.body.classList.toggle("night", settings.night); };

// ---------- Mở file ----------
const openFile = () => { $("menu").hidden = true; Native ? Native.openFile() : toast("Chỉ hoạt động trong app"); };
$("btnOpen").onclick = openFile;
$("btnOpenBig").onclick = openFile;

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
    if (!selectionInViewer(sel)) { $("fabTranslate").hidden = true; return; }
    const text = cleanSelection(sel.toString());
    if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
    if (settings.auto) translate(text);
    else { $("fabTranslate").hidden = false; $("fabTranslate").dataset.text = text; }
  }, 550);
});
$("fabTranslate").onclick = () => { $("fabTranslate").hidden = true; translate($("fabTranslate").dataset.text || ""); };

function translate(text, force = false) {
  if (!text) return;
  if (text.length > 4500) text = text.slice(0, 4500);
  if (text === lastText && !force && !$("sheet").hidden) return;
  lastText = text;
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
  render(r);
};
window.onTranslateError = (id, msg) => {
  pending.delete(id);
  if (id !== String(reqSeq)) return;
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
function closeSheet() { $("sheet").hidden = true; lastText = ""; }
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
  if (!$("sheet").hidden) { closeSheet(); window.getSelection().removeAllRanges(); return true; }
  if (!$("searchBar").hidden) { closeSearch(); return true; }
  return false;
};

// ---------- Khởi động ----------
if (Native && Native.hasDocument()) {
  loadDocument(Native.documentName(), String(Date.now()));
} else if (!Native && new URLSearchParams(location.search).has("test")) {
  loadDocument("test.pdf", "1");
}
