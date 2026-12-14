/**
 * CineView 3D: MV3 service worker.
 *
 * Deliberately stateless: it only wires the toolbar popup to the content script
 * and seeds default settings. The seat map never passes through here, so a
 * sleeping service worker cannot break the flow.
 */

const DEFAULTS = {
  // Where the /embed viewer is served. Point this at the deployed origin once
  // the app is hosted, or keep localhost while developing.
  viewerUrl: "http://localhost:3000/embed",
};

/* The `autoOpen` setting is gone. The overlay never opens without a click, so
   there is nothing left for it to configure. */

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULTS, (v) => {
    chrome.storage.sync.set({ ...DEFAULTS, ...v });
  });
});

/** Relay a popup request to the active tab's content script. */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "CINEVIEW_OPEN_TAB_OVERLAY") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        sendResponse({ ok: false, error: "No active tab." });
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: "CINEVIEW_OPEN_OVERLAY" }, () => {
        // Reading `lastError` suppresses the "no receiving end" console noise
        // when the page has no content script (e.g. an unsupported site).
        const err = chrome.runtime.lastError;
        sendResponse(
          err ? { ok: false, error: "This page is not supported." } : { ok: true }
        );
      });
    });
    return true; // keep the channel open for the async response
  }
  return false;
});
