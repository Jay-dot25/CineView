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
      chrome.tabs.sendMessage(tab.id, { type: "CINEVIEW_OPEN_OVERLAY" }, (res) => {
        // Reading `lastError` suppresses the console noise, and its presence is
        // the one reliable signal that there is no content script in the page.
        // That is not an unsupported URL: it is a tab that was open before the
        // extension was installed or reloaded, and a single reload fixes it.
        const err = chrome.runtime.lastError;
        if (err) {
          sendResponse({ ok: false, error: "no receiving end" });
          return;
        }
        sendResponse(res || { ok: true });
      });
    });
    return true; // keep the channel open for the async response
  }
  return false;
});
