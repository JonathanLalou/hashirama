// Hashirama service worker: side-panel setup, downloads and durable tab session state.
const stateKey = tabId => `hashirama.session.${tabId}`;
chrome.runtime.onInstalled.addListener(() => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(e => console.error('[Hashirama][Background] Side panel setup failed:', e)));
chrome.runtime.onStartup.addListener(() => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(e => console.error('[Hashirama][Background] Side panel setup failed:', e)));
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'download') {
    console.log('[Hashirama][Background] Download request', { filename: msg.filename, url: msg.url, tabId: sender.tab?.id });
    chrome.downloads.download({ url: msg.url, filename: msg.filename, saveAs: false, conflictAction: 'uniquify' }, downloadId => {
      if (chrome.runtime.lastError) { console.error('[Hashirama][Background] Download failed:', chrome.runtime.lastError.message); sendResponse({ error: chrome.runtime.lastError.message }); }
      else { console.log(`[Hashirama][Background] Download started: ${msg.filename} (id=${downloadId})`); sendResponse({ success: true, downloadId }); }
    });
    return true;
  }
  if (msg.action === 'updateCounter' || msg.action === 'sessionState') {
    const tabId = sender.tab?.id ?? msg.tabId;
    if (tabId != null) {
      const state = { ...msg, tabId, updatedAt: Date.now() };
      chrome.storage.session.set({ [stateKey(tabId)]: state }).catch(e => console.error('[Hashirama][Background] Session persistence failed:', e));
      chrome.runtime.sendMessage(state).catch(() => {});
    }
    sendResponse({ success: true }); return;
  }
  if (msg.action === 'getSessionState') {
    chrome.storage.session.get(stateKey(msg.tabId), result => sendResponse(result[stateKey(msg.tabId)] || {
      action: 'sessionState', tabId: msg.tabId, saved: 0, stopped: true, active: false, autoScroll: true
    }));
    return true;
  }
});
chrome.tabs.onRemoved.addListener(tabId => chrome.storage.session.remove(stateKey(tabId)).catch(e => console.warn('[Hashirama][Background] State cleanup failed:', e)));
