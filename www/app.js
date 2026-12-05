// FileCompressor: the user interface, the same on Windows (window.Desktop, desktop/preload.js) and on Android
// (window.Host, host.js). In a browser it runs with a pretend engine for testing.
import { icon } from "./icons.js";
import { T, languageButton, LANGS, LANG, setLanguage } from "./i18n.js";

const VERSION = "1.13.1";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KB = 1024, MB = 1024 * 1024;
/** Sizes as people read them: small files in KB (with a decimal under 100 KB), the rest in MB/GB. */
function human(n) {
  if (n == null || isNaN(n)) return "";
  if (n < KB) return Math.round(n) + " B";
  if (n < 100 * KB) return (n / KB).toFixed(1) + " KB";
  if (n < MB) return Math.round(n / KB) + " KB";
  if (n < 1024 * MB) return (n / MB).toFixed(n < 10 * MB ? 2 : 1) + " MB";
  return (n / 1024 / MB).toFixed(2) + " GB";
}
const exact = (n) => T("{0} ({1} bytes)", human(n), Math.round(n).toLocaleString("en-US"));
const clock = (sec) => { sec = Math.max(0, +sec || 0); const m = Math.floor(sec / 60), s = sec - m * 60; return `${m}:${s.toFixed(s % 1 ? 1 : 0).padStart(s % 1 ? 4 : 2, "0")}`; };
function parseClock(t) {
  t = String(t || "").trim().replace(",", ".");
  if (!t) return 0;
  const p = t.split(":").map(Number);
  if (p.some(isNaN)) return NaN;
  return p.reduce((a, v) => a * 60 + v, 0);
}
function storeGet(k, d) { try { const v = localStorage.getItem("gfc." + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }
function storeSet(k, v) { try { localStorage.setItem("gfc." + k, JSON.stringify(v)); } catch (_) { /* */ } }
// ================================================================== host: the computer, the phone (or a pretend one in a browser)
const H = window.Desktop || window.Host || mockHost();
const PHONE = H.platform === "android" || (!window.Desktop && matchMedia("(pointer: coarse)").matches);
const CAN = H.caps || {};
// 1.13: the phone layout (compact rows, a sheet per file, skin/language/total max in Settings) hangs on this class
if (PHONE) document.documentElement.classList.add("phone");
addEventListener("error", (e) => { try { H.log && H.log("error", `${e.message} (${String(e.filename || "").split("/").pop()}:${e.lineno})`); } catch (_) { /* */ } });
addEventListener("unhandledrejection", (e) => { try { H.log && H.log("error", String((e.reason && e.reason.stack) || e.reason)); } catch (_) { /* */ } });
// the flag button, next to light / dark
{ const tb = document.getElementById("themeBtn"); if (tb) tb.before(languageButton("icon-btn")); }
function mockHost() {
  let onItem = () => {}, onFin = () => {}, stop = false;
  const fake = [["Holiday in Sardinia.mp4", 812e6, "video"], ["Thesis final.pdf", 38e6, "pdf"], ["IMG_2041.jpg", 6.2e6, "image"],
    ["Lesson 4 - meteorology.m4a", 54e6, "audio"], ["Ship stability.pptx", 96e6, "office"], ["notes.pdf", 612e3, "pdf"], ["contract signed.pdf", 240e3, "pdf"]];
  const info = { video: { duration: 754, w: 1920, h: 1080, fps: 30, video: true, audio: true }, image: { w: 4032, h: 3024, exif: true, gps: true },
    audio: { duration: 2950, audio: true, mono: false }, office: { pictures: 14, big: 9 } };
  return {
    mock: true,
    pickFiles: async () => fake.map(([name, size, kind]) => ({ path: "C:\\Users\\Test\\Videos\\" + name, name, size, kind })),
    pickFolder: async () => ({ files: fake.slice(0, 3).map(([name, size, kind]) => ({ path: "D:\\Trip\\" + name, name, size, kind })), skipped: [] }),
    expand: async () => ({ files: [], skipped: [] }), pathOf: () => "",
    defaultOutDir: () => "C:\\Users\\Test\\Desktop\\FileCompressor", chooseOutDir: async () => null,
    inspect: async (list) => Object.fromEntries(list.map(f => [f.id, f.kind === "pdf"
      ? (f.name.includes("signed") ? { pages: 3, photos: 0, fonts: 2, metadata: true, signed: true } : f.name === "notes.pdf" ? { pages: 12, photos: 0, fonts: 3, metadata: true, thumbs: 0, attachments: 0 } : { pages: 48, photos: 31, fonts: 4, metadata: true, thumbs: 48, attachments: 1, form: false })
      : info[f.kind]])),
    start: async (list, s) => {
      stop = false;
      for (const it of list) {
        if (stop) { onItem({ id: it.id, status: "skipped", reason: T("Stopped, original untouched") }); continue; }
        onItem({ id: it.id, status: "working", stage: T("Compressing"), progress: 0 });
        for (let p = 0; p <= 1.001 && !stop; p += 0.2) { onItem({ id: it.id, progress: p }); await new Promise(r => setTimeout(r, 60)); }
        if (it.name.includes("signed")) { onItem({ id: it.id, status: "skipped", reason: T("Digitally signed: left untouched so the signature stays valid") }); continue; }
        const ss = { ...s, ...(it.over || {}) };
        const ns = ss.mode === "SIZE" ? Math.min(it.size * .9, ss.targetBytes * .97) : it.size * (ss.percent / 100) * .97;
        if (ss.preview) onItem({ id: it.id, status: "review", progress: 1, newSize: ns, oldSize: it.size, held: "C:\\tmp\\" + it.name, note: it.kind === "pdf" ? T("No quality lost: metadata removed, fonts trimmed") : "" });
        else onItem({ id: it.id, status: "done", progress: 1, newSize: ns, oldSize: it.size, out: "C:\\out\\Compressed\\" + it.name, origTo: ss.moveOriginals ? "C:\\out\\Original\\" + it.name : "", note: "" });
      }
      onFin({ stopped: stop, outRoot: s.outputDir, preview: s.preview });
    },
    abort: () => { stop = true; },
    onItem: (cb) => { onItem = cb; }, onFinished: (cb) => { onFin = cb; },
    preview: async (it) => ({ type: it.kind === "pdf" ? "pdf" : it.kind === "image" ? "image" : it.kind, pages: 12, page: 0, before: "logo.png", after: "logo.png", info: ["4032×3024", "2016×1512"] }),
    reviewSave: async (it) => ({ ok: true, out: "C:\\out\\Compressed\\" + it.name, origTo: "" }), reviewDiscard: async () => true,
    history: async () => [{ id: "1", name: "IMG_2041.jpg", kind: "image", path: "C:\\x\\IMG_2041.jpg", out: "C:\\out\\IMG_2041_compressed.jpg", origTo: "C:\\out\\Original\\IMG_2041.jpg", oldSize: 6.2e6, newSize: 1.1e6, at: Date.now() - 3600e3 },
      { id: "2", name: "notes.pdf", kind: "pdf", path: "C:\\x\\notes.pdf", out: "C:\\out\\notes_compressed.pdf", origTo: "", oldSize: 612e3, newSize: 488e3, at: Date.now() - 86400e3 }],
    historyClear: async () => true, restore: async () => ({ ok: true, path: "C:\\x\\file" }),
    thumb: async (it) => it.kind === "audio" || it.kind === "office" ? null : "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="112" height="84"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="${it.kind === "pdf" ? "#fff" : "#3d6b4a"}"/><stop offset="1" stop-color="${it.kind === "pdf" ? "#ddd" : "#d8c98a"}"/></linearGradient></defs><rect width="112" height="84" fill="url(#g)"/></svg>`),
    look: async (it) => (it.kind === "pdf" || it.kind === "office" ? { type: "opened" } : { type: it.kind === "image" ? "image" : it.kind, url: it.kind === "image" ? "logo.png" : "" }),
    openWith: () => {}, dirExists: (p) => !String(p).startsWith("X:"), rememberOutDir: () => {}, savedOutDir: () => "",
    paste: async () => ({ files: [], skipped: [], empty: true }), startDrag: () => {}, notify: () => {}, focused: () => true, explorerMenu: async () => true,
    openPath: () => {}, showItem: () => {}, openFolder: () => {}, setTheme: () => {}, ready: () => {},
  };
}

// ================================================================== icons in the static page
document.querySelectorAll("[data-ic]").forEach(el => { el.outerHTML = icon(el.dataset.ic); });
// 1.13 phone: "Total max" goes from above the list to Settings › How small, next to the size of each file
if (PHONE) $("capSlot").append($("totalCap"));
// 1.13: the phone engine can't trim fonts inside PDFs, so that switch isn't shown at all (it was in the PDF tab)
if (CAN.pdfFonts === false) { const f = document.querySelector('[data-opt="pdfFonts"]'); if (f) f.closest("label").classList.add("hidden"); }

// ================================================================== settings
// "comp" = how files are compressed (remembered only if "Remember the last settings" is on); "prefs" = how the program behaves (always remembered)
const COMP = { mode: "PERCENT", percent: 30, targetSize: 10, sizeUnit: "MB", resolution: "auto", fps: "auto", speed: "balanced", videoFormat: "keep",
  imageFormat: "keep", audioFormat: "keep", photoStripExif: false, photoResize: false, photoW: 1920, photoH: "", trim: false, audioMono: false,
  pdfMeta: true, pdfFonts: true, pdfExtras: true, pdfPhotos: true, pdfGray: false, pdfAsPictures: false, officePhotos: true, preset: "",
  totalMax: "", totalUnit: "GB" };
const PREFS = { outputDir: "", preview: false, skipSmaller: true, perFile: false, explorerMenu: false, paste: true, dragOut: true,
  notify: true, sound: true, history: true, remember: true, tab: "general", lastSizeMode: "PERCENT", skin: "classic" };
function loadSettings() {
  let comp = storeGet("comp", null), prefs = storeGet("prefs", null);
  if (!comp && !prefs) {
    // from 1.4.0: one "settings" object, and "MB" mode
    const old = storeGet("settings", {});
    prefs = { outputDir: old.outputDir || "" };
    comp = { ...old };
    if (old.mode === "MB") { comp.mode = "SIZE"; comp.targetSize = old.targetMb || 10; comp.sizeUnit = "MB"; }
    delete comp.outputDir; delete comp.moveOriginals; delete comp.targetMb;
  }
  prefs = { ...PREFS, ...(prefs || {}) };
  delete prefs.moveOriginals;   // 1.9.0: originals always stay where they are
  comp = prefs.remember ? { ...COMP, ...(comp || {}) } : { ...COMP };
  return { ...comp, ...prefs };
}
const BASE = loadSettings();
/**
 * The file clicked in the list (null = none). While one is selected, the size, format and option settings on the right
 * read and write that file's own settings; everything else (folder, theme, tabs...) stays shared.
 */
let SEL = null;
const SEL_KEYS = new Set(Object.keys(COMP).filter(k => k !== "totalMax" && k !== "totalUnit"));
const S = new Proxy(BASE, {
  get(t, k) {
    if (SEL && SEL_KEYS.has(k)) {
      if (SEL.opts && k in SEL.opts) return SEL.opts[k];
      if (SEL.over && k in SEL.over) return SEL.over[k];
    }
    return t[k];
  },
  set(t, k, v) {
    if (SEL && SEL_KEYS.has(k)) {
      SEL.over = { ...(SEL.over || {}), [k]: v };
      if (SEL.opts && k in SEL.opts) delete SEL.opts[k];
    } else t[k] = v;
    return true;
  },
});
if (!S.outputDir) S.outputDir = (H.savedOutDir && H.savedOutDir()) || H.defaultOutDir();
{
  // up to 1.8 the default was the program folder, with results in its Compressed subfolder: point straight at that subfolder now
  const d = H.defaultOutDir(), sep = d.includes("\\") ? "\\" : "/";
  if (S.outputDir.replace(/[\\/]+$/, "") + sep + "Compressed" === d) { S.outputDir = d; save(); }
}
function save() {
  storeSet("comp", Object.fromEntries(Object.keys(COMP).map(k => [k, BASE[k]])));
  storeSet("prefs", Object.fromEntries(Object.keys(PREFS).map(k => [k, BASE[k]])));
  if (H.rememberOutDir && BASE.outputDir !== lastSavedOut) { lastSavedOut = BASE.outputDir; H.rememberOutDir(BASE.outputDir); }
}
var lastSavedOut = "";
/** Windows: the save folder can disappear (disk unplugged, folder deleted): then nothing is compressed until it is back or another is chosen. */
var outMissing = false;
function checkOut() {
  if (!H.dirExists) return;
  const m = !H.dirExists(BASE.outputDir);
  if (m !== outMissing) { outMissing = m; if (typeof drawSettings === "function") { drawSettings(); drawAction(); } }
}
function outOk() { checkOut(); return !outMissing; }
const targetBytes = (s) => (+s.targetSize || 0) * (s.sizeUnit === "KB" ? KB : MB);
/** "Total max" above the list, in bytes (0 = no limit). */
const capBytes = () => { const v = parseFloat(BASE.totalMax); return v > 0 ? v * (BASE.totalUnit === "GB" ? 1024 * MB : MB) : 0; };

const PRESETS = [
  { id: "WHATSAPP", label: "WhatsApp", desc: T("About 15 MB per file, MP4 videos and JPG photos: fits WhatsApp's 16 MB limit."), set: { mode: "SIZE", targetSize: 15, sizeUnit: "MB", resolution: "auto", fps: "auto", videoFormat: "mp4", imageFormat: "jpg" } },
  { id: "TELEGRAM", label: T("Telegram"), desc: T("MP4 at up to 1080p, about 40% of the original size."), set: { mode: "PERCENT", percent: 40, resolution: "1080", fps: "auto", videoFormat: "mp4", imageFormat: "keep" } },
  { id: "INSTAGRAM", label: T("Instagram"), desc: T("1080p MP4 at 30 fps and JPG photos, about half the size."), set: { mode: "PERCENT", percent: 50, resolution: "1080", fps: "30", videoFormat: "mp4", imageFormat: "jpg" } },
  { id: "DISCORD", label: T("Discord"), desc: T("About 19 MB per file, MP4 videos and JPG photos: fits Discord's 20 MB free upload limit."), set: { mode: "SIZE", targetSize: 19, sizeUnit: "MB", resolution: "auto", fps: "auto", videoFormat: "mp4", imageFormat: "jpg" } },
  { id: "EMAIL", label: T("Email"), desc: T("About 18 MB per file, so it fits a 25 MB email attachment."), set: { mode: "SIZE", targetSize: 18, sizeUnit: "MB", resolution: "auto", fps: "auto", videoFormat: "mp4", imageFormat: "jpg" } },
];
// your own presets: everything in "comp" except the preset marker
let custom = storeGet("customPresets", []);
const presetKeys = Object.keys(COMP).filter(k => k !== "preset" && k !== "totalMax" && k !== "totalUnit");
function allPresets() { return [...PRESETS, ...custom]; }
function presetDesc(p) {
  if (p.desc) return p.desc;
  const s = p.set;
  const size = s.mode === "PERCENT" ? T("{0}% of the size", s.percent) : s.mode === "SIZE" ? T("about {0} {1} per file", s.targetSize, s.sizeUnit) : T("format change only");
  return T("Your preset: {0}.", size);
}
function drawPresets() {
  $("presets").innerHTML = allPresets().map(p => `<button class="chip${p.custom ? " mine" : ""}" data-id="${esc(p.id)}">${esc(p.label)}</button>`).join("");
}
$("presets").onclick = (e) => {
  const b = e.target.closest(".chip");
  if (!b) return;
  const p = allPresets().find(x => x.id === b.dataset.id);
  if (S.preset === p.id) S.preset = "";
  else { Object.assign(S, p.set); S.preset = p.id; }
  save(); drawSettings(); drawList();
};
// your own presets: right-click on a computer, press and hold on the phone, to replace or delete one
let heldAt = 0;
$("presets").oncontextmenu = (e) => {
  const b = e.target.closest(".chip.mine");
  if (!b) return;
  e.preventDefault();
  if (Date.now() - heldAt > 1000) editPreset(b);   // the phone may send this too after a long press
};
if (PHONE) {
  let hold = 0;
  $("presets").addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".chip.mine");
    if (!b) return;
    hold = setTimeout(() => { heldAt = Date.now(); editPreset(b); }, 550);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) $("presets").addEventListener(ev, () => clearTimeout(hold));
  // a long press opens the sheet: the click that follows must not also pick the preset
  $("presets").addEventListener("click", (e) => { if (Date.now() - heldAt < 1000) e.stopImmediatePropagation(); }, true);
}
async function editPreset(b) {
  const p = custom.find(x => x.id === b.dataset.id);
  if (!p) return;
  const v = await sheet(`<h3>${esc(p.label)}</h3><p class="sub">${esc(presetDesc(p))}</p>
    <button class="item" data-v="update">${icon("save")}<span>Replace it with the current settings</span></button>
    <button class="item danger" data-v="delete">${icon("trash")}<span>Delete this preset</span></button>`, card => card.querySelectorAll(".item").forEach(x => { x.onclick = () => closeSheet(x.dataset.v); }));
  if (v === "delete") { custom = custom.filter(x => x !== p); if (S.preset === p.id) S.preset = ""; }
  else if (v === "update") { p.set = Object.fromEntries(presetKeys.map(k => [k, S[k]])); S.preset = p.id; }
  else return;
  storeSet("customPresets", custom); save(); drawPresets(); drawSettings();
}
$("savePreset").onclick = async () => {
  const name = await sheet(`<h3>Save as a preset</h3><p class="sub">${esc(PHONE ? T("Size, formats and the options of every tab are saved under this name. Press and hold one of your presets to change or delete it.") : T("Size, formats and the options of every tab are saved under this name. Right-click one of your presets to change or delete it."))}</p>
    <label class="field"><span>Name</span><input type="text" id="presetName" maxlength="24" placeholder="For example: Email 300 KB"></label>
    <div class="btns"><button class="btn small ghost" data-x>Cancel</button><button class="btn small primary" data-ok>Save</button></div>`, card => {
    const inp = card.querySelector("#presetName");
    setTimeout(() => inp.focus(), 50);
    const ok = () => { const v = inp.value.trim(); if (v) closeSheet(v); };
    card.querySelector("[data-ok]").onclick = ok;
    card.querySelector("[data-x]").onclick = () => closeSheet();
    inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
  });
  if (!name) return;
  const p = { id: "C" + Date.now(), label: name, custom: true, set: Object.fromEntries(presetKeys.map(k => [k, S[k]])) };
  custom.push(p); S.preset = p.id;
  storeSet("customPresets", custom); save(); drawPresets(); drawSettings();
  toast(T("Preset \"{0}\" saved.", name));
};

/** A segmented control with a sliding marker. */
function seg(el, value, onPick) {
  el.querySelectorAll("button").forEach(b => {
    const on = b.dataset.val === String(value);
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on);
    b.onclick = () => onPick(b.dataset.val);
  });
  placeMarker(el);
}
function placeMarker(el, snap = false) {
  const on = el.querySelector("button.on");
  if (!on || !on.offsetWidth) return;
  if (snap) el.classList.add("snap");
  el.style.setProperty("--ix", on.offsetLeft + "px");
  el.style.setProperty("--iw", on.offsetWidth + "px");
  if (snap) { void el.offsetWidth; el.classList.remove("snap"); }
}
const allSegs = () => document.querySelectorAll(".seg");
window.addEventListener("resize", () => allSegs().forEach(s => placeMarker(s, true)));
if (document.fonts) document.fonts.ready.then(() => allSegs().forEach(s => placeMarker(s, true)));

