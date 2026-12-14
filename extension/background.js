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

/**
 * Relay a popup request to the active tab's content script.
 *
 * This is the one handler in the extension that answers asynchronously, so it
 * is the one that returns `true`, and it returns it only for that message. The
 * reply is always sent exactly once: a missing tab, a missing content script
 * and a thrown error all produce an answer, because a channel that closes
 * without one is what Chrome logs as
 * "a listener indicated an asynchronous response by returning true,
 * but the message channel closed before a response was received".
 */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "CINEVIEW_OPEN_TAB_OVERLAY") return false;

  let answered = false;
  const answer = (payload) => {
    if (answered) return;
    answered = true;
    try {
      sendResponse(payload);
    } catch {
      // The channel may already be gone; nothing to report to.
    }
  };

  try {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== "number") {
        answer({ ok: false, error: "No active tab." });
        return;
      }
      try {
        chrome.tabs.sendMessage(tab.id, { type: "CINEVIEW_OPEN_OVERLAY" }, (res) => {
          // Reading `lastError` suppresses the console noise, and its presence
          // is the one reliable signal that there is no content script in the
          // page. That is not an unsupported URL: it is a tab that was open
          // before the extension was installed or reloaded, and one reload
          // fixes it.
          const err = chrome.runtime.lastError;
          if (err) {
            answer({ ok: false, error: "no receiving end" });
            return;
          }
          answer(res || { ok: true });
        });
      } catch (err) {
        answer({ ok: false, error: String(err) });
      }
    });
  } catch (err) {
    answer({ ok: false, error: String(err) });
  }

  return true; // this handler is the asynchronous one
});
