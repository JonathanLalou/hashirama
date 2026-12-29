// Hashirama content script. Images are discovered in DOM order and queued serially.
let isSaving = false;
let counter = 1;
let currentPrefix = "";
let filters = { minBytes: 0, maxBytes: 0, extensions: ["jpg", "jpeg", "png", "webp"] };
const seen = new Set();
let queue = Promise.resolve();
let observer = null, scanInterval = null, scrollInterval = null, loadListener = null;

const log = (...args) => console.log("[Hashirama][Content]", ...args);
const pad = n => String(n).padStart(4, "0");
const sanitize = value => value.replace(/[<>:"/\\|?*]/g, "_").replace(/[. ]+$/g, "");
const extensionOf = value => {
  try {
    const pathname = new URL(value, location.href).pathname;
    const match = pathname.match(/\.([a-z0-9]+)$/i);
    return match ? match[1].toLowerCase() : "";
  } catch { return ""; }
};
const filenameFor = ext => `${currentPrefix ? sanitize(currentPrefix) + "_" : ""}${pad(counter++)}.${ext}`;

function publish(stopped = !isSaving) {
  chrome.runtime.sendMessage({ action: "updateCounter", saved: seen.size, stopped }).catch(() => {});
}
function resourceSize(src) {
  const entries = performance.getEntriesByName(src);
  const entry = entries[entries.length - 1];
  return entry?.encodedBodySize || entry?.decodedBodySize || 0;
}
async function determineSize(src) {
  const known = resourceSize(src);
  if (known) return known;
  // Best effort: cross-origin servers may disallow this request. Unknown sizes are
  // accepted unless a minimum/maximum filter is configured.
  try {
    const response = await fetch(src, { method: "HEAD", cache: "force-cache" });
    const length = Number(response.headers.get("content-length"));
    return Number.isFinite(length) && length > 0 ? length : 0;
  } catch (error) {
    log("Could not determine byte size; applying extension filter only:", src, error);
    return 0;
  }
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
}
async function processImage(src, sequence) {
  const ext = extensionOf(src);
  if (!filters.extensions.includes(ext)) {
    log("Skipped extension", { sequence, ext, src }); return;
  }
  const size = await determineSize(src);
  if ((filters.minBytes > 0 && size > 0 && size < filters.minBytes) ||
      (filters.maxBytes > 0 && size > 0 && size > filters.maxBytes)) {
    log("Skipped size", { sequence, size, src }); return;
  }
  if ((filters.minBytes > 0 || filters.maxBytes > 0) && size === 0)
    log("Size unknown; image accepted because its size could not be measured", { sequence, src });

  let downloadUrl = src;
  if (src.startsWith("blob:")) {
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`Blob fetch failed: ${response.status}`);
      downloadUrl = await blobToDataUrl(await response.blob());
    } catch (error) {
      log("Blob conversion failed", { sequence, src, error }); return;
    }
  }
  if (!isSaving) { log("Session stopped before dispatch", { sequence, src }); return; }

  const filename = filenameFor(ext);
  log("Dispatching download in discovery order", { sequence, filename, size, src });
  const response = await chrome.runtime.sendMessage({ action: "download", url: downloadUrl, filename });
  if (response?.success) log("Download accepted", { sequence, filename, downloadId: response.downloadId });
  else log("Download request failed", { sequence, filename, error: response?.error });
  publish();
}
function enqueue(src) {
  if (!isSaving || !src || seen.has(src)) return;
  seen.add(src);
  const sequence = seen.size;
  // Serial chain preserves request/discovery order even when individual images
  // require asynchronous size checks or blob conversion.
  queue = queue.then(() => processImage(src, sequence)).catch(error => log("Queue item failed", sequence, error));
}
function scanAllImages() {
  if (!isSaving) return;
  document.querySelectorAll("img").forEach(img => enqueue(img.currentSrc || img.src));
}
function startMonitoring(options = {}) {
  if (isSaving) stopMonitoring();
  currentPrefix = options.prefix || "";
  filters = {
    minBytes: Math.max(0, Number(options.minBytes) || 0),
    maxBytes: Math.max(0, Number(options.maxBytes) || 0),
    extensions: Array.isArray(options.extensions) ? options.extensions.map(x => String(x).toLowerCase().replace(/^\./, "")) : ["jpg","jpeg","png","webp"]
  };
  isSaving = true; counter = 1; seen.clear(); queue = Promise.resolve();
  log("Session started", { prefix: currentPrefix, filters });
  // Crucial: scan synchronously at start, including images already on screen.
  scanAllImages();
  observer = new MutationObserver(scanAllImages);
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src","srcset"] });
  loadListener = event => { if (event.target instanceof HTMLImageElement) scanAllImages(); };
  document.addEventListener("load", loadListener, true);
  scanInterval = setInterval(scanAllImages, 500);
  scrollInterval = setInterval(() => {
    if (!isSaving) return;
    window.scrollBy(0, Math.max(1, window.innerHeight * 0.9));
    scanAllImages();
  }, 700);
  publish(false);
}
function stopMonitoring() {
  isSaving = false;
  observer?.disconnect(); observer = null;
  if (scanInterval !== null) clearInterval(scanInterval); scanInterval = null;
  if (scrollInterval !== null) clearInterval(scrollInterval); scrollInterval = null;
  if (loadListener) document.removeEventListener("load", loadListener, true); loadListener = null;
  log("Session stopped; queued items will finish only if already dispatched", { discovered: seen.size });
  publish(true);
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "start") {
    startMonitoring(message.options || {});
    sendResponse({ success: true, active: true });
  } else if (message.action === "stop") {
    stopMonitoring(); sendResponse({ success: true, active: false, saved: seen.size });
  } else if (message.action === "getContentState") {
    sendResponse({ active: isSaving, saved: seen.size });
  }
});
log("Content script ready", location.href);
