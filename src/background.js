// Hashirama service worker: opens the side panel and dispatches downloads.
const sessionByTab = new Map();

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch(error => console.error("[Hashirama][Background] Could not configure side panel:", error));
});

chrome.runtime.onStartup?.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch(error => console.error("[Hashirama][Background] Could not configure side panel:", error));
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "download") {
    console.log("[Hashirama][Background] Download request", {
      filename: msg.filename, url: msg.url, tabId: sender.tab?.id
    });
    chrome.downloads.download({
      url: msg.url, filename: msg.filename, saveAs: false, conflictAction: "uniquify"
    }, downloadId => {
      if (chrome.runtime.lastError) {
        console.error("[Hashirama][Background] Download failed:", chrome.runtime.lastError.message);
        sendResponse({ error: chrome.runtime.lastError.message });
      } else {
        console.log(`[Hashirama][Background] Download started: ${msg.filename} (id=${downloadId})`);
        sendResponse({ success: true, downloadId });
      }
    });
    return true;
  }

  if (msg.action === "updateCounter" || msg.action === "sessionState") {
    const tabId = sender.tab?.id ?? msg.tabId;
    if (tabId != null) sessionByTab.set(tabId, msg);
    chrome.runtime.sendMessage({ ...msg, tabId }).catch(() => {});
    sendResponse?.({ success: true });
    return;
  }

  if (msg.action === "getSessionState") {
    sendResponse({ ...(sessionByTab.get(msg.tabId) || { action: "sessionState", saved: 0, stopped: true }), tabId: msg.tabId });
    return;
  }
});
chrome.tabs.onRemoved.addListener(tabId => sessionByTab.delete(tabId));
