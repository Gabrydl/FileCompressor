// Runs the list one file at a time and reports progress. Used by the Windows app (main process).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Fail, Skip } = require("./errors");
const media = require("./media");
const image = require("./image");
const pdf = require("./pdf");
const office = require("./office");

const MB = 1024 * 1024;

/** A .ts file is a video only if it starts like one (MPEG transport stream); otherwise it's TypeScript code. */
function looksLikeTs(file) {
  let fd;
  try { fd = fs.openSync(file, "r"); const b = Buffer.alloc(1); return fs.readSync(fd, b, 0, 1, 0) === 1 && b[0] === 0x47; }
  catch (_) { return false; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) { /* */ } }
}

function kindOf(file) {
  const e = path.extname(file).slice(1).toLowerCase();
  if (e === "ts" && !looksLikeTs(file)) return null;
  if (media.VIDEO_EXT.includes(e)) return "video";
  if (media.AUDIO_EXT.includes(e)) return "audio";
  if (image.IMAGE_EXT.includes(e)) return "image";
  if (e === "pdf") return "pdf";
  if (office.OFFICE_EXT.includes(e)) return "office";
  return null;
}

/** Files from paths the user picked or dropped (folders are opened, up to 3 levels). */
function expand(paths, depth = 0) {
  const out = [], skipped = [];
  for (const p of paths) {
    let st;
    try { st = fs.statSync(p); } catch (_) { continue; }
    if (st.isDirectory()) {
      if (depth > 2) continue;
      const base = path.basename(p);
      if (depth > 0 && (base === "Compressed" || base === "Original" || base.startsWith("."))) continue;
      let names = [];
      try { names = fs.readdirSync(p); } catch (_) { continue; }
      const r = expand(names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(n => path.join(p, n)), depth + 1);
      out.push(...r.files); skipped.push(...r.skipped);
    } else if (st.isFile()) {
      const kind = kindOf(p);
      if (kind) out.push({ path: p, name: path.basename(p), size: st.size, kind });
      else if (depth === 0) skipped.push(path.basename(p));
    }
  }
  return { files: out, skipped };
}