function manual(k, v) { S[k] = v; if (k === "mode" && v !== "CONVERT" && !SEL) BASE.lastSizeMode = v; S.preset = ""; save(); drawSettings(); drawList(); }
function drawSettings() {
  document.querySelectorAll("#presets .chip").forEach(c => c.classList.toggle("on", c.dataset.id === S.preset));
  const p = allPresets().find(x => x.id === S.preset);
  $("presetHelp").textContent = p ? presetDesc(p) : "";
  // 1.11: Compress | Convert; under Compress one box: a number and % / KB / MB
  const conv = S.mode === "CONVERT";
  seg($("modeSeg"), conv ? "CONVERT" : "COMPRESS", v => {
    if (v === "CONVERT") manual("mode", "CONVERT");
    else if (S.mode === "CONVERT") manual("mode", BASE.lastSizeMode === "SIZE" ? "SIZE" : "PERCENT");
  });
  $("modeSeg").classList.toggle("conv", conv);
  document.querySelectorAll(".mode-pane").forEach(m => m.classList.toggle("on", m.dataset.mode === (conv ? "CONVERT" : "COMPRESS")));
  const pct = S.mode !== "SIZE";
  if (document.activeElement !== $("amount")) $("amount").value = pct ? S.percent : S.targetSize;
  $("amount").step = pct ? "5" : S.sizeUnit === "KB" ? "10" : "0.5";
  $("amount").max = pct ? "95" : "1000000";
  $("amountLabel").textContent = pct ? T("Percent of the original size") : T("Final size of each file");
  seg($("amountUnit"), pct ? "%" : S.sizeUnit, v => {
    if (v === "%") { manual("mode", "PERCENT"); return; }
    if (S.mode === "SIZE" && S.sizeUnit !== v) {
      // keep the same amount when switching unit (10 MB -> 10240 KB), rounded so it reads well
      const bytes = targetBytes(S);
      S.targetSize = v === "KB" ? Math.max(1, Math.round(bytes / KB)) : Math.max(0.01, Math.round(bytes / MB * 100) / 100);
    }
    S.sizeUnit = v; S.mode = "SIZE"; S.preset = ""; save(); drawSettings(); drawList();
  });
  if (pct) {
    const gb = S.percent * 10.24;
    $("amountHelp").textContent = T("Each file ends up at about {0}% of its size: a 1 GB video becomes about {1}, a 600 KB PDF about {2} KB.", S.percent, gb >= 1000 ? (gb / 1024).toFixed(1) + " GB" : Math.round(gb) + " MB", Math.round(6 * S.percent));
  } else $("amountHelp").textContent = T("Every file is brought to about {0} {1}. ", S.targetSize, S.sizeUnit) + (S.skipSmaller ? T("Files already smaller are skipped.") : T("Files already smaller are still optimized without aiming lower."));
  for (const k of ["resolution", "fps", "videoFormat", "imageFormat", "audioFormat"]) $(k).value = S[k];
  seg($("speedSeg"), S.speed, v => manual("speed", v));
  document.querySelectorAll("[data-opt]").forEach(el => { el.checked = !!S[el.dataset.opt]; });
  document.querySelectorAll("[data-pref]").forEach(el => { el.checked = !!S[el.dataset.pref]; });
  if (document.activeElement !== $("photoW")) $("photoW").value = S.photoW || "";
  if (document.activeElement !== $("photoH")) $("photoH").value = S.photoH || "";
  $("pxRow").classList.toggle("off", !S.photoResize);
  $("outPath").textContent = "\u200e" + (H.outLabel ? H.outLabel(S.outputDir).replace(/^Phone storage/, T("Phone storage")) : S.outputDir) + (PHONE && S.outputDir === H.defaultOutDir() ? "  " + T("(default)") : "");
  $("outPath").title = S.outputDir;
  $("saveHelp").textContent = outMissing ? T("This folder can't be found: reconnect the disk or choose another folder. Nothing is compressed until then.")
    : T("Compressed files go straight into this folder as name_compressed. Originals stay where they are.");
  $("saveHelp").classList.toggle("err", outMissing);
  $("folderBox").classList.toggle("err", outMissing);
  seg($("themeSeg"), storeGet("theme", "auto"), v => setTheme(v));
  $("pasteHint").classList.toggle("hidden", !S.paste || PHONE);
  if (document.activeElement !== $("totalMax")) $("totalMax").value = S.totalMax;
  $("totalUnit").value = S.totalUnit;
  $("totalCap").classList.toggle("on", capBytes() > 0);
  const sb = $("selBanner");
  sb.classList.toggle("hidden", !SEL);
  if (SEL) $("selName").textContent = SEL.name;
  drawTabs();
  drawRecipe();
}
/** One line that says what will happen with the current settings (narrow window and phone: shown above the list). */
function drawRecipe() {
  const p = allPresets().find(x => x.id === S.preset);
  const what = S.mode === "PERCENT" ? T("{0}% of the original size", S.percent) : S.mode === "SIZE" ? T("About {0} {1} per file", S.targetSize, S.sizeUnit) : T("Convert only, no size goal");
  $("recipeTitle").textContent = p ? `${p.label}: ${what}` : what;
  const f = [];
  if (S.videoFormat !== "keep") f.push(T("{0} videos", S.videoFormat.toUpperCase()));
  if (S.imageFormat !== "keep") f.push(T("{0} photos", S.imageFormat.toUpperCase()));
  if (S.audioFormat !== "keep") f.push(T("{0} audio", S.audioFormat.toUpperCase()));
  if (S.resolution !== "auto") f.push(T("up to {0}p", S.resolution));
  if (S.fps !== "auto") f.push(S.fps + " fps");
  if (capBytes() > 0) f.push(`${T("Total max")} ${BASE.totalMax} ${BASE.totalUnit}`);
  $("recipeSub").textContent = f.length ? f.join(", ") : T("Formats stay as they are. Tap to change");
}
// Advanced: closed at every start; the tabs at the top pick which options it shows
let advOpen = false;
function drawAdvanced() {
  $("advBtn").setAttribute("aria-expanded", advOpen);
  $("advBox").classList.toggle("open", advOpen);
  const b = document.querySelector(`#tabs button[data-tab="${S.tab}"]`);
  $("advTab").textContent = b ? b.textContent.trim() : "";
  if (advOpen) requestAnimationFrame(() => document.querySelectorAll(".tab-pane.on .seg").forEach(s => placeMarker(s, true)));
}
$("advBtn").onclick = () => { advOpen = !advOpen; drawAdvanced(); };
function drawTabs() {
  document.querySelectorAll("#tabs button").forEach(b => { const on = b.dataset.tab === S.tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
  drawAdvanced();
  document.querySelectorAll(".tab-pane").forEach(p => p.classList.toggle("on", p.dataset.pane === S.tab));
  // 1.12: the formats sit under Convert; General shows all three, a tab only its own
  let shown = 0;
  document.querySelectorAll(".conv-fmt").forEach(l => { const on = S.tab === "general" || l.dataset.for === S.tab; l.classList.toggle("hidden", !on); shown += on; });
  document.querySelector(".conv-none").classList.toggle("hidden", shown > 0);
  requestAnimationFrame(() => document.querySelectorAll(".tab-pane.on .seg").forEach(s => placeMarker(s, true)));
}
$("tabs").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  S.tab = b.dataset.tab; save();
  if (!advOpen) advOpen = true;
  drawTabs();
};
$("amount").oninput = () => {
  const v = parseFloat($("amount").value);
  if (!(v > 0)) return;
  if (S.mode === "SIZE") S.targetSize = v; else S.percent = Math.max(1, Math.min(95, Math.round(v)));
  S.preset = ""; save(); drawSettings(); drawList();
};
$("amount").onblur = () => drawSettings();
for (const k of ["resolution", "fps", "videoFormat", "imageFormat", "audioFormat"]) $(k).onchange = () => manual(k, $(k).value);
for (const k of ["photoW", "photoH"]) $(k).oninput = () => { const v = parseInt($(k).value, 10); S[k] = v > 0 ? v : ""; S.preset = ""; save(); };
document.querySelectorAll("[data-opt]").forEach(el => { el.onchange = () => { S[el.dataset.opt] = el.checked; S.preset = ""; save(); drawSettings(); drawList(); }; });
document.querySelectorAll("[data-pref]").forEach(el => {
  el.onchange = async () => {
    const k = el.dataset.pref;
    S[k] = el.checked; save(); drawSettings(); drawList();
    if (k === "explorerMenu") {
      const ok = await H.explorerMenu(S[k]);
      toast(S[k] ? (ok ? T("Added to the right-click menu.") : T("Couldn't add it to the right-click menu.")) : T("Removed from the right-click menu."));
    }
    if (k === "remember" && !S[k]) toast(T("From the next start, settings go back to the defaults."));
  };
});
$("selAll").onclick = () => unselect();
$("changeFolder").onclick = async () => { const d = await H.chooseOutDir(S.outputDir); if (d) { S.outputDir = d; save(); outMissing = false; checkOut(); drawSettings(); drawAction(); } };
if (H.onOutMissing) H.onOutMissing(() => { outMissing = true; drawSettings(); drawAction(); toast(T("The save folder isn't available: choose another one or reconnect the disk."), 4500); });
window.addEventListener("focus", () => checkOut());
setInterval(() => { if (!running) checkOut(); }, 4000);
$("openFolder").onclick = () => H.openFolder(S.outputDir);
$("totalMax").oninput = () => { const v = parseFloat($("totalMax").value); S.totalMax = v > 0 ? v : ""; save(); $("totalCap").classList.toggle("on", capBytes() > 0); drawRecipe(); drawList(); };
$("totalUnit").onchange = () => { S.totalUnit = $("totalUnit").value; save(); drawSettings(); drawList(); };
$("version").textContent = "FileCompressor " + VERSION;
/** Phone: the app's log as a text file in Download (FileCompressor-log-YYYYMMDD-HHMM.txt). */
function saveLog() {
  if (!H.saveLog) return;
  const r = H.saveLog();
  if (r.ok) toast(T("Log saved in Download: {0}", r.name), 4500);
  else toast(T("Couldn't save the log: {0}", r.error), 5000);
}
if (H.saveLog) {
  const lb = document.createElement("button");
  lb.className = "text-btn"; lb.textContent = T("Save log"); lb.style.marginLeft = "8px";
  lb.title = T("Saves what the app did and every error as a text file in Download");
  lb.onclick = () => saveLog();
  $("version").append(lb);
}
if (H.openLog) {
  const lb = document.createElement("button");
  lb.className = "text-btn"; lb.textContent = T("Open the log file"); lb.style.marginLeft = "8px";
  lb.title = T("FileCompressor.log, in the program folder: what was done and every error");
  lb.onclick = () => H.openLog();
  $("version").append(lb);
}

// ================================================================== theme
const themeMq = matchMedia("(prefers-color-scheme: dark)");
const wantsDark = (t) => t === "dark" || (t === "auto" && themeMq.matches);
// 1.11: skins, picked in the top bar and applied at once (Stealth carbon and Neon are dark skins)
const SKINS = [{ id: "classic", name: "Classic" }, { id: "carbon", name: "Stealth carbon" }, { id: "neon", name: "Neon" }];
const skinOf = () => (SKINS.some(k => k.id === BASE.skin) ? BASE.skin : "classic");
function drawSkins() {
  const cur = skinOf();
  $("skinName").textContent = T(SKINS.find(k => k.id === cur).name);
  $("skinList").innerHTML = SKINS.map(k => `<li><button role="option" data-skin="${k.id}" aria-selected="${k.id === cur}" class="${k.id === cur ? "on" : ""}"><span class="sw ${k.id}"></span><span>${esc(T(k.name))}</span>${k.id === cur ? icon("check", "ck") : ""}</button></li>`).join("");
  // 1.13 phone: the same choice as chips in Settings › General › Program
  $("skinChips").innerHTML = SKINS.map(k => `<button class="chip${k.id === cur ? " on" : ""}" data-skin="${k.id}"><span class="sw ${k.id}"></span><span>${esc(T(k.name))}</span></button>`).join("");
}
$("skinChips").onclick = (e) => { const b = e.target.closest("[data-skin]"); if (b) setSkin(b.dataset.skin); };
// 1.13 phone: the language as a list in Settings (the flag button is in the top bar only on a computer)
$("langSel").innerHTML = LANGS.map(([c, n]) => `<option value="${c}"${c === LANG ? " selected" : ""}>${esc(n)}</option>`).join("");
$("langSel").onchange = () => setLanguage($("langSel").value);
function setSkin(id) {
  BASE.skin = id; save();
  const root = document.documentElement;
  root.classList.remove("skin-carbon", "skin-neon");
  if (id !== "classic") root.classList.add("skin-" + id);
  drawSkins(); applyTheme();
  requestAnimationFrame(() => allSegs().forEach(sg => placeMarker(sg, true)));
}
const skinMenu = (open) => { $("skinList").classList.toggle("hidden", !open); $("skinBtn").setAttribute("aria-expanded", open); };
$("skinBtn").onclick = (e) => { e.stopPropagation(); drawSkins(); skinMenu($("skinList").classList.contains("hidden")); };
$("skinList").onclick = (e) => { const b = e.target.closest("[data-skin]"); if (!b) return; skinMenu(false); setSkin(b.dataset.skin); };
document.addEventListener("click", (e) => { if (!e.target.closest("#skinWrap")) skinMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") skinMenu(false); });
function applyTheme() {
  const t = storeGet("theme", "auto"), dark = skinOf() !== "classic" || wantsDark(t);
  document.documentElement.classList.toggle("dark", dark);
  $("themeBtn").innerHTML = icon(dark ? "sun" : "moon");
  seg($("themeSeg"), t, v => setTheme(v));
  H.setTheme(t, dark);
}
function setTheme(t, ev) {
  const before = document.documentElement.classList.contains("dark");
  storeSet("theme", t);
  // 1.13: Stealth carbon and Neon are always dark, so picking a light look goes back to the Classic skin (before, nothing happened)
  if (skinOf() !== "classic" && !wantsDark(t)) { setSkin("classic"); return; }
  if (before === wantsDark(t) || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) { applyTheme(); return; }
  const el = ev && ev.currentTarget ? ev.currentTarget : (t === "auto" ? null : $("themeSeg").querySelector(`[data-val="${t}"]`));
  const r = el ? el.getBoundingClientRect() : null;
  const x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : innerHeight / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(applyTheme).ready.then(() => {
    document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
      { duration: 520, easing: "cubic-bezier(.22, 1, .36, 1)", pseudoElement: "::view-transition-new(root)" });
  }).catch(() => {});
}
$("themeBtn").onclick = (e) => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark", e);
themeMq.addEventListener?.("change", applyTheme);

// ================================================================== what each file can do (auto-detected)
/** The tick boxes that make sense for this file: [key, label, enabled, why-not]. */
function optionsFor(it) {
  const i = it.info || {};
  const o = [];
  if (it.kind === "pdf") {
    if (i.signed) return [["", T("Digitally signed: it will be left untouched so the signature stays valid"), false, ""]];
    if (i.locked) return [["", T("Locked with a password: it can't be read"), false, ""]];
    o.push(["pdfPhotos", i.photos ? T("Compress photos ({0} inside)", i.photos) : T("Compress photos"), !!i.photos, T("No photos inside")]);
    o.push(["pdfGray", T("Black and white"), !!i.photos, T("No pictures to turn grey")]);
    o.push(["pdfAsPictures", T("Rebuild pages as pictures"), true, ""]);
    o.push(["pdfMeta", T("Remove metadata"), !!i.metadata, T("No metadata inside")]);
    if (CAN.pdfFonts !== false) o.push(["pdfFonts", T("Trim fonts"), !!i.fonts && !i.form, i.form ? T("Fillable form: fonts are kept whole") : T("No embedded fonts")]);
    o.push(["pdfExtras", T("Remove thumbnails and attachments{0}", i.thumbs || i.attachments ? ` (${[i.thumbs ? i.thumbs + " thumbnails" : "", i.attachments ? i.attachments + " attachments" : ""].filter(Boolean).join(", ")})` : ""), !!(i.thumbs || i.attachments), T("None inside")]);
  } else if (it.kind === "image") {
    o.push(["photoStripExif", i.gps ? T("Remove GPS location and EXIF (has GPS)") : T("Remove EXIF data"), !!i.exif, T("No EXIF data inside")]);
    o.push(["photoResize", T("Resize to {0} × {1} px{2}", S.photoW || "any", S.photoH || "any", i.w ? T(" (now {0}×{1})", i.w, i.h) : ""), true, ""]);
  } else if (it.kind === "audio") {
    o.push(["audioMono", T("Convert to mono"), !i.mono, T("Already mono")]);
  } else if (it.kind === "office") {
    if (i.signed) return [["", T("Digitally signed: it will be left untouched so the signature stays valid"), false, ""]];
    o.push(["officePhotos", i.big ? T("Compress pictures inside ({0} big ones)", i.big) : T("Compress pictures inside"), !!i.big, T("No big pictures inside")]);
  }
  return o;
}
/** The settings this file will really use. */
function eff(it) {
  const s = { ...BASE, ...(it.over || {}), ...(it.opts || {}) };
  s.targetBytes = targetBytes(s);
  return s;
}
function infoLine(it) {
  const i = it.info;
  if (!i) return "";
  if (i.unreadable) return T("can't be read");
  const bits = [];
  if (it.kind === "pdf") {
    if (i.signed) bits.push("signed");
    if (i.locked) bits.push("password");
    if (i.pages) bits.push((i.pages === 1 ? T("1 page") : T("{0} pages", i.pages)));
    if (!i.signed && !i.locked) bits.push(i.photos ? (i.photos === 1 ? T("1 photo") : T("{0} photos", i.photos)) : T("text only"));
    if (i.form) bits.push("form");
  } else if (it.kind === "image") {
    if (i.w) bits.push(`${i.w}×${i.h}`);
    if (i.frames) bits.push(T("animated, {0} frames", i.frames));
    if (i.pages) bits.push(T("{0} pages", i.pages));
    if (i.gps) bits.push("GPS");
    else if (i.exif) bits.push("EXIF");
  } else if (it.kind === "video") {
    if (i.duration) bits.push(clock(Math.round(i.duration)));
    if (i.h) bits.push(`${Math.min(i.w, i.h)}p`);
  } else if (it.kind === "audio") {
    if (i.duration) bits.push(clock(Math.round(i.duration)));
    bits.push(i.mono ? "mono" : "stereo");
  } else if (it.kind === "office" && i.pictures != null) { if (i.signed) bits.push("signed"); bits.push(i.pictures ? T("{0} pictures", i.pictures) : T("no pictures")); }
  if (it.trim && (it.trim.trimStart || it.trim.trimEnd)) bits.push(T("cut {0}–{1}", clock(it.trim.trimStart || 0), it.trim.trimEnd ? clock(it.trim.trimEnd) : "end"));
  if (it.over && Object.keys(it.over).length) bits.push(T("own settings"));
  return bits.join(" · ");
}

// ================================================================== the list
let items = [];
let seq = 0;
let running = false, lastRun = null;
/** What the current run does, for the "Compressing / Converting 2 of 5" line (a row's Convert button converts only that file). */
let runMode = "COMPRESS";
const KIND_IC = { video: "video", audio: "music", image: "image", pdf: "pdf", office: "office" };
const KIND_NAME = { video: T("Video"), audio: T("Audio"), image: T("Photo"), pdf: "PDF", office: T("Office") };
const TAB_OF = { image: "photos", video: "videos", audio: "audio", pdf: "pdf", office: "office" };
/** No file clicked: one type of file in the list opens its tab, mixed types (or none) stay on General. */
function autoTab() {
  if (SEL) return;
  const kinds = new Set(items.filter(i => i.status === "waiting").map(i => i.kind));
  const t = kinds.size === 1 ? TAB_OF[[...kinds][0]] || "general" : "general";
  if (BASE.tab !== t) { BASE.tab = t; save(); drawTabs(); }
}
/** Click a waiting file: its settings on the right (its own tab opens); click it again, or outside, to go back to all files. */
function select(it) {
  if (running) return;
  SEL = it && SEL !== it ? it : null;
  if (SEL) { BASE.tab = TAB_OF[SEL.kind] || "general"; advOpen = true; if (PHONE) goPane(1); }
  else { BASE.tab = "general"; autoTab(); }
  save(); drawSettings(); drawList();
}
function unselect() { if (SEL) select(null); }

function addFiles(files, skipped = []) {
  const have = new Set(items.map(i => i.path));
  const added = [];
  for (const f of files) {
    if (have.has(f.path)) continue;
    have.add(f.path);
    const id = f.id != null ? f.id : ++seq;   // the phone's engine numbers its files itself
    if (f.id != null) seq = Math.max(seq, f.id);
    const it = { ...f, id, status: "waiting", progress: 0 };
    items.push(it); added.push(it);
  }
  if (files.length && !added.length && !skipped.length) toast(T("Already in the list."));
  drawList(true);
  if (added.length) autoTab();
  detect(added).then(() => loadThumbs(added));
  if (skipped.length) notSupported(skipped);
}
/** Files the app can't handle: say which ones and why, instead of dropping them silently. */
function notSupported(names) {
  const list = names.map(n => String(n)).filter(Boolean);
  if (!list.length) return;
  const ext = (n) => (n.match(/\.([^.\\/]+)$/) || [])[1];
  const rows = list.slice(0, 8).map(n => `<li><b>${esc(n)}</b><small>${ext(n) ? esc(T("{0} files aren't supported", "." + ext(n).toLowerCase())) : esc(T("Unknown format, no file extension"))}</small></li>`).join("");
  const more = list.length > 8 ? `<p class="note">${esc(T("and {0} more", list.length - 8))}</p>` : "";
  sheet(`<h3>${esc(list.length === 1 ? T("This file can't be added") : T("{0} files can't be added", list.length))}</h3>
    <ul class="bad-list">${rows}</ul>${more}
    <p class="sub">${esc(T("FileCompressor works with videos, audio, photos, PDF and Word, Excel and PowerPoint files."))}</p>
    <div class="btns"><button class="btn small primary" data-ok>OK</button></div>`, card => { card.querySelector("[data-ok]").onclick = () => closeSheet(); });
}
/** 1.11: small pictures for photos, videos and PDFs, two at a time so the list stays quick. */
async function loadThumbs(list) {
  if (!H.thumb) return;
  const todo = list.filter(i => ["image", "video", "pdf"].includes(i.kind) && !i.thumb && !(i.info && i.info.unreadable));
  const one = async () => {
    for (let it = todo.shift(); it; it = todo.shift()) {
      if (!items.includes(it)) continue;
      let u = null;
      try { u = await H.thumb({ id: it.id, path: it.path, kind: it.kind, name: it.name }); } catch (_) { /* */ }
      if (u && items.includes(it)) { it.thumb = u; if (it.status !== "working") patchRow(it, true, false); }
    }
  };
  await Promise.all([one(), one()]);
}
/** Click on a thumbnail: photo, video and audio open here; PDF and Office files open in the program the computer or phone uses for them. */
async function lookAt(it) {
  if (!H.look) { itemSheet(it); return; }
  let r;
  try { r = await H.look({ id: it.id, path: it.path, kind: it.kind, name: it.name }); } catch (e) { r = { type: "none", error: String(e) }; }
  if (!r || r.type === "opened") return;
  if (r.type === "none") { toast(r.error ? T("Can't open it: {0}", r.error) : T("Can't open it."), 4000); return; }
  const media = r.type === "image" ? `<img src="${r.url}" alt="">`
    : r.type === "video" ? `<video src="${r.url}" controls autoplay playsinline></video>`
    : `<div class="look-audio">${icon("music")}<audio src="${r.url}" controls autoplay></audio></div>`;
  await sheet(`<div class="look look-${r.type}">${media}</div>
    <p class="note hidden" data-wait></p>
    <p class="note hidden" data-err>${esc(T("This format can't be played here. Use Open with… to watch it in another program."))}</p>
    <div class="look-bar"><div class="look-tx"><b>${esc(it.name)}</b><small>${esc(KIND_NAME[it.kind])} · ${human(it.size)}${it.path && !PHONE ? " · " + esc(it.path) : ""}</small></div>
    ${H.openWith ? `<button class="btn small" data-w>${esc(T("Open with…"))}</button>` : ""}<button class="btn small primary" data-x>${esc(T("Close"))}</button></div>`, card => {
    card.querySelector("[data-x]").onclick = () => closeSheet();
    const w = card.querySelector("[data-w]");
    if (w) w.onclick = () => { H.openWith(it.path); closeSheet(); };
    const m = card.querySelector("video, audio");
    if (!m) return;
    // 1.12: what the window can't play (AVI, WMV, MPG, WMA, AIFF…) gets a quick playable copy, then plays
    let tried = false;
    const fail = () => { card.querySelector("[data-wait]").classList.add("hidden"); card.querySelector("[data-err]").classList.remove("hidden"); };
    const fallback = async () => {
      if (tried) return fail();
      tried = true;
      if (!H.lookPlay) return fail();
      const wait = card.querySelector("[data-wait]");
      wait.textContent = T("Preparing the preview…");
      wait.classList.remove("hidden");
      if (H.onLookProgress) H.onLookProgress(p => { if (wait.isConnected) wait.textContent = T("Preparing the preview…") + " " + p + "%"; });
      let q;
      try { q = await H.lookPlay({ id: it.id, path: it.path, kind: it.kind, name: it.name }); } catch (e) { q = { error: String(e) }; }
      if (!m.isConnected) return;
      if (!q || !q.url) return fail();
      wait.classList.add("hidden");
      m.src = q.url;
      m.play().catch(() => {});
    };
    m.onerror = fallback;
    // a video whose picture can't be decoded plays only its sound: treat it the same way
    if (m.tagName === "VIDEO") m.onloadedmetadata = () => { if (!m.videoWidth) fallback(); };
  });
}
/** Look inside the new files, then show what they contain and which options apply. */
async function detect(list) {
  if (!list.length || !H.inspect) return;
  for (let k = 0; k < list.length; k += 6) {
    const part = list.slice(k, k + 6);
    let r = {};
    try { r = await H.inspect(part.map(i => ({ id: i.id, path: i.path, kind: i.kind, name: i.name }))); } catch (_) { /* */ }
    for (const it of part) { it.info = r[it.id] || {}; if (it.status === "waiting") patchRow(it, true, false); }
  }
}
/** What the settings on the right (or the file's own size) ask for this file. */
function baseGoal(it) {
  const s = eff(it);
  if (s.mode === "PERCENT") return it.size * s.percent / 100;
  if (s.mode === "SIZE") return Math.min(it.size, s.targetBytes);
  return null;
}
const ownSize = (it) => !!(it.over && it.over.mode === "SIZE" && +it.over.targetSize > 0);
/**
 * "Total max": the waiting files together must not go over it. Files with their own size keep it; the others share what is left:
 * each gets k * size^0.8 (so the heavy ones are cut harder, the light ones a little), never more than the setting on the right asks.
 * 3% is kept aside because a video can end up a little over its target.
 */
let ALLOC = new Map();
function allocate() {
  if (running) return;
  ALLOC = new Map();
  const cap = capBytes();
  if (!cap) return;
  const list = items.filter(i => i.status === "waiting");
  let fixed = 0;
  const auto = [];
  for (const it of list) { if (ownSize(it)) fixed += baseGoal(it) ?? it.size; else auto.push(it); }
  if (!auto.length) return;
  const budget = Math.max(0, cap * 0.97 - fixed);
  const lim = (it) => baseGoal(it) ?? it.size;
  if (auto.reduce((a, i) => a + lim(i), 0) <= budget) return;   // it already fits with the normal setting
  const w = (it) => Math.pow(Math.max(1, it.size), 0.8);
  const total = (k) => auto.reduce((a, i) => a + Math.min(lim(i), k * w(i)), 0);
  let lo = 0, hi = 1;
  while (total(hi) < budget && hi < 1e15) hi *= 2;
  for (let n = 0; n < 80; n++) { const m = (lo + hi) / 2; if (total(m) > budget) hi = m; else lo = m; }
  for (const it of auto) ALLOC.set(it.id, Math.max(it.size * 0.02, Math.min(lim(it), lo * w(it))));
}
function goal(it) { return ALLOC.has(it.id) ? ALLOC.get(it.id) : baseGoal(it); }
const FMT_OF = { video: ["videoFormat", ["keep", "mp4", "mkv", "mov", "webm", "mp3", "m4a"]], image: ["imageFormat", ["keep", "jpg", "png", "webp"]], audio: ["audioFormat", ["keep", "mp3", "m4a", "ogg", "opus"]] };
function rowHtml(it) {
  const s = eff(it);
  const g = goal(it);
  const det = infoLine(it);
  let sub = KIND_NAME[it.kind] + (det ? " · " + esc(det) : "");
  let sizes = "";
  if (it.status === "working") sub = esc(it.stage || T("Working")) + "…";
  else if (it.status === "done" || it.status === "review") {
    const pct = Math.round((1 - it.newSize / it.oldSize) * 100);
    sub = it.status === "review" ? `<span class="tag">Ready to check</span>${it.note ? esc(it.note) : PHONE ? T("Tap to compare before and after, then save") : T("Click to compare before and after, then save")}`
      : (it.restored ? T("Original restored") : it.note ? esc(it.note) : T("Saved as {0}", esc(it.out.split(/[\\/]/).pop())));
    sizes = `${human(it.oldSize)} → <b title="${esc(exact(it.newSize))}">${human(it.newSize)}</b><span class="delta">${pct >= 0 ? "−" + pct : "+" + -pct}%</span>`;
  } else if (it.status === "failed") sub = icon("info", "status-ic") + esc(it.why ? it.why.title : T("Failed"));
  else if (it.status === "skipped") sub = esc(it.reason || T("Skipped"));
  else if (it.info && it.info.signed && (it.kind === "pdf" || it.kind === "office")) sub += T(", will be left untouched");
  else if (g != null && s.mode === "SIZE" && it.size <= s.targetBytes && s.skipSmaller) sub += T(", already below the size you picked");
  else if (ALLOC.has(it.id)) sub += T(", about {0} to stay within the total", human(g));
  else if (g != null) sub += T(", about {0} when done", human(g));
  if (it.status === "waiting" && !running && PHONE) {
    // 1.13 phone: no boxes in the row (the name needs the room): size → estimate, the format if it changes; tap opens the file's sheet
    sub = KIND_NAME[it.kind] + (det ? " · " + esc(det) : "");
    const fk = FMT_OF[it.kind], fmt = fk ? s[fk[0]] : "keep";
    const below = g != null && s.mode === "SIZE" && it.size <= s.targetBytes && s.skipSmaller;
    const signed = it.info && it.info.signed && (it.kind === "pdf" || it.kind === "office");
    sizes = `<b>${human(it.size)}</b>` + (signed ? `<span class="est-note">${esc(T(", will be left untouched").replace(/^,\s*/, ""))}</span>`
      : below ? `<span class="est-note">${esc(T(", already below the size you picked").replace(/^,\s*/, ""))}</span>`
      : g != null ? `<span class="arrow">→</span><b class="est${ownSize(it) ? " set" : ""}">${human(g)}</b>` : "")
      + (fmt && fmt !== "keep" ? `<span class="fmt-tag">${esc(fmt.toUpperCase())}</span>` : "");
  } else if (it.status === "waiting" && !running) {
    // its own size, typed right here (empty = the setting on the right, or its share of the total)
    const c = ownControls(it);
    sizes = `<b class="osize-m">${human(it.size)}</b><span class="arrow">→</span>${c.size}${c.fmt || `<span class="own-fmt-gap"></span>`}`;
  }
  const acts = PHONE ? "" : (it.status === "waiting" && !running ?`<button class="btn small primary one-go" data-act="go" title="${esc(T("Compress only this file"))}">${esc(T("Compress"))}</button><button class="btn small convert one-go" data-act="conv" title="${esc(T("Convert only this file"))}">${esc(T("Convert"))}</button>` : "")
    + `<button class="icon-btn row-more" data-act="more" aria-label="${esc(T("Details"))}" title="${esc(T("Details"))}">${icon("more")}</button>`;
  const fill = it.status === "done" || it.status === "review" ? Math.max(1.5, it.newSize / it.oldSize * 100) : 100;
  const goalPct = g != null && it.status === "waiting" ? Math.min(100, g / it.size * 100) : null;
  // 1.13: only where the program can really drag a file out (Windows); on the phone a long press started a drag that failed
  const drag = it.status === "done" && S.dragOut && !it.restored && H.startDrag ? ` draggable="true" title="${esc(T("Drag it out of the window to WhatsApp, Discord, an email…"))}"` : "";
  // 1.11: a thumbnail to check it is the right file (click: look at it, or open PDF/Office in their program)
  const dur = it.info && it.info.duration && (it.kind === "video" || it.kind === "audio") ? `<em>${clock(Math.round(it.info.duration))}</em>` : it.kind === "pdf" ? "<em>PDF</em>" : "";
  const thumb = `<button class="thumb${it.thumb ? " has" : ""} k-${it.kind}" data-act="look" aria-label="${esc(T("Look at this file"))}" title="${esc(T("Look at this file"))}">${it.thumb ? `<img src="${it.thumb}" alt="" draggable="false">` : icon(KIND_IC[it.kind])}${dur}</button>`;
  return `<li class="row ${it.status}${SEL === it ? " sel" : ""}" data-id="${it.id}"${drag}>${thumb}
    <span class="name"><span class="name-l"><b>${esc(it.name)}</b>${it.status !== "done" && it.status !== "review" ? `<span class="osize" title="${esc(exact(it.size))}">${human(it.size)}</span>` : ""}</span><small>${sub}</small></span>
    <span class="sizes">${sizes}</span>
    <span class="row-acts">${acts}</span>
    <span class="shrink"><span class="fill" style="width:${fill}%"></span><span class="work" style="width:${it.status === "working" ? Math.round((it.progress || 0) * 100) : 0}%"></span>${goalPct != null ? `<span class="goal" style="left:${goalPct}%"></span>` : ""}</span></li>`;
}
function drawList(anim = false) {
  allocate();
  const list = $("list");
  const known = new Set([...list.children].map(li => +li.dataset.id));
  list.innerHTML = items.map(rowHtml).join("");
  if (!anim) [...list.children].forEach(li => { if (known.has(+li.dataset.id)) li.style.animation = "none"; });
  else [...list.children].forEach((li, k) => { if (known.has(+li.dataset.id)) li.style.animation = "none"; else li.style.animationDelay = Math.min(k, 12) * 28 + "ms"; });
  $("filesPane").classList.toggle("has", items.length > 0);
  $("filesTitle").textContent = items.length === 1 ? T("1 file") : T("{0} files", items.length);
  $("tabCount").textContent = items.length ? items.length : "";
  $("tabCount").classList.toggle("show", items.length > 0);
  $("addMore").classList.toggle("hidden", running);
  $("clearBtn").classList.toggle("hidden", running);
  const rev = items.filter(i => i.status === "review").length;
  $("saveAllBtn").classList.toggle("hidden", running || !rev);
  $("saveAllBtn").textContent = rev === 1 ? T("Save it without checking") : T("Save all {0} without checking", rev);
  drawAction();
}
/** Update one row in place (no re-render), so the bars animate smoothly. */
function patchRow(it, statusChanged, shrink = true) {
  const li = $("list").querySelector(`[data-id="${it.id}"]`);
  if (!li) return;
  if (statusChanged) {
    const fresh = document.createElement("template");
    const done = it.status === "done" || it.status === "review";
    fresh.innerHTML = rowHtml({ ...it, newSize: done && shrink ? it.oldSize : it.newSize }).trim();
    const n = fresh.content.firstChild;
    n.style.animation = "none";
    li.replaceWith(n);
    if (done && shrink) {
      // the shrink: from the full original down to what is left
      n.querySelector(".fill").style.width = "100%";
      n.querySelector(".sizes").innerHTML = rowHtml(it).match(/<span class="sizes">([\s\S]*?)<\/span>\s*<span class="row-acts">/)[1];
      requestAnimationFrame(() => requestAnimationFrame(() => { n.querySelector(".fill").style.width = Math.max(1.5, it.newSize / it.oldSize * 100) + "%"; }));
    }
    return;
  }
  const w = li.querySelector(".work");
  if (w) w.style.width = Math.round((it.progress || 0) * 100) + "%";
  const sm = li.querySelector(".name small");
  if (sm && it.status === "working") sm.textContent = (it.stage || T("Working")) + "… " + Math.round((it.progress || 0) * 100) + "%";
}
$("list").onclick = (e) => {
  if (e.target.closest(".own-size, .own-fmt")) return;
  const li = e.target.closest(".row");
  if (!li) return;
  const it = items.find(i => i.id === +li.dataset.id);
  if (!it) return;
  const act = e.target.closest("[data-act]");
  if (act && (act.dataset.act === "go" || act.dataset.act === "conv")) { if (SEL === it) SEL = null; run([it], act.dataset.act === "conv" ? "CONVERT" : "COMPRESS"); return; }
  if (act && act.dataset.act === "look") { lookAt(it); return; }
  if (act && act.dataset.act === "more") { if (it.status === "review") reviewSheet(it); else itemSheet(it); return; }
  if (it.status === "waiting" && !running && !PHONE) select(it);
  else if (it.status === "review") reviewSheet(it); else itemSheet(it);
};
/** The size typed for one file (empty = the setting for all files, or its share of the total). unitOnly: only the unit changed. */
function setOwnSize(it, value, unit, unitOnly) {
  const o = { ...(it.over || {}) };
  const v = parseFloat(value);
  if (unitOnly) {
    it.unitPick = unit;
    // same amount in the other unit (20 MB -> 20480 KB)
    if (ownSize(it)) { const b = targetBytes(o); o.targetSize = unit === "KB" ? Math.max(1, Math.round(b / KB)) : Math.max(0.01, Math.round(b / MB * 100) / 100); o.sizeUnit = unit; }
  } else if (v > 0) { o.mode = "SIZE"; o.targetSize = v; o.sizeUnit = unit; }
  else if (o.mode === "SIZE") { delete o.mode; delete o.targetSize; delete o.sizeUnit; }
  it.over = o;
}
/** The format picked for one file (the same as for all files = no own format). */
function setOwnFmt(it, k, value) {
  const o = { ...(it.over || {}) };
  if (value === BASE[k]) delete o[k]; else o[k] = value;
  it.over = o;
}
/** The size box and the format list of one file (in the row on a computer, in the file's sheet on the phone). */
function ownControls(it) {
  const o = it.over || {}, g = goal(it), set = ownSize(it);
  const unit = (set && o.sizeUnit) || it.unitPick || (it.size < MB ? "KB" : "MB");
  const ph = g != null ? (unit === "KB" ? Math.max(1, Math.round(g / KB)) : Math.round(g / MB * 10) / 10) : "";
  const size = `<span class="own-size${set ? " set" : ""}"${PHONE ? "" : ` title="${esc(T("Size for this file only. Leave it empty to use the setting on the right."))}"`}><input type="number" min="0" step="any" inputmode="decimal" data-own-size value="${set ? esc(o.targetSize) : ""}" placeholder="${ph}" aria-label="${esc(T("Size for this file only"))}"><select data-own-unit aria-label="${esc(T("Unit"))}"><option${unit === "KB" ? " selected" : ""}>KB</option><option${unit === "MB" ? " selected" : ""}>MB</option></select></span>`;
  const fk = FMT_OF[it.kind];
  let fmt = "";
  if (fk) {
    const cur = eff(it)[fk[0]] || "keep", mine = !!(it.over && it.over[fk[0]]);
    const ext = (it.name.split(".").pop() || "").toUpperCase();
    fmt = `<select class="own-fmt${mine ? " set" : ""}" data-own-fmt="${fk[0]}" title="${esc(T("Format for this file only"))}" aria-label="${esc(T("Format for this file only"))}">${fk[1].map(f => `<option value="${f}"${f === cur ? " selected" : ""}>${f === "keep" ? esc(ext || T("Keep original")) : f.toUpperCase()}</option>`).join("")}</select>`;
  }
  return { size, fmt };
}
// a click outside the list and the settings (or Esc) goes back to the settings for all files
document.addEventListener("click", (e) => {
  if (!SEL || e.target.closest("#list, #settings, .sheet, #sheet, .toast, #paneTabs, .action")) return;
  unselect();
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && SEL && !sheetResolve) unselect(); });
$("list").addEventListener("change", (e) => {
  const fs = e.target.closest(".own-fmt");
  if (fs) {
    const it = items.find(i => i.id === +fs.closest(".row").dataset.id);
    if (!it || running) return;
    setOwnFmt(it, fs.dataset.ownFmt, fs.value);
    if (SEL === it) drawSettings();
    drawList();
    return;
  }
  const box = e.target.closest(".own-size");
  const li = box && box.closest(".row");
  const it = li && items.find(i => i.id === +li.dataset.id);
  if (!it || running) return;
  setOwnSize(it, box.querySelector("input").value, box.querySelector("select").value, e.target.tagName === "SELECT");
  drawList();
});
$("list").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-own-size]")) e.target.blur(); });
$("list").addEventListener("dragstart", (e) => {
  const li = e.target.closest(".row");
  const it = li && items.find(i => i.id === +li.dataset.id);
  if (!it || it.status !== "done" || !S.dragOut || !it.out || !H.startDrag) return;
  e.preventDefault();
  H.startDrag(it.out);
});
$("clearBtn").onclick = () => {
  if (running) return;
  items.filter(i => i.status === "review").forEach(i => H.reviewDiscard(i.held));
  [...$("list").children].forEach((li, k) => { li.style.animationDelay = Math.min(k, 8) * 20 + "ms"; li.classList.add("leaving"); });
  setTimeout(() => { items = []; SEL = null; if (H.clear) H.clear(); BASE.tab = "general"; save(); drawSettings(); drawList(); }, 260);
};
$("saveAllBtn").onclick = () => saveAllReviews();

