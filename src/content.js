// content.js — lifecycle-safe image saver for Manifest V3.

let isSaving = false;
let counter = 1;
let currentPrefix = "";

const downloaded = new Set();
let observer = null;
let scanInterval = null;
let scrollInterval = null;
let loadListener = null;

function pad(num) {
  return String(num).padStart(4, "0");
}

function sanitizeFilename(name) {
  return name.replace(/[<>:"/\\|?*]/g, "_").replace(/[. ]+$/g, "");
}

function makeFilename() {
  const prefix = currentPrefix ? `${sanitizeFilename(currentPrefix)}_` : "";
  return `${prefix}${pad(counter)}.webp`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Unable to read image blob"));
    reader.readAsDataURL(blob);
  });
}

function publishCounter(stopped = false) {
  chrome.runtime.sendMessage({
    action: "updateCounter",
    saved: downloaded.size,
    stopped
  });
}

async function downloadImage(src) {
  if (!isSaving || !src || downloaded.has(src)) return;

  // Reserve the URL immediately so overlapping scans cannot queue it twice.
  downloaded.add(src);

  let downloadUrl = src;
  if (src.startsWith("blob:")) {
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`Blob fetch failed: ${response.status}`);
      downloadUrl = await blobToDataUrl(await response.blob());
    } catch (error) {
      downloaded.delete(src);
      console.error("[ImageSaver] Blob conversion failed:", error);
      return;
    }
  }

  // The user may have stopped saving while a blob was being converted.
  if (!isSaving) {
    downloaded.delete(src);
    return;
  }

  const filename = makeFilename();

  chrome.runtime.sendMessage(
    { action: "download", url: downloadUrl, filename },
    (response) => {
      if (chrome.runtime.lastError) {
        console.error("[ImageSaver] Download request failed:", chrome.runtime.lastError.message);
        downloaded.delete(src);
        return;
      }

      if (response?.error || !response?.success) {
        console.error("[ImageSaver] Download failed:", response?.error || "Unknown error");
        downloaded.delete(src);
        return;
      }

      console.log(`[ImageSaver] Download queued: ${filename}`);
      publishCounter();
    }
  );

  // Number is consumed when a download request is successfully dispatched.
  counter += 1;
  publishCounter();
}

function scanAllImages() {
  if (!isSaving) return;

  document.querySelectorAll("img").forEach((img) => {
    // currentSrc accounts for the actual selected srcset candidate.
    const src = img.currentSrc || img.src;
    if (src) void downloadImage(src);
  });
}

function startMonitoring(prefix = "") {
  // Starting twice must not create additional observers or timers.
  if (isSaving) {
    currentPrefix = prefix;
    return;
  }

  isSaving = true;
  currentPrefix = prefix;
  counter = 1;
  downloaded.clear();

  console.log(`[ImageSaver] Monitoring started. Prefix: "${currentPrefix}"`);

  observer = new MutationObserver(() => scanAllImages());
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src", "srcset"]
  });

  // Capture image load events once for this session.
  loadListener = (event) => {
    if (event.target instanceof HTMLImageElement) scanAllImages();
  };
  document.addEventListener("load", loadListener, true);

  // A single periodic scan catches lazy-loaded and otherwise missed images.
  scanInterval = window.setInterval(scanAllImages, 400);

  // Scroll to trigger lazy loading. The interval is always cleared on stop.
  scrollInterval = window.setInterval(() => {
    if (!isSaving) return;
    window.scrollBy(0, Math.max(1, window.innerHeight * 0.9));
    scanAllImages();
  }, 700);

  // Scan only after an explicit Start command.
  scanAllImages();
  window.setTimeout(scanAllImages, 200);
  window.setTimeout(scanAllImages, 600);
}

function stopMonitoring() {
  if (!isSaving) {
    publishCounter(true);
    return;
  }

  isSaving = false;

  if (observer) {
    observer.disconnect();
    observer = null;
  }

  if (scanInterval !== null) {
    window.clearInterval(scanInterval);
    scanInterval = null;
  }

  if (scrollInterval !== null) {
    window.clearInterval(scrollInterval);
    scrollInterval = null;
  }

  if (loadListener) {
    document.removeEventListener("load", loadListener, true);
    loadListener = null;
  }

  console.log(`[ImageSaver] Monitoring stopped. Download requests: ${downloaded.size}`);
  publishCounter(true);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "start") {
    startMonitoring(message.prefix || "");
    sendResponse?.({ success: true, active: isSaving });
  } else if (message.action === "stop") {
    stopMonitoring();
    sendResponse?.({ success: true, active: false, saved: downloaded.size });
  }
});

// Deliberately no initial scan and no fetch monkey-patching here.
// Content scripts run in an isolated world, so replacing window.fetch here
// does not reliably intercept fetch calls made by the page's own JavaScript.