function uniquePath(dir, base, ext) {
  let p = path.join(dir, `${base}.${ext}`);
  for (let k = 2; fs.existsSync(p); k++) p = path.join(dir, `${base} (${k}).${ext}`);
  return p;
}
function moveFile(from, to) {
  try { fs.renameSync(from, to); }
  catch (e) {
    if (e.code !== "EXDEV") throw e;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

// ------------------------------------------------------------------ what went wrong, in plain words
function diagnose(msg, kind) {
  const m = String(msg || "").toLowerCase();
  const D = (title, causes, tips) => ({ title, causes, tips });
  if (m.includes("ffmpeg is missing")) return D("The video engine is missing", ["The ffmpeg.exe file next to the program was removed or blocked by the antivirus."], ["Extract the whole zip again and keep every file in the folder.", "If the antivirus quarantined ffmpeg.exe, restore it and allow it."]);
  if (m.includes("password")) return D("The file is locked with a password", ["The file is protected, so its content can't be read or rewritten."], ["Open it with the password and save or print a copy without protection, then try again."]);
  if (m.includes("trim leaves")) return D("The trim is too short", ["Start and end are less than half a second apart."], ["Open the file's options and set a longer part to keep."]);
  if (m.includes("needs at least")) {
    const x = /(\d+) min long, it needs at least (\d+) MB/.exec(msg) || ["", "?", "?"];
    return D("The size you picked is too small for this video", [`This video is ${x[1]} min long: at this size it needs at least ${x[2]} MB.`], ["Pick a bigger size in MB, or a higher percentage.", "Or trim it to the part you need (file options, Trim)."]);
  }
  if (m.includes("target too small")) return D("The size you picked is too small", ["At that size there are too few bits per second left for a watchable video or audio."], ["Pick a higher percentage or a bigger size in MB.", kind === "video" ? "Or lower the resolution yourself in the Video block." : "Or convert it to Opus, which sounds better at small sizes."]);
  if (m.includes("no audio") || m.includes("no streams")) return D("There's no sound in this file", ["The file has no audio track to compress or extract."], ["If it's a video, choose a video format instead of MP3/M4A."]);
  if (m.includes("couldn't read the length")) return D("The file couldn't be read", ["The file may be damaged or only partly downloaded."], ["Check that the file plays correctly in a player.", "Try 'Convert only' to MP4 first, then compress the converted file."]);
  if (m.includes("enospc") || m.includes("no space")) return D("The disk is full", ["There isn't enough free space to write the compressed copy."], ["Free up some space or choose another output folder."]);
  if (m.includes("eacces") || m.includes("eperm") || m.includes("ebusy")) return D("Windows didn't allow writing the file", ["The output folder may be read-only or protected, or the file is open in another program."], ["Close programs that use the file.", "Choose another output folder with 'Change folder'."]);
  if (m.includes("enoent")) return D("The file isn't there anymore", ["It was moved, renamed or deleted after it was added to the list."], ["Remove it from the list and add it again."]);
  if (m.includes("couldn't open this picture")) return D("The picture couldn't be opened", ["The file may be damaged, or not really an image despite its extension.", "Some rare variants (unusual TIFF or HEIC flavours) aren't supported."], ["Open it in Photos or Paint, save it again as JPG or PNG, then retry."]);
  if (m.includes("valid office")) return D("The Office file couldn't be opened", ["It may be protected with a password.", "It may be an old .doc/.ppt/.xls file renamed to .docx/.pptx/.xlsx."], ["Open it in Word, PowerPoint or Excel and save a fresh .docx/.pptx/.xlsx copy."]);
  if (m.includes("open this pdf")) return D("The PDF couldn't be opened", ["The file may be damaged or incomplete (for example an interrupted download or copy)."], ["Check that the file opens correctly in a PDF reader.", "Print it to a new PDF, then try again."]);
  if (m.includes("memory") || m.includes("allocation") || /\b(m|re|c)alloc\b/.test(m)) return D("Not enough memory", ["The file is very large (for example a huge photo or PDF)."], ["Close other programs and try again, or process this file on its own."]);
  if (m.includes("ffmpeg could not process")) return D("The video/audio engine couldn't read or write this file", ["It may use an unusual codec, or be copy-protected (DRM, like purchased movies).", "The file may have broken timestamps or an unusual structure."], ["Check that the file plays correctly in a player.", "Use 'Convert only' to MP4 first, then compress the converted file."]);
  return D("Something unexpected went wrong", ["The file may be damaged or in a variant the program doesn't handle."], ["Try the file again on its own."]);
}
function skipReason(msg) {
  const m = String(msg || "");
  if (m === "signed") return "Digitally signed: left untouched so the signature stays valid";
  if (m === "stopped") return "Stopped, original untouched";
  if (m === "same format") return "Already in that format";
  if (m === "below target") return "Already below the size you picked";
  if (m === "already well compressed") return "Already well compressed, couldn't make it smaller";
  if (m === "cannot convert") return "PDF and Office files can only be compressed";
  return m;
}

// ------------------------------------------------------------------ what is inside a file (for the tick boxes)
async function inspect(file, kind) {
  try {
    if (kind === "pdf") return await pdf.inspect(file);
    if (kind === "image") return await image.inspect(file);
    if (kind === "video" || kind === "audio") return await media.inspect(file);
    if (kind === "office") return await office.inspect(file);
  } catch (_) { /* */ }
  return {};
}

// ------------------------------------------------------------------ saving a result in Compressed (and the original in Original)
function finalize(it, resultPath, s) {
  // 1.9.0: the compressed copy goes straight into the chosen folder; the original is never moved or copied
  const outRoot = s.outputDir;
  const base = path.basename(it.path, path.extname(it.path));
  fs.mkdirSync(outRoot, { recursive: true });
  const outExt = path.extname(resultPath).slice(1);
  const dest = uniquePath(outRoot, base + "_compressed", outExt);
  moveFile(resultPath, dest);
  return { dest, origTo: "", note: "" };
}

/** Put the original back where it was (and remove the compressed copy if asked). */
function restore(entry, removeCopy) {
  if (entry.origTo && fs.existsSync(entry.origTo)) {
    let back = entry.path;
    if (fs.existsSync(back)) back = uniquePath(path.dirname(back), path.basename(back, path.extname(back)) + " (restored)", path.extname(back).slice(1));
    fs.mkdirSync(path.dirname(back), { recursive: true });
    moveFile(entry.origTo, back);
    entry.path = back;
  } else if (!fs.existsSync(entry.path)) throw new Error("The original isn't in the Original folder anymore.");
  if (removeCopy && entry.out && fs.existsSync(entry.out)) fs.unlinkSync(entry.out);
  return entry.path;
}

// ------------------------------------------------------------------ the runner
/** The folder for half-made files: main.js gives one inside the save folder (workDir), the TEMP folder is only the way out. */
function workIn(base, name) {
  try { const d = path.join(base.workDir, name); fs.mkdirSync(d, { recursive: true }); return d; }
  catch (_) { const d = path.join(TEMP_WORK, String(process.pid), name); fs.mkdirSync(d, { recursive: true }); return d; }
}
const TEMP_WORK = path.join(os.tmpdir(), "FileCompressor-work");

// one file, several names
const SAME_FORMAT = { jpeg: "jpg", jfif: "jpg", m4v: "mp4", aac: "m4a" };
/** True when the settings ask for another format than the one the file has. */
function otherFormat(kind, ext, s) {
  const want = { video: s.videoFormat, image: s.imageFormat, audio: s.audioFormat }[kind];
  return !!want && want !== "keep" && want !== (SAME_FORMAT[ext] || ext);
}

class Runner {
  constructor({ ffmpeg, send }) {
    media.setBinary(ffmpeg);
    this.send = send;
    this.ctrl = null;
    this.running = false;
  }
  abort() { if (this.ctrl) this.ctrl.abort(); }

  async start(items, base) {
    if (this.running) return;
    this.running = true;
    this.ctrl = new AbortController();
    const signal = this.ctrl.signal;
    const outRoot = base.outputDir;
    const tally = { done: 0, saved: 0 };
    try {
      // 1.13.2: photos, songs, PDFs and Office files go a few at a time (each uses one or two cores); a video uses
      // every core, so it runs alone: the ones before it finish first, the ones after it wait
      const LIGHT = Math.max(2, Math.min(4, Math.floor(os.cpus().length / 2)));
      const active = new Set();
      for (const it of items) {
        if (signal.aborted) { this.send("item", { id: it.id, status: "skipped", reason: skipReason("stopped") }); continue; }
        const heavy = it.kind === "video";
        if (heavy) await Promise.all(active);
        else while (active.size >= LIGHT) await Promise.race(active);
        if (signal.aborted) { this.send("item", { id: it.id, status: "skipped", reason: skipReason("stopped") }); continue; }
        const job = this.one(it, base, signal, tally)
          .catch((e) => this.send("item", { id: it.id, status: "failed", error: String((e && e.message) || e) }))
          .finally(() => active.delete(job));
        active.add(job);
        if (heavy) await job;
      }
      await Promise.all(active);
    } finally {
      this.running = false;
      this.send("finished", { done: tally.done, saved: tally.saved, stopped: signal.aborted, outRoot, preview: !!base.preview });
      this.ctrl = null;
    }
  }

  /** One file, from start to "done" / "skipped" / "failed". Never throws. */
  async one(it, base, signal, tally) {
    const s = { ...base, ...(it.over || {}), ...(it.trim || {}) };
    const tmp = fs.mkdtempSync(path.join(workIn(base, "jobs"), "j"));
    const send = (patch) => this.send("item", { id: it.id, ...patch });
    let lastP = -1;
    const ctx = {
      tmp, signal,
      stage: (t) => send({ status: "working", stage: t }),
      progress: (p) => { const r = Math.round(p * 100); if (r !== lastP) { lastP = r; send({ progress: p }); } },
    };
    send({ status: "working", stage: "Starting", progress: 0 });
    try {
      const st = fs.statSync(it.path);
      const ext = path.extname(it.path).slice(1).toLowerCase();
      const tmpOut = path.join(tmp, "out." + (ext || "bin"));
      const wanted = s.mode === "PERCENT" ? st.size * s.percent / 100 : s.mode === "SIZE" ? s.targetBytes : 0;
      // something else than size was asked (trim, exact pixels, no EXIF, mono, grey...): never skip as "already small"
      const extra = !!(it.trim && (it.trim.trimStart || it.trim.trimEnd)) || (it.kind === "image" && (s.photoResize || s.photoStripExif)) || (it.kind === "audio" && s.audioMono) || (it.kind === "pdf" && s.pdfGray);
      // over this the engines try again, and say so when it can't be reached: a size is a limit, a percentage is "about"
      ctx.limit = s.mode === "PERCENT" ? wanted * 1.02 : wanted;
      const convert = { video: media.convertVideo, audio: media.convertAudio, image: image.convert }[it.kind];
      const below = s.mode === "SIZE" && st.size <= wanted, other = otherFormat(it.kind, ext, s);
      let target = wanted;
      let r;
      if (s.mode === "CONVERT") {
        if (!convert) throw new Skip("cannot convert");
        r = await convert(it.path, tmpOut, s, ctx);
      } else {
        if (below) {
          if (s.skipSmaller !== false && !extra) {
            if (!other) throw new Skip("below target");
            r = await convert(it.path, tmpOut, s, ctx);   // already small enough, but another format was asked
            if (r.size > wanted) r = null;                // the new format made it too big: squeezed to the size, below
          } else target = st.size * (it.kind === "pdf" || it.kind === "office" ? 1 : 0.95);
        }
        if (!r) {
          const fn = { video: media.compressVideo, audio: media.compressAudio, image: image.compress, pdf: pdf.compress, office: office.compress }[it.kind];
          r = await fn(it.path, tmpOut, s, target, ctx);
          if (r.size >= st.size && !extra && !(below && other)) throw new Skip("already well compressed");
        }
      }
      tally.done++; tally.saved += Math.max(0, st.size - r.size);
      if (s.preview) {
        // keep the result aside until the user looks at it and says "Save"
        const keep = workIn(base, "preview/" + it.id + "-" + Date.now());
        const held = path.join(keep, path.basename(it.path, path.extname(it.path)) + "_compressed" + path.extname(r.out));
        moveFile(r.out, held);
        send({ status: "review", progress: 1, newSize: r.size, oldSize: st.size, held, note: r.note || "" });
      } else {
        const f = finalize(it, r.out, s);
        send({ status: "done", progress: 1, newSize: r.size, oldSize: st.size, out: f.dest, origTo: f.origTo, note: [r.note, f.note].filter(Boolean).join(". ") });
      }
    } catch (e) {
      if (e instanceof Skip) send({ status: "skipped", reason: skipReason(e.message) });
      else {
        const msg = String((e && e.message) || e);
        send({ status: "failed", error: msg, why: diagnose(msg, it.kind) });
      }
    } finally {
      // at once: the app closes this process as soon as the list is finished
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (_) { /* cleaned at the next start */ }
    }
  }
}

const ALL_EXT = [...media.VIDEO_EXT, ...media.AUDIO_EXT, ...image.IMAGE_EXT, "pdf", ...office.OFFICE_EXT];

module.exports = { Runner, expand, kindOf, ALL_EXT, inspect, finalize, restore, moveFile, TEMP_WORK };