// ================================================================== action bar
function drawAction() {
  $("goBtn").classList.remove("convert-run");
  const waiting = items.filter(i => i.status === "waiting");
  const reviews = items.filter(i => i.status === "review");
  const bar = $("actionBar"), go = $("goBtn");
  bar.classList.toggle("running", running);
  go.classList.toggle("danger", running);
  go.classList.toggle("primary", !running);
  if (running) {
    const k = items.filter(i => i.run && i.status !== "waiting" && i.status !== "working").length;
    const n = items.filter(i => i.run).length;
    const cur = items.find(i => i.status === "working");
    const at = Math.min(k + 1, n);
    $("summary").innerHTML = `<b>${esc(runMode === "CONVERT" ? T("Converting {0} of {1}", at, n) : T("Compressing {0} of {1}", at, n))}</b>${cur ? esc(cur.name) : ""}`;
    $("goText").textContent = T("Abort");
    go.disabled = false;
    const frac = (k + (cur ? cur.progress || 0 : 0)) / Math.max(1, n);
    $("overallBar").style.width = Math.round(frac * 100) + "%";
    if (H.progress) H.progress(frac);
    return;
  }
  go.disabled = !waiting.length && !lastRun && !reviews.length;
  if (outMissing && waiting.length) {
    $("summary").innerHTML = `<b>${esc(T("Save folder not found"))}</b>${esc(T("Reconnect the disk or choose another folder in Save to."))}`;
    $("goText").textContent = T("Compress"); go.disabled = true; return;
  }
  if (!items.length) { $("summary").innerHTML = "<b>Add some files to get started.</b>" + (PHONE ? "" : T("Drop them anywhere in the window{0}", (S.paste ? T(", or press Ctrl+V.") : "."))); $("goText").textContent = T("Compress"); go.disabled = true; return; }
  if (!waiting.length && reviews.length) {
    $("summary").innerHTML = `<b>${esc(T("{0} ready to check", reviews.length))}</b>${esc(PHONE ? T("Tap a file to compare before and after") : T("Click a file to compare before and after"))}`;
    $("goText").textContent = (reviews.length === 1 ? T("Check it") : T("Check the first"));
    return;
  }
  if (!waiting.length && lastRun) {
    $("summary").innerHTML = `<b>${lastRun.done ? T("{0} done, {1} saved", lastRun.done, human(lastRun.saved)) : T("Nothing was saved")}</b>${T("Results are in the folder you chose")}`;
    $("goText").textContent = T("Open folder");
    return;
  }
  const total = waiting.reduce((a, i) => a + i.size, 0);
  const est = waiting.reduce((a, i) => a + (goal(i) ?? i.size), 0);
  const verb = BASE.mode === "CONVERT" ? T("Convert") : T("Compress");
  $("summary").innerHTML = `<b>${waiting.length === 1 ? T("1 file, {0}", human(total)) : T("{0} files, {1}", waiting.length, human(total))}</b>${BASE.mode === "CONVERT" ? T("Format change only") : T("About {0} when done", human(est))}${S.preview ? T(", checked before saving") : ""}`;
  $("goText").textContent = `${verb} ${waiting.length === 1 ? T("1 file") : T("{0} files", waiting.length)}`;
  go.classList.toggle("convert-run", BASE.mode === "CONVERT");
}
$("goBtn").onclick = () => {
  if (running) { H.abort(); $("goText").textContent = T("Stopping…"); $("goBtn").disabled = true; return; }
  const waiting = items.filter(i => i.status === "waiting");
  const reviews = items.filter(i => i.status === "review");
  if (!waiting.length && reviews.length) { reviewSheet(reviews[0]); return; }
  if (!waiting.length && lastRun) { H.openFolder(lastRun.compressed || S.outputDir); return; }
  run(waiting);
};
/** force: "COMPRESS" or "CONVERT" for the row buttons (the file's own mode otherwise). */
function run(list, force) {
  if (!list.length || running) return;
  if (!outOk()) { toast(T("The save folder isn't available: choose another one or reconnect the disk."), 4500); return; }
  if (SEL) { SEL = null; BASE.tab = "general"; save(); drawSettings(); }
  allocate();
  running = true; lastRun = null;
  runMode = force || (BASE.mode === "CONVERT" ? "CONVERT" : "COMPRESS");
  if (paneTab !== 0) goPane(0);
  items.forEach(i => { i.run = list.includes(i); });
  drawList();
  const base = { ...BASE, targetBytes: targetBytes(BASE) };
  H.start(list.map(i => {
    const over = { ...(i.over || {}), ...(i.opts || {}) };
    if (i.over && (i.over.targetSize != null || i.over.sizeUnit)) over.targetBytes = targetBytes({ ...BASE, ...i.over });
    if (ALLOC.has(i.id)) { over.mode = "SIZE"; over.targetBytes = Math.round(ALLOC.get(i.id)); }
    if (force === "CONVERT") over.mode = "CONVERT";
    else if (force === "COMPRESS" && eff(i).mode === "CONVERT") over.mode = BASE.lastSizeMode === "SIZE" ? "SIZE" : "PERCENT";
    const trim = eff(i).trim && i.trim ? i.trim : null;
    return { id: i.id, path: i.path, name: i.name, size: i.size, kind: i.kind, over, trim };
  }), base);
}
let saved = 0, doneN = 0;
H.onItem((d) => {
  const it = items.find(i => i.id === d.id);
  if (!it) return;
  const changed = d.status && d.status !== it.status;
  Object.assign(it, d);
  if (changed && (d.status === "done" || d.status === "review")) { saved += Math.max(0, d.oldSize - d.newSize); doneN++; }
  patchRow(it, changed);
  drawAction();
});
H.onFinished((d) => {
  running = false;
  lastRun = { done: doneN, saved, compressed: d.outRoot || "" };
  const reviews = items.filter(i => i.status === "review").length;
  saved = 0; doneN = 0;
  items.forEach(i => { if (i.status === "working") i.status = "waiting"; });
  if (d.crashed) items.forEach(i => { if (i.run && i.status === "waiting") { i.status = "failed"; i.why = { title: T("Not enough memory"), causes: [T("The file is very large (for example a huge photo or PDF) and the engine stopped.")], tips: [T("Close other programs and try again, or process this file on its own.")] }; } });
  drawList();
  if (d.missing) { items.forEach(i => { if (i.run && i.status === "waiting") i.run = false; }); drawList(); return; }
  const msg = d.crashed ? T("The engine stopped unexpectedly.") : d.stopped ? T("Stopped.") : reviews ? (PHONE ? T("{0} ready to check: tap each one to compare, then save.", reviews) : T("{0} ready to check: click each one to compare, then save.", reviews)) : lastRun.done ? (lastRun.done === 1 ? T("Done: 1 file, {0} saved.", human(lastRun.saved)) : T("Done: {0} files, {1} saved.", lastRun.done, human(lastRun.saved))) : T("Finished.");
  toast(msg, 3600);
  if (pendingUpdate) setTimeout(() => desktopUpdate(pendingUpdate), 2500);
  setTimeout(retryUpdateCheck, 2500);   // phone: an update found while the list was running
  if (!d.stopped && !d.crashed) {
    if (S.sound) chime();
    if (S.notify && H.notify && !(H.focused && H.focused())) H.notify("FileCompressor", msg, reviews ? "" : lastRun.compressed);
  }
});

