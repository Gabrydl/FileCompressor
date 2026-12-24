// Auto-update for the Windows app. Runs in the main process, as soon as the page is ready.
// 1. asks GitHub for the latest release, 2. if it is newer the page asks the user (inside the app), 3. downloads the new
// Setup with a progress bar in the page, 4. runs it silently: it closes the app, installs over it (settings are kept) and
// opens it again. The portable version only gets a link to the new zip. Every failure (offline, rate limit...) is silent.
const { app, BrowserWindow } = require("electron");
const https = require("https");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

function tuple(s) { return (String(s || "").match(/\d+/g) || ["0"]).slice(0, 3).map(Number); }
function isNewer(a, b) {
  const x = tuple(a), y = tuple(b);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "auto-updater", Accept: "application/vnd.github+json" }, timeout: 15000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { body += c; });
      res.on("end", () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

function download(url, dest, onProgress, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "auto-updater" }, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
        res.resume();
        return resolve(download(res.headers.location, dest, onProgress, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error("HTTP " + res.statusCode)); }
      const total = +res.headers["content-length"] || 0;
      let got = 0;
      const out = fs.createWriteStream(dest);
      res.on("data", (c) => { got += c.length; if (total) onProgress(got / total); });
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve()));
      out.on("error", reject);
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}


/**
 * 1.10: the question and the progress are shown inside the app (main.js sends them to the page), no Windows dialog.
 * check() -> { version, current, portable, page, url } or null. Every failure (offline, rate limit...) is silent.
 * opts: { repo: "owner/Name", asset: "Name-Setup.exe", name: "Name" }
 */
const FLAG = (name) => path.join(os.tmpdir(), `${name}-updating.flag`);
// installed with the Setup (it leaves "Uninstall Name.exe" next to the program) or the portable folder
const isPortable = (name) => !fs.existsSync(path.join(path.dirname(app.getPath("exe")), `Uninstall ${name}.exe`));

async function check(opts) {
  if (!app.isPackaged || process.platform !== "win32" || !opts.repo) return null;
  try {
    const rel = await getJson(`https://api.github.com/repos/${opts.repo}/releases/latest`);
    const asset = (rel.assets || []).find((a) => a.name.toLowerCase() === opts.asset.toLowerCase());
    const current = app.getVersion();
    if (!asset || !isNewer(rel.tag_name, current)) return null;
    return { version: tuple(rel.tag_name).join("."), current, portable: isPortable(opts.name), page: rel.html_url || `https://github.com/${opts.repo}/releases/latest`, url: asset.browser_download_url,
      size: asset.size || 0, digest: String(asset.digest || "") };
  } catch (_) { return null; }
}

/** Where the new Setup is downloaded: next to the settings, not in TEMP on C: (main.js empties it at the next start). */
const folder = () => path.join(app.getPath("userData"), "update");

/** Throws unless the file is exactly the one GitHub lists: same size and same SHA-256 ("digest" of the release file). */
async function verify(file, info) {
  if (info.size && fs.statSync(file).size !== info.size) throw new Error("the downloaded Setup has a wrong size");
  if (!/^sha256:[0-9a-f]{64}$/i.test(info.digest)) return;   // GitHub gives it for every file since June 2025
  const h = crypto.createHash("sha256");
  for await (const c of fs.createReadStream(file)) h.update(c);
  if ("sha256:" + h.digest("hex") !== info.digest.toLowerCase()) throw new Error("the downloaded Setup is not the published one (wrong checksum)");
}

/**
 * Downloads the new Setup (onProgress 0..1), checks it, then onInstalling(), then runs it silently: it closes the app, installs over it
 * (settings are kept) and opens it again. A flag file in TEMP tells a FileCompressor opened meanwhile to wait instead of starting.
 */
async function install(opts, info, onProgress, onInstalling, onExit) {
  fs.mkdirSync(folder(), { recursive: true });
  const setup = path.join(folder(), `${opts.name}-Setup-${info.version}.exe`);
  await download(info.url, setup + ".part", onProgress);
  try { await verify(setup + ".part", info); } catch (e) { fs.rmSync(setup + ".part", { force: true }); throw e; }
  fs.renameSync(setup + ".part", setup);
  onProgress(1);
  if (onInstalling) onInstalling();
  await new Promise((r) => setTimeout(r, 1800));   // the page shows "installing, it opens again by itself"
  try { fs.writeFileSync(FLAG(opts.name), String(Date.now())); } catch (_) { /* */ }
  spawn(setup, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"], { detached: true, stdio: "ignore" }).unref();
  for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch (_) { /* */ } }
  if (onExit) onExit();
  app.exit(0);
}

/** True while an update is being installed (the installer removes the flag right before opening the app again). */
function installing(name) {
  try { return Date.now() - fs.statSync(FLAG(name)).mtimeMs < 4 * 60 * 1000; } catch (_) { return false; }
}

module.exports = { check, install, installing, verify, folder, FLAG };
