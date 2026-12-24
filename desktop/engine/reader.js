// Background process: looks inside files (details, thumbnails, before/after pictures) so the window never freezes.
const { inspect } = require("./index");
const media = require("./media");
const image = require("./image");
const pdf = require("./pdf");
const JOBS = { inspect, previewPng: image.previewPng, renderPage: pdf.renderPage };
process.parentPort.on("message", async (e) => {
  const { id, what, args, ffmpeg } = e.data;
  if (ffmpeg) { media.setBinary(ffmpeg); return; }
  try { process.parentPort.postMessage({ id, ok: await JOBS[what](...args) }); }
  catch (err) { process.parentPort.postMessage({ id, error: String((err && err.message) || err) }); }
});