/** A short, soft two-note sound when the list is done. */
function chime() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const t = ac.currentTime;
    [[659.25, 0], [987.77, 0.13]].forEach(([f, d]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.18, t + d + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.55);
      o.connect(g).connect(ac.destination); o.start(t + d); o.stop(t + d + 0.6);
    });
    setTimeout(() => ac.close(), 1200);
  } catch (_) { /* */ }
}

// ================================================================== sheets
let sheetResolve = null, sheetTimer = 0;
function sheet(html, onReady, wide = false) {
  return new Promise(res => {
    if (sheetResolve) sheetResolve(null);
    sheetResolve = res;
    const box = $("sheet"), card = $("sheetCard");
    const swap = !box.classList.contains("hidden");
    clearTimeout(sheetTimer);
    card.className = "sheet-card" + (wide ? " wide" : "");
    card.innerHTML = html;
    box.classList.remove("hidden", "closing", "swap");
    if (swap) { void card.offsetWidth; box.classList.add("swap"); }
    if (onReady) onReady(card);
  });
}
function closeSheet(v = null) {
  const box = $("sheet"), r = sheetResolve;
  sheetResolve = null;
  if (!box.classList.contains("hidden")) {
    box.classList.add("closing");
    sheetTimer = setTimeout(() => { box.classList.add("hidden"); box.classList.remove("closing"); box.querySelectorAll("audio,video").forEach(a => { try { a.pause(); } catch (_) { /* */ } }); }, 190);
  }
  if (r) r(v);
  setTimeout(retryUpdateCheck, 0);   // after the caller may have opened the next sheet
}
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetResolve) closeSheet(); });

