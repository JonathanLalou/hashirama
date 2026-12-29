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
    if (tabId == null) { sendResponse({ success: false, error: 'Missing tab id' }); return; }
    const state = { ...msg, tabId, updatedAt: Date.now() };
    chrome.storage.session.set({ [stateKey(tabId)]: state })
      .then(() => {
        chrome.runtime.sendMessage(state).catch(() => {});
        sendResponse({ success: true });
      })
      .catch(error => {
        console.error('[Hashirama][Background] Session persistence failed:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }
  if (msg.action === 'getSessionState') {
    // Content-script messages identify their tab through sender.tab. The side
    // panel may instead supply an explicit tabId in the message.
    const tabId = sender.tab?.id ?? msg.tabId;
    if (tabId == null) {
      sendResponse({ action: 'sessionState', saved: 0, stopped: true, active: false, autoScroll: true });
      return;
    }

    const ownKey = stateKey(tabId);
    const openerTabId = sender.tab?.openerTabId;
    const keys = openerTabId == null ? [ownKey] : [ownKey, stateKey(openerTabId)];
    chrome.storage.session.get(keys, result => {
      // A newly opened tab inherits an active session from its opener. This
      // fallback also handles the race where the content script starts before
      // the tabs.onCreated state-copy operation has completed.
      const ownState = result[ownKey];
      const inheritedState = openerTabId == null ? null : result[stateKey(openerTabId)];
      const state = ownState || (inheritedState?.active
        ? { ...inheritedState, tabId, inheritedFromTabId: openerTabId }
        : null);
      sendResponse(state || {
        action: 'sessionState', tabId, saved: 0, stopped: true, active: false, autoScroll: true
      });
    });
    return true;
  }
});

// When a link opens a new tab, transfer the active session configuration and
// numbering state to that tab. Each tab then maintains its own session state.
chrome.tabs.onCreated.addListener(tab => {
  const openerTabId = tab.openerTabId;
  if (openerTabId == null) return;
  chrome.storage.session.get(stateKey(openerTabId), result => {
    const openerState = result[stateKey(openerTabId)];
    if (!openerState?.active) return;
    const inheritedState = {
      ...openerState,
      tabId: tab.id,
      inheritedFromTabId: openerTabId,
      updatedAt: Date.now()
    };
    chrome.storage.session.set({ [stateKey(tab.id)]: inheritedState })
      .then(() => console.log('[Hashirama][Background] Active session inherited by new tab', {
        openerTabId, tabId: tab.id, nextCounter: inheritedState.nextCounter
      }))
      .catch(error => console.error('[Hashirama][Background] Could not inherit session into new tab:', error));
  });
});

chrome.tabs.onRemoved.addListener(tabId => chrome.storage.session.remove(stateKey(tabId)).catch(e => console.warn('[Hashirama][Background] State cleanup failed:', e)));
