// Hashirama content script. Images are discovered in DOM order and queued serially.
let isSaving = false;
let counter = 1;
let currentPrefix = "";
let filters = { minBytes: 200000, maxBytes: 0, extensions: ["jpg", "jpeg", "png", "webp"] };
const seen = new Set();
let queue = Promise.resolve();
let observer = null, scanInterval = null, scrollInterval = null, loadListener = null;
let automaticScroll = false;
let sessionCountBase = 0;
const blobCache = new Map();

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
  chrome.runtime.sendMessage({
    action: "updateCounter", saved: sessionCountBase + seen.size, stopped, active: isSaving,
    nextCounter: counter, autoScroll: automaticScroll, prefix: currentPrefix,
    minBytes: filters.minBytes, maxBytes: filters.maxBytes, extensions: filters.extensions
  }).catch(() => {});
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
const extensionFromMime = mime => ({
  "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png",
  "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
  "image/bmp": "bmp", "image/tiff": "tif", "image/svg+xml": "svg",
  "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico"
})[String(mime || "").split(";")[0].trim().toLowerCase()] || "";
async function sniffImageExtension(blob) {
  if (blob.type) {
    const fromMime = extensionFromMime(blob.type);
    if (fromMime) return fromMime;
  }
  // Some sites create object URLs from Blobs without setting a MIME type.
  // Inspect the file signature as a fallback so these images can still be saved.
  try {
    const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    const starts = (...signature) => signature.every((byte, index) => bytes[index] === byte);
    if (starts(0xFF, 0xD8, 0xFF)) return "jpg";
    if (starts(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return "png";
    if (starts(0x47, 0x49, 0x46, 0x38)) return "gif";
    if (starts(0x42, 0x4D)) return "bmp";
    if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
    if (String.fromCharCode(...bytes.slice(4, 12)).includes("ftypavif")) return "avif";
    if (String.fromCharCode(...bytes.slice(0, 4)) === "<svg") return "svg";
  } catch (error) {
    log("Could not inspect blob signature:", error);
  }
  return "";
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
  let ext = extensionOf(src);
  let size = 0;
  let downloadUrl = src;

  // A blob: URL has no filename extension. Fetch its bytes first, then derive
  // the real extension from the Blob MIME type (or its file signature).
  if (src.startsWith("blob:")) {
    try {
      // Prefer the Blob captured when createObjectURL was called. It remains
      // available even if the page revokes the URL before our scan completes.
      let blob = blobCache.get(src);

      // The DOM can expose the object URL just before the MAIN-world bridge
      // message arrives. Wait briefly for the original Blob before fetching a
      // URL that the page may already have revoked.
      if (!blob) {
        for (let attempt = 0; attempt < 20 && !blob; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
          blob = blobCache.get(src);
        }
      }
      if (!blob) {
        const response = await fetch(src);
        if (!response.ok) throw new Error(`Blob fetch failed: ${response.status}`);
        blob = await response.blob();
      }
      if (!blob || typeof blob.size !== "number") {
        throw new Error("Captured object is not a readable Blob");
      }
      size = blob.size;
      ext = await sniffImageExtension(blob);
      if (!ext) {
        log("Skipped blob: unable to determine image format", { sequence, mimeType: blob.type, size, src });
        return;
      }
      if (!filters.extensions.includes(ext)) {
        log("Skipped blob extension", { sequence, ext, mimeType: blob.type, src }); return;
      }
      downloadUrl = await blobToDataUrl(blob);
      log("Blob image prepared", { sequence, ext, mimeType: blob.type, size, src });
    } catch (error) {
      log("Blob conversion failed", { sequence, src, error }); return;
    }
  } else {
    if (!filters.extensions.includes(ext)) {
      log("Skipped extension", { sequence, ext, src }); return;
    }
    size = await determineSize(src);
  }

  if ((filters.minBytes > 0 && size > 0 && size < filters.minBytes) ||
      (filters.maxBytes > 0 && size > 0 && size > filters.maxBytes)) {
    log("Skipped size", { sequence, size, src }); return;
  }
  if ((filters.minBytes > 0 || filters.maxBytes > 0) && size === 0)
    log("Size unknown; image accepted because its size could not be measured", { sequence, src });

  if (!isSaving) { log("Session stopped before dispatch", { sequence, src }); return; }

  const filename = filenameFor(ext);
  log("Dispatching download in discovery order", { sequence, filename, size, src, isBlob: src.startsWith("blob:") });
  const response = await chrome.runtime.sendMessage({ action: "download", url: downloadUrl, filename });
  if (response?.success) log("Download accepted", { sequence, filename, downloadId: response.downloadId });
  else log("Download request failed", { sequence, filename, error: response?.error });
  publish();
}
function enqueue(src) {
  // Some viewers expose wrapper objects while swapping images. Only strings
  // are valid URL candidates; do not pass objects to extension detection.
  if (typeof src !== "string") {
    if (src != null) log("Ignored non-string image source", { sourceType: typeof src, source: src });
    return;
  }
  src = src.trim();
  if (!isSaving || !src || seen.has(src)) return;
  seen.add(src);
  const sequence = seen.size;
  if (src.startsWith("blob:")) log("Discovered Blob image URL", { sequence, src, cached: blobCache.has(src) });
  // Serial chain preserves request/discovery order even when individual images
  // require asynchronous size checks or blob conversion.
  queue = queue.then(() => processImage(src, sequence)).catch(error => log("Queue item failed", sequence, error));
}
function scanAllImages() {
  if (!isSaving) return;

  // <img> and <source> cover ordinary images and responsive picture/srcset use.
  document.querySelectorAll("img, source").forEach(element => {
    if (element.currentSrc) enqueue(element.currentSrc);
    if (element.src) enqueue(element.src);
    const srcset = element.getAttribute("srcset") || "";
    srcset.split(",").forEach(candidate => {
      const value = candidate.trim().split(/\s+/)[0];
      if (value) enqueue(value);
    });
  });

  // Some readers render pages as CSS background images rather than <img> tags.
  // Scan inline styles first (cheap), then computed styles for visible elements.
  document.querySelectorAll("[style]").forEach(element => {
    const styleText = element.getAttribute("style") || "";
    for (const match of styleText.matchAll(/url\([\"']?(blob:[^\"')]+)[\"']?\)/gi)) enqueue(match[1]);
  });
  for (const element of document.querySelectorAll("body *")) {
    const value = getComputedStyle(element).backgroundImage;
    if (!value || value === "none" || !value.includes("blob:")) continue;
    for (const match of value.matchAll(/url\([\"']?(blob:[^\"')]+)[\"']?\)/gi)) enqueue(match[1]);
  }
}
function setAutomaticScroll(enabled) {
  automaticScroll = Boolean(enabled);
  if (scrollInterval !== null) clearInterval(scrollInterval);
  scrollInterval = null;
  if (isSaving && automaticScroll) {
    scrollInterval = setInterval(() => {
      if (!isSaving || !automaticScroll) return;
      window.scrollBy(0, Math.max(1, window.innerHeight * 0.9));
      scanAllImages();
    }, 700);
  }
  log("Automatic scroll changed", { enabled: automaticScroll, active: isSaving });
}
function startMonitoring(options = {}) {
  if (isSaving) stopMonitoring();
  currentPrefix = options.prefix || "";
  filters = {
    minBytes: Math.max(0, Number(options.minBytes) || 0),
    maxBytes: Math.max(0, Number(options.maxBytes) || 0),
    extensions: Array.isArray(options.extensions) ? options.extensions.map(x => String(x).toLowerCase().replace(/^\./, "")) : ["jpg","jpeg","png","webp"]
  };
  automaticScroll = options.autoScroll !== false;
  isSaving = true;
  counter = Math.max(1, Number(options.counterStart) || 1);
  sessionCountBase = Math.max(0, Number(options.countBase) || 0);
  seen.clear(); queue = Promise.resolve();
  log("Session started", { prefix: currentPrefix, filters, counterStart: counter, countBase: sessionCountBase });
  // Crucial: scan synchronously at start, including images already on screen.
  scanAllImages();
  observer = new MutationObserver(scanAllImages);
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src","srcset","style","class"] });
  loadListener = event => { if (event.target instanceof HTMLImageElement) scanAllImages(); };
  document.addEventListener("load", loadListener, true);
  scanInterval = setInterval(scanAllImages, 500);
  if (automaticScroll) {
    scrollInterval = setInterval(() => {
      if (!isSaving || !automaticScroll) return;
      window.scrollBy(0, Math.max(1, window.innerHeight * 0.9));
      scanAllImages();
    }, 700);
  }
  log("Automatic scroll setting", { enabled: automaticScroll });
  // Process captured Blob URLs even when a custom viewer does not expose them
  // through a normal <img> or CSS background.
  for (const url of blobCache.keys()) enqueue(url);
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
// Receive structured-cloned Blob objects from the MAIN-world bridge.
window.addEventListener("message", event => {
  const data = event.data;
  if (event.source !== window || data?.source !== "hashirama-blob-bridge" ||
      data.type !== "created" || typeof data.url !== "string" ||
      !data.url.startsWith("blob:") || !data.blob ||
      typeof data.blob.size !== "number" || typeof data.blob.slice !== "function" ||
      typeof data.blob.arrayBuffer !== "function") return;
  blobCache.set(data.url, data.blob);
  log("Captured page Blob object", { url: data.url, size: data.blob.size, mimeType: data.blob.type || data.mimeType || "" });

  // Queue the captured Blob directly. Japscan may create it after a JavaScript
  // action and render it through a custom viewer, without a discoverable <img>.
  if (isSaving) enqueue(data.url);

  // Also inspect the DOM in case the URL is assigned to an image afterwards.
  if (isSaving) scanAllImages();
});
// Ask the MAIN-world bridge to replay Blob URLs created before this listener
// was installed (the bridge starts at document_start; this script at idle).
window.postMessage({ source: "hashirama-blob-bridge", type: "request-existing" }, "*");

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "start") {
    startMonitoring(message.options || {});
    sendResponse({ success: true, active: true });
  } else if (message.action === "stop") {
    stopMonitoring(); sendResponse({ success: true, active: false, saved: sessionCountBase + seen.size });
  } else if (message.action === "setAutoScroll") {
    setAutomaticScroll(message.enabled);
    sendResponse({ success: true, enabled: automaticScroll });
  } else if (message.action === "getContentState") {
    sendResponse({ active: isSaving, saved: sessionCountBase + seen.size, nextCounter: counter,
      autoScroll: automaticScroll, prefix: currentPrefix, minBytes: filters.minBytes,
      maxBytes: filters.maxBytes, extensions: filters.extensions });
  }
});
log("Content script ready", location.href);


async function restoreSessionAfterNavigation() {
  try {
    const state = await chrome.runtime.sendMessage({ action: "getSessionState" });
    if (!state?.active || isSaving) return;
    log("Resuming saved session after page navigation", {
      url: location.href, nextCounter: state.nextCounter, saved: state.saved
    });
    startMonitoring({
      prefix: state.prefix || "",
      minBytes: state.minBytes || 0,
      maxBytes: state.maxBytes || 0,
      extensions: Array.isArray(state.extensions) ? state.extensions : ["jpg", "jpeg", "png", "webp"],
      autoScroll: state.autoScroll !== false,
      counterStart: state.nextCounter || 1,
      countBase: state.saved || 0
    });
  } catch (error) {
    log("Could not restore session after navigation:", error);
  }
}
restoreSessionAfterNavigation();