/** One file: what is inside, its own tick boxes, trim, own size, and the actions. */
async function itemSheet(it) {
  if (!it) return;
  const waiting = it.status === "waiting" && !running;
  const acts = [];
  if (it.status === "done" && !it.restored) {
    acts.push({ v: "open", ic: "open", t: T("Open result") });
    if (H.share) acts.push({ v: "share", ic: "link", t: T("Share result") });
    acts.push({ v: "show", ic: "folder", t: T("Show in folder") });
    if (["image", "pdf", "video", "audio"].includes(it.kind)) acts.push({ v: "compare", ic: "compare", t: T("Compare before and after") });
    if (it.origTo) acts.push({ v: "restore", ic: "restore", t: T("Restore the original") });
  }
  if (it.status === "failed") acts.push({ v: "why", ic: "help", t: T("Why did it fail?") });
  if (!running && it.status !== "waiting" && it.status !== "working") acts.push({ v: "retry", ic: "retry", t: T("Do it again with the current settings") });
  if (!running || it.status === "waiting" && !it.run) acts.push({ v: "remove", ic: "trash", t: T("Remove from the list"), cls: "danger" });
  const sub = it.status === "done" ? `${human(it.oldSize)} → ${human(it.newSize)}${it.note ? ". " + it.note : ""}`
    : it.status === "failed" ? (it.why ? it.why.title : T("Failed")) : it.status === "skipped" ? it.reason : `${KIND_NAME[it.kind]}, ${exact(it.size)}`;
  const det = infoLine(it);

  let opts = "";
  if (waiting && PHONE) {
    // 1.13 phone: what the row had (own size, own format, Compress / Convert only this file) is here
    if (!S.perFile) {
      const c = ownControls(it);
      opts += `<h4>Size for this file</h4><div class="own-line">${c.size}${c.fmt ? `<label class="own-fmt-l"><span>Save as</span>${c.fmt}</label>` : ""}</div>`;
    }
    acts.unshift({ v: "sel", ic: "sliders", t: T("Settings for this file only") });
  }
  if (waiting) {
    const list = optionsFor(it);
    const s = eff(it);
    if (list.length) {
      opts += `<h4>Options for this file${it.info ? "" : T(" (still looking inside…)")}</h4><div class="ticks">` + list.map(([k, label, on, why]) => k
        ? `<label class="tick${on ? "" : " off"}"><input type="checkbox" data-k="${k}" ${on && s[k] ? "checked" : ""} ${on ? "" : "disabled"}><span class="box"></span><span>${esc(label)}${on ? "" : `<small>${esc(why)}</small>`}</span></label>`
        : `<p class="note">${esc(label)}</p>`).join("") + "</div>";
    }
    if ((it.kind === "video" || it.kind === "audio") && S.trim) {
      const t = it.trim || {};
      const dur = it.info && it.info.duration;
      opts += `<h4>Keep only a part</h4><div class="trim-row">
        <label class="field"><span>Start (m:ss)</span><input type="text" data-trim="trimStart" value="${t.trimStart ? clock(t.trimStart) : ""}" placeholder="0:00"></label>
        <label class="field"><span>End (m:ss)</span><input type="text" data-trim="trimEnd" value="${t.trimEnd ? clock(t.trimEnd) : ""}" placeholder="${dur ? clock(Math.round(dur)) : "end"}"></label></div>
        <p class="help" data-trimhelp>${dur ? T("The whole file is {0} long. Leave a box empty to keep the start or the end.", clock(Math.round(dur))) : T("Leave a box empty to keep the start or the end.")}</p>`;
    }
    if (S.perFile) {
      const o = it.over || {};
      const mode = o.mode || "";
      const fmtSel = { video: ["videoFormat", ["keep", "mp4", "mkv", "mov", "webm", "mp3", "m4a"]], image: ["imageFormat", ["keep", "jpg", "png", "webp"]], audio: ["audioFormat", ["keep", "mp3", "m4a", "ogg", "opus"]] }[it.kind];
      opts += `<h4>Size for this file</h4>
        <div class="own-row"><select data-own="mode"><option value="">Same as the others</option><option value="PERCENT" ${mode === "PERCENT" ? "selected" : ""}>Percentage</option><option value="SIZE" ${mode === "SIZE" ? "selected" : ""}>Exact size</option>${it.kind === "pdf" || it.kind === "office" ? "" : `<option value="CONVERT" ${mode === "CONVERT" ? "selected" : ""}>Convert only</option>`}</select>
        <input type="number" data-own="percent" min="5" max="95" step="5" value="${o.percent ?? S.percent}" class="${mode === "PERCENT" ? "" : "hidden"}" title="Percent">
        <input type="number" data-own="targetSize" min="1" step="any" value="${o.targetSize ?? S.targetSize}" class="${mode === "SIZE" ? "" : "hidden"}">
        <select data-own="sizeUnit" class="${mode === "SIZE" ? "" : "hidden"}"><option ${(o.sizeUnit || S.sizeUnit) === "KB" ? "selected" : ""}>KB</option><option ${(o.sizeUnit || S.sizeUnit) === "MB" ? "selected" : ""}>MB</option></select></div>
        ${fmtSel ? `<label class="field inline"><span>Save as</span><select data-own="${fmtSel[0]}"><option value="">Same as the others</option>${fmtSel[1].map(f => `<option value="${f}" ${o[fmtSel[0]] === f ? "selected" : ""}>${f === "keep" ? T("Keep original") : f.toUpperCase()}</option>`).join("")}</select></label>` : ""}`;
    }
  }
  const v = await sheet(`<h3>${esc(it.name)}</h3><p class="sub">${esc(sub)}${det ? `<br>${esc(det)}` : ""}</p>${opts}
    <div class="acts">${acts.map(a => `<button class="item ${a.cls || ""}" data-v="${a.v}">${icon(a.ic)}<span>${esc(a.t)}</span></button>`).join("")}</div>
    ${waiting && PHONE ? `<div class="go-one"><button class="btn primary" data-v="go">${esc(T("Compress only this file"))}</button><button class="btn convert" data-v="conv">${esc(T("Convert only this file"))}</button></div>` : ""}
    ${waiting && opts ? `<div class="btns"><button class="btn small ${PHONE ? "ghost" : "primary"}" data-v="ok">Done</button></div>` : ""}`,
  card => {
    card.querySelectorAll("[data-v]").forEach(b => { b.onclick = () => closeSheet(b.dataset.v); });
    // the phone's own size and format boxes (the same rules as in a computer's row)
    const own = card.querySelector(".own-size");
    if (own) own.onchange = (e) => {
      setOwnSize(it, own.querySelector("input").value, own.querySelector("select").value, e.target.tagName === "SELECT");
      own.classList.toggle("set", ownSize(it));
    };
    const of = card.querySelector(".own-fmt");
    if (of) of.onchange = () => { setOwnFmt(it, of.dataset.ownFmt, of.value); of.classList.toggle("set", !!(it.over && it.over[of.dataset.ownFmt])); };
    card.querySelectorAll("[data-k]").forEach(c => { c.onchange = () => { it.opts = { ...(it.opts || {}), [c.dataset.k]: c.checked }; }; });
    card.querySelectorAll("[data-trim]").forEach(inp => {
      inp.onchange = () => {
        const v = parseClock(inp.value);
        const help = card.querySelector("[data-trimhelp]");
        if (isNaN(v)) { inp.classList.add("bad"); if (help) help.textContent = T("Write the time as minutes:seconds, for example 1:30."); return; }
        inp.classList.remove("bad");
        it.trim = { ...(it.trim || {}), [inp.dataset.trim]: v };
        const a = it.trim.trimStart || 0, b = it.trim.trimEnd || (it.info && it.info.duration) || 0;
        if (help && b) help.textContent = b > a ? T("Keeping {0}: from {1} to {2}.", clock(Math.round((b - a) * 10) / 10), clock(a), it.trim.trimEnd ? clock(b) : T("the end")) : T("The end must come after the start.");
      };
    });
    card.querySelectorAll("[data-own]").forEach(el => {
      el.onchange = () => {
        const k = el.dataset.own;
        const o = { ...(it.over || {}) };
        let val = el.value;
        if (k === "percent" || k === "targetSize") val = parseFloat(val);
        if (val === "" || (typeof val === "number" && !(val > 0))) delete o[k]; else o[k] = val;
        if (k === "mode") {
          if (!val) { delete o.percent; delete o.targetSize; delete o.sizeUnit; }
          else if (val === "PERCENT") o.percent = o.percent ?? S.percent;
          else if (val === "SIZE") { o.targetSize = o.targetSize ?? S.targetSize; o.sizeUnit = o.sizeUnit || S.sizeUnit; }
          card.querySelector('[data-own="percent"]').classList.toggle("hidden", val !== "PERCENT");
          card.querySelector('[data-own="targetSize"]').classList.toggle("hidden", val !== "SIZE");
          card.querySelector('[data-own="sizeUnit"]').classList.toggle("hidden", val !== "SIZE");
        }
        it.over = o;
      };
    });
  });
  if (waiting) drawList();   // its own size can change the share of the others under "Total max"
  if (v === "go" || v === "conv") { if (waiting && items.includes(it)) run([it], v === "conv" ? "CONVERT" : "COMPRESS"); return; }
  if (v === "sel") { if (waiting && items.includes(it)) select(it); return; }
  if (v === "open") H.openPath(it.out);
  else if (v === "show") H.showItem(it.out);
  else if (v === "compare") reviewSheet(it, true);
  else if (v === "restore") restoreFlow({ id: null, name: it.name, path: it.path, out: it.out, origTo: it.origTo }, it);
  else if (v === "why") whySheet(it);
  else if (v === "retry") { Object.assign(it, { status: "waiting", progress: 0, newSize: null, why: null, reason: null, note: null, restored: false }); drawList(); run([it]); }
  else if (v === "remove") { if (it.status === "review") H.reviewDiscard(it.held); if (SEL === it) { SEL = null; BASE.tab = "general"; drawSettings(); } items = items.filter(i => i !== it); if (H.remove) H.remove(it.id); drawList(); }
  else if (v === "share") H.share(it.out);
}
function whySheet(it) {
  const w = it.why || { title: T("Something unexpected went wrong"), causes: [], tips: [] };
  return sheet(`<h3>${esc(w.title)}</h3><p class="sub">${esc(it.name)}</p>
    <h4>Possible causes</h4><ul>${w.causes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>
    <h4>What to try</h4><ul>${w.tips.map(c => `<li>${esc(c)}</li>`).join("")}</ul>
    <div class="btns">${H.saveLog ? `<button class="btn small ghost" data-savelog>${icon("save")}<span>Save log</span></button>` : ""}<button class="btn small ghost" data-retry>${icon("retry")}<span>Try again</span></button><button class="btn small primary" data-ok>OK</button></div>`,
  card => {
    card.querySelector("[data-ok]").onclick = () => closeSheet();
    const sl = card.querySelector("[data-savelog]");
    if (sl) sl.onclick = () => saveLog();
    card.querySelector("[data-retry]").onclick = () => { closeSheet(); Object.assign(it, { status: "waiting", progress: 0, why: null }); drawList(); run([it]); };
  });
}

// ================================================================== before / after
async function reviewSheet(it, readOnly = false) {
  let page = 0;
  const load = async (card) => {
    const box = card.querySelector(".compare");
    box.classList.add("loading");
    let r;
    try { r = await H.preview({ id: it.id, path: it.path, name: it.name, kind: it.kind, held: it.held, out: it.out, trim: it.trim }, page); } catch (e) { r = { type: "none", error: String(e) }; }
    box.classList.remove("loading");
    const nav = card.querySelector(".pagenav");
    if (r.type === "image" || r.type === "pdf" || r.type === "video") {
      const lab = (k) => `${k ? T("After") : T("Before")} · ${human(k ? it.newSize : it.oldSize)}${r.info ? " · " + r.info[k] : ""}`;
      box.innerHTML = [r.before, r.after].map((src, k) => `<figure><figcaption>${lab(k)}</figcaption><div class="pic"><img src="${esc(src)}" alt="${k ? T("After") : T("Before")}" draggable="false"></div>
        ${r.type === "video" ? `<button class="btn small ghost play" data-play="${k}">${icon("play")}<span>Play</span></button>` : ""}</figure>`).join("");
      box.querySelectorAll(".pic").forEach(p => { p.onclick = () => box.classList.toggle("zoom"); });
      box.querySelectorAll("[data-play]").forEach(b => { b.onclick = () => H.openPath(b.dataset.play === "1" ? (it.held || it.out) : it.path); });
      if (nav) {
        nav.classList.toggle("hidden", r.type !== "pdf" || !(r.pages > 1));
        nav.querySelector("span").textContent = T("Page {0} of {1}", page + 1, r.pages || 1);
        nav.querySelector("[data-prev]").disabled = page <= 0;
        nav.querySelector("[data-next]").disabled = page >= (r.pages || 1) - 1;
        nav.dataset.pages = r.pages || 1;
      }
    } else if (r.type === "audio") {
      box.innerHTML = [r.before, r.after].map((src, k) => `<figure class="aud"><figcaption>${k ? T("After") : T("Before")} · ${human(k ? it.newSize : it.oldSize)}</figcaption><audio controls preload="metadata" src="${esc(src)}"></audio></figure>`).join("");
    } else {
      box.innerHTML = `<p class="note">${it.kind === "office" ? T("Office files can't be shown here. Open the result to check it.") : T("This file can't be shown here{0}", (r.error ? ": " + esc(r.error) : "."))}</p>`;
    }
  };
  const pct = Math.round((1 - it.newSize / it.oldSize) * 100);
  const v = await sheet(`<div class="rev-head"><div><h3>${esc(it.name)}</h3><p class="sub">${human(it.oldSize)} → <b>${human(it.newSize)}</b> (${pct >= 0 ? "−" + pct : "+" + -pct}%)${it.note ? ". " + esc(it.note) : ""}</p></div>
      <div class="pagenav hidden"><button class="icon-btn" data-prev aria-label="Previous page">${icon("left")}</button><span></span><button class="icon-btn" data-next aria-label="Next page">${icon("right")}</button></div></div>
    <div class="compare"></div>
    <p class="help">${esc(PHONE ? T("Tap a picture to see it bigger.") : T("Click a picture to see it bigger."))}</p>
    <div class="btns">${readOnly ? `<button class="btn small primary" data-v="close">Close</button>` : `
      <button class="btn small ghost" data-v="change">${icon("sliders")}<span>Change settings</span></button>
      <button class="btn small ghost" data-v="discard">${icon("trash")}<span>Discard</span></button>
      ${it.held ? `<button class="btn small ghost" data-v="openit">${icon("open")}<span>Open</span></button>` : ""}
      <button class="btn small primary" data-v="save">${icon("save")}<span>Save</span></button>`}</div>`,
  card => {
    card.querySelectorAll("[data-v]").forEach(b => { b.onclick = () => { if (b.dataset.v === "openit") { H.openPath(it.held); return; } closeSheet(b.dataset.v); }; });
    const nav = card.querySelector(".pagenav");
    nav.querySelector("[data-prev]").onclick = () => { if (page > 0) { page--; load(card); } };
    nav.querySelector("[data-next]").onclick = () => { if (page < (+nav.dataset.pages || 1) - 1) { page++; load(card); } };
    load(card);
  }, true);
  if (readOnly || it.status !== "review") return;
  if (v === "save") { await saveReview(it); const next = items.find(i => i.status === "review"); if (next) reviewSheet(next); }
  else if (v === "discard") { await H.reviewDiscard(it.held); Object.assign(it, { status: "skipped", reason: T("Discarded, original untouched"), held: "" }); drawList(); const next = items.find(i => i.status === "review"); if (next) reviewSheet(next); }
  else if (v === "change") { await H.reviewDiscard(it.held); Object.assign(it, { status: "waiting", progress: 0, held: "", newSize: null, note: null }); drawList(); itemSheet(it); }
}
async function saveReview(it) {
  const r = await H.reviewSave({ id: it.id, path: it.path, name: it.name, kind: it.kind, held: it.held, oldSize: it.oldSize, newSize: it.newSize }, eff(it));
  if (!r || !r.ok) { toast(T("Couldn't save it: {0}", (r && r.error || T("unknown error"))), 4000); return false; }
  Object.assign(it, { status: "done", out: r.out, origTo: r.origTo, held: "", note: [it.note, r.note].filter(Boolean).join(". ") });
  drawList();
  return true;
}
async function saveAllReviews() {
  const list = items.filter(i => i.status === "review");
  let ok = 0;
  for (const it of list) if (await saveReview(it)) ok++;
  toast(T("{0} saved in the folder you chose.", ok));
}

// ================================================================== history and restore
async function historySheet() {
  const h = await H.history();
  const total = h.reduce((a, e) => a + Math.max(0, (e.oldSize || 0) - (e.newSize || 0)), 0);
  const day = (t) => { const d = new Date(t); return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }); };
  const v = await sheet(`<h3>History</h3><p class="sub">${h.length ? (h.length === 1 ? T("<b>{0}</b> saved in total, 1 file", human(total)) : T("<b>{0}</b> saved in total, {1} files", human(total), h.length)) : T("Nothing yet. Compressed files appear here.")}${S.history ? "" : ". History is off in General."}</p>
    <ul class="hist">${h.slice(0, 400).map((e, k) => `<li>${icon(KIND_IC[e.kind] || "files")}<span class="name"><b>${esc(e.name)}</b><small>${day(e.at)} · ${human(e.oldSize)} → ${human(e.newSize)}${e.restored ? T(" · original restored") : ""}</small></span>
      <span class="hbtns">${e.out ? `<button class="icon-btn" data-show="${k}" title="Show in folder">${icon("folder")}</button>` : ""}${e.origTo && !e.restored ? `<button class="icon-btn" data-restore="${k}" title="Restore the original">${icon("restore")}</button>` : ""}</span></li>`).join("")}</ul>
    <div class="btns">${h.length ? `<button class="btn small ghost" data-v="clear">Clear history</button>` : ""}<button class="btn small primary" data-v="close">Close</button></div>`,
  card => {
    card.querySelectorAll("[data-v]").forEach(b => { b.onclick = () => closeSheet(b.dataset.v); });
    card.querySelectorAll("[data-show]").forEach(b => { b.onclick = () => H.showItem(h[+b.dataset.show].out); });
    card.querySelectorAll("[data-restore]").forEach(b => { b.onclick = () => { closeSheet(); restoreFlow(h[+b.dataset.restore]); }; });
  });
  if (v === "clear") { await H.historyClear(); toast(T("History cleared.")); }
}
$("historyBtn").onclick = $("openHistory").onclick = () => historySheet();

async function restoreFlow(entry, it = null) {
  const v = await sheet(`<h3>Restore the original?</h3><p class="sub">${esc(entry.name)} goes back from the Original folder to where it was.</p>
    <button class="item" data-v="del">${icon("restore")}<span>Restore and delete the compressed copy</span></button>
    <button class="item" data-v="keep">${icon("files")}<span>Restore and keep the compressed copy</span></button>
    <div class="btns"><button class="btn small ghost" data-v="">Cancel</button></div>`,
  card => card.querySelectorAll("[data-v]").forEach(b => { b.onclick = () => closeSheet(b.dataset.v); }));
  if (!v) return;
  const r = await H.restore(entry, v === "del");
  if (!r || !r.ok) { toast(T("Couldn't restore it: {0}", (r && r.error || T("unknown error"))), 4000); return; }
  if (it) { it.restored = true; it.origTo = ""; it.path = r.path; if (v === "del") it.out = ""; drawList(); }
  toast(T("Original restored{0}", (v === "del" ? T(", compressed copy deleted.") : ".")));
}

// ================================================================== toast
let toastTimer = 0;
function toast(t, ms = 2600) {
  const el = $("toast");
  el.textContent = t;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

// ================================================================== adding files
const pickFiles = async () => { if (running) return; addFiles(await H.pickFiles()); };
const pickFolder = async () => { if (running) return; const r = await H.pickFolder(); if (r) addFiles(r.files, r.skipped); };
$("addFiles").onclick = $("addFilesTop").onclick = $("addFiles2").onclick = pickFiles;
$("addFolder").onclick = $("addFolderTop").onclick = $("addFolder2").onclick = pickFolder;
$("empty").addEventListener("click", (e) => { if (!e.target.closest("button")) pickFiles(); });

let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
window.addEventListener("dragenter", (e) => { if (!hasFiles(e) || running) return; e.preventDefault(); dragDepth++; $("dropveil").classList.add("on"); });
window.addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = running ? "none" : "copy"; } });
window.addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $("dropveil").classList.remove("on"); });
window.addEventListener("drop", async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0; $("dropveil").classList.remove("on");
  if (running) return;
  const paths = [...e.dataTransfer.files].map(f => H.pathOf(f)).filter(Boolean);
  if (!paths.length) return;
  const r = await H.expand(paths);
  addFiles(r.files, r.skipped);
});
if (H.onNote) H.onNote((t) => toast(t, 4000));
if (H.onOpen) H.onOpen(async (paths) => { if (running && !PHONE) return; const r = await H.expand(paths); addFiles(r.files, r.skipped); if (PHONE) goPane(0); });

// keyboard: Ctrl+O add files, Ctrl+V paste files or a screenshot
const typing = () => { const a = document.activeElement; return a && (a.tagName === "INPUT" || a.tagName === "SELECT" || a.tagName === "TEXTAREA"); };
document.addEventListener("keydown", async (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "o") { e.preventDefault(); pickFiles(); }
  if (mod && e.key.toLowerCase() === "v" && S.paste && !typing() && !sheetResolve && H.paste) {
    e.preventDefault();
    if (running) { toast(T("Wait for the list to finish.")); return; }
    const r = await H.paste();
    if (r.empty || !r.files.length) toast(r.skipped && r.skipped.length ? T("Those files aren't supported.") : T("Nothing to paste: copy files in Explorer, or take a screenshot first."));
    else addFiles(r.files, r.skipped);
  }
});

// ================================================================== narrow window and phone: two panes, swipe or tap
const pager = $("pager"), paneBtns = [...$("paneTabs").querySelectorAll("button")];
let paneTab = 0;
function goPane(k, smooth = true) {
  if (getComputedStyle(pager).display === "contents") return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  pager.scrollTo({ left: k * pager.clientWidth, behavior: smooth && !reduce ? "smooth" : "instant" });
}
pager.addEventListener("scroll", () => {
  const w = pager.clientWidth || 1, p = Math.max(0, Math.min(1, pager.scrollLeft / w));
  $("paneTabs").style.setProperty("--p", p.toFixed(4));
  const k = p > 0.5 ? 1 : 0;
  if (k !== paneTab) { paneTab = k; paneBtns.forEach((b, i) => { b.classList.toggle("on", i === k); b.setAttribute("aria-selected", i === k); }); allSegs().forEach(sg => placeMarker(sg, true)); }
}, { passive: true });
paneBtns.forEach((b, i) => { b.onclick = () => goPane(i); });
$("recipe").onclick = () => goPane(1);
window.addEventListener("resize", () => goPane(paneTab, false));

// ================================================================== phone: permission card
function drawPermission() {
  const need = !!(H.permission && H.permission().allFiles === false);
  $("permCard").classList.toggle("hidden", !need);
}
$("permBtn").onclick = () => { if (H.askAllFiles) H.askAllFiles(); };

// ================================================================== phone: update check (Windows updates itself in the main process)
const UPDATE_REPO = "Gabrydl/FileCompressor";
function verTuple(v) { return (String(v || "").match(/\d+/g) || ["0"]).slice(0, 3).map(Number); }
function isNewer(a, b) { const x = verTuple(a), y = verTuple(b); for (let k = 0; k < 3; k++) { if ((x[k] || 0) !== (y[k] || 0)) return (x[k] || 0) > (y[k] || 0); } return false; }
// 1.13.1: Android keeps the app alive in the background, so a check only when the page loaded could wait for days.
// Now it is also done when the app comes back to the front (at most every 3 hours), and one skipped because a sheet was
// open or files were being compressed is done again as soon as that is over. "Later" is respected for 12 hours.
const UPD_EVERY = 3 * 3600e3, UPD_LATER = 12 * 3600e3;
let updLast = 0, updBusy = false, updWaiting = false;
function maybeCheckUpdates() { if (Date.now() - updLast >= UPD_EVERY) checkUpdates(); }
/** A check that was skipped (sheet open, list running) is done now. */
function retryUpdateCheck() { if (updWaiting && !running && !sheetResolve) { updWaiting = false; setTimeout(checkUpdates, 800); } }
async function checkUpdates() {
  if (H.platform !== "android" || updBusy) return;
  updBusy = true;
  try {
    const r = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
    if (!r.ok) return;
    updLast = Date.now();   // only after an answer: offline, the next time the app comes to the front tries again
    const j = await r.json();
    const apk = (j.assets || []).find(a => /\.apk$/i.test(a.name));
    if (!apk || !isNewer(j.tag_name, VERSION)) return;
    const nv = verTuple(j.tag_name).join(".");
    if (running || sheetResolve) { updWaiting = true; return; }
    const later = storeGet("updLater", null);
    if (later && later.v === nv && Date.now() - later.at < UPD_LATER) return;
    // 1.12.2: same as Windows: asked inside the app, downloaded inside the app, then Android's installer opens
    const v = await sheet(`<h3>${esc(T("FileCompressor {0} is available", nv))}</h3>
      <p class="sub">${esc(T("You have version {0}. It downloads inside the app, then tap Install. Your settings stay.", VERSION))}</p>
      <div class="btns"><button class="btn small ghost" data-x>${esc(T("Later"))}</button><button class="btn small primary" data-ok>${esc(T("Update now"))}</button></div>`, card => {
      card.querySelector("[data-ok]").onclick = () => closeSheet("ok");
      card.querySelector("[data-x]").onclick = () => closeSheet();
    });
    if (v !== "ok") { storeSet("updLater", { v: nv, at: Date.now() }); return; }
    storeSet("updLater", null);
    if (!H.updateApk) { try { window.open(apk.browser_download_url, "_blank"); } catch (_) { location.href = apk.browser_download_url; } return; }
    sheet(`<h3 id="updTitle">${esc(T("Downloading the update"))}</h3><p class="sub" id="updTx">0%</p><div class="upd-bar"><div id="updBar"></div></div>`);
    window.__gfcUpd = (f) => {
      const bar = $("updBar"), tx = $("updTx");
      if (!bar) return;
      bar.style.width = Math.round(f * 100) + "%";
      tx.textContent = Math.round(f * 100) + "%";
    };
    const res = await H.updateApk(apk.browser_download_url);
    closeSheet();
    if (!res || !res.ok) toast(T("Couldn't download the update. Try again later."), 4500);
  } catch (_) { /* offline: say nothing */ }
  finally { updBusy = false; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) maybeCheckUpdates(); });

// ================================================================== Windows: updates asked and shown inside the app
let pendingUpdate = null;
async function desktopUpdate(u) {
  if (running || sheetResolve) { pendingUpdate = u; return; }   // asked again when the list is done
  pendingUpdate = null;
  const v = await sheet(`<h3>${esc(T("FileCompressor {0} is available", u.version))}</h3>
    <p class="sub">${esc(u.portable ? T("You have version {0}. This is the portable version: download the new zip and unpack it over this folder; your settings stay.", u.current)
      : T("You have version {0}. It downloads in a minute, installs by itself and FileCompressor opens again by itself. Your settings stay.", u.current))}</p>
    <div class="btns"><button class="btn small ghost" data-x>${esc(T("Later"))}</button><button class="btn small primary" data-ok>${esc(u.portable ? T("Download") : T("Update now"))}</button></div>`, card => {
    card.querySelector("[data-ok]").onclick = () => closeSheet("ok");
    card.querySelector("[data-x]").onclick = () => closeSheet();
  });
  if (v !== "ok") return;
  if (u.portable) { H.installUpdate(); return; }
  sheet(`<h3 id="updTitle">${esc(T("Downloading the update"))}</h3><p class="sub" id="updTx">0%</p><div class="upd-bar"><div id="updBar"></div></div>`);
  const ok = await H.installUpdate();
  if (!ok) { closeSheet(); toast(T("Couldn't download the update. Try again later."), 4500); }
}
if (H.onUpdate) {
  H.onUpdate((u) => desktopUpdate(u));
  H.onUpdateProgress((f) => {
    const bar = $("updBar"), tx = $("updTx"), title = $("updTitle");
    if (!bar) return;
    if (f > 1) {
      title.textContent = T("Installing the update");
      tx.textContent = T("FileCompressor closes now and opens again by itself in about 30 seconds. You don't need to do anything.");
      bar.style.width = "100%"; bar.classList.add("busy");
      return;
    }
    bar.style.width = Math.round(f * 100) + "%";
    tx.textContent = Math.round(f * 100) + "%";
  });
}

// ================================================================== start
if (PHONE) {
  $("emptyTitle").textContent = T("Tap to add files");
  $("emptySub").textContent = T("Or use Share → FileCompressor from the Gallery, WhatsApp or Files. Nothing leaves this phone.");
}
drawPresets();
setSkin(skinOf());
drawSettings();
drawList();
save();
drawPermission();
checkOut();
if (S.explorerMenu && H.explorerMenu) H.explorerMenu(true);   // keeps the right-click entry pointing to this folder
window.__gfc = {
  S, items: () => items, addFiles, run, setTheme,
  /** Android back key: returns true when the page handled it (closed a sheet or went back to Files). */
  back() { if (sheetResolve) { closeSheet(); return true; } if (SEL) { unselect(); return true; } if (paneTab === 1) { goPane(0); return true; } return false; },
  /** Called when the app comes back to the front (for example after the permission screen). */
  resume() { drawPermission(); maybeCheckUpdates(); },
  /** A run that was already going when the page opened (phone: the work goes on with the app closed). */
  adoptRun(ids) {
    if (running) return;
    running = true; lastRun = null;
    runMode = BASE.mode === "CONVERT" ? "CONVERT" : "COMPRESS";
    items.forEach(i => { i.run = ids.includes(i.id) || i.status !== "waiting"; });
    drawList();
  },
};
H.ready();
setTimeout(checkUpdates, 2500);
