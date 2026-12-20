/**
 * Popup: the extension's only always-available surface.
 *
 * Nothing here opens an overlay on its own. The user presses "Open 3D View",
 * the toolbar request is relayed to the content script, and the content script
 * refuses if the current route is not a seat-layout page.
 */

const DEFAULTS = {
  viewerUrl: "http://localhost:3000/embed",
};

/**
 * Which pages can host the viewer. The rules come from `routes.js`, the same
 * file the content script uses, so the popup and the page cannot disagree.
 */
const ROUTES = window.CineViewRoutes;

function urlSupported(raw) {
  return ROUTES ? ROUTES.urlStringAllowed(raw) : false;
}

const viewerEl = document.getElementById("viewer");
const openEl = document.getElementById("open");
const statusEl = document.getElementById("status");
const listEl = document.getElementById("screens");
const emptyEl = document.getElementById("screens-empty");
const countEl = document.getElementById("saved-count");
const clearEl = document.getElementById("clear");
const termsEl = document.getElementById("terms");
const privacyEl = document.getElementById("privacy");

/**
 * The legal pages live on the same origin as the viewer, so the links follow
 * whatever the user has configured rather than a hard-coded host.
 */
function syncLegalLinks(base) {
  const root = String(base || DEFAULTS.viewerUrl).replace(/\/embed\/?$/, "");
  termsEl.href = root + "/terms";
  privacyEl.href = root + "/privacy";
}

chrome.storage.sync.get(DEFAULTS, (v) => {
  const url = (v && v.viewerUrl) || DEFAULTS.viewerUrl;
  viewerEl.value = url;
  syncLegalLinks(url);
});

viewerEl.addEventListener("change", () => {
  const url = viewerEl.value.trim() || DEFAULTS.viewerUrl;
  chrome.storage.sync.set({ viewerUrl: url });
  syncLegalLinks(url);
});

/**
 * Validate the tab before asking the service worker to relay anything, so the
 * user gets the reason immediately instead of a round trip that fails.
 */
function handleOpen() {
  statusEl.textContent = "";
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    const url = (tab && tab.url) || "";

    if (!url || !urlSupported(url)) {
      statusEl.textContent = /bookmyshow\.com/i.test(url)
        ? "Open a seat-layout page on bookmyshow.com first."
        : /district\.in/i.test(url)
        ? "Open a seat-layout page on district.in first."
        : "Open a seat-layout page, or the local test page, first.";
      return;
    }

    chrome.runtime.sendMessage({ type: "CINEVIEW_OPEN_TAB_OVERLAY" }, (res) => {
      const runtimeFailed = Boolean(chrome.runtime.lastError);

      if (!runtimeFailed && res && res.ok) {
        window.close();
        return;
      }

      // The URL is supported but nothing answered. That is the classic "the tab
      // was open before the extension loaded" case: the content script is not
      // in the page, and only a reload will put it there.
      if (!runtimeFailed && res && res.error === "no receiving end") {
        statusEl.textContent = "Reload this tab once to connect CineView 3D";
        return;
      }

      if (runtimeFailed) {
        statusEl.textContent = "Reload this tab once to connect CineView 3D";
        return;
      }

      statusEl.textContent = (res && res.error) || "Could not open the 3D view.";
    });
  });
}

openEl.addEventListener("click", handleOpen);

/* ------------------------------------------------------------------ */
/* Saved screens                                                       */
/* ------------------------------------------------------------------ */

function formatAge(ts) {
  if (!ts) return "";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return mins + "m ago";
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours + "h ago";
  return Math.round(hours / 24) + "d ago";
}

function icon(close) {
  // A 12px cross, drawn inline so the popup needs no icon library.
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M6 6l12 12M18 6L6 18");
  svg.appendChild(path);
  void close;
  return svg;
}

function render() {
  chrome.storage.local.get({ savedScreens: {} }, (store) => {
    const all = (store && store.savedScreens) || {};
    const items = Object.keys(all)
      .map((key) => ({ key, ...all[key] }))
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

    listEl.textContent = "";
    countEl.textContent = String(items.length);
    emptyEl.style.display = items.length ? "none" : "block";
    clearEl.disabled = items.length === 0;

    for (const item of items) {
      const li = document.createElement("li");

      const meta = document.createElement("div");
      meta.className = "screen-meta";

      const name = document.createElement("span");
      name.className = "screen-name";
      // `screenName` is the label with the time already taken off, so it stands
      // alone. A record saved before that fix may still carry a concatenated
      // name; the purge in layoutCache removes those on the next read.
      name.textContent = item.screenName || item.theatreName || "Saved screen";
      name.title = [item.theatreName, item.screenName, item.showTime]
        .filter(Boolean)
        .join(" · ");

      const sub = document.createElement("span");
      sub.className = "screen-sub";
      const seats = (item.structure && item.structure.seatCount) || 0;
      const rows = (item.structure && item.structure.rowCount) || 0;
      sub.textContent = `${rows} rows · ${seats} seats · ${formatAge(item.savedAt)}`;

      const theatre = document.createElement("span");
      theatre.className = "screen-sub";
      theatre.textContent = item.theatreName || "Unknown theatre";
      theatre.title = theatre.textContent;

      // Where it came from, so two sites with the same venue name stay apart.
      if (item.site) {
        const origin = document.createElement("span");
        origin.className = "screen-sub";
        origin.textContent =
          (item.site === "bookmyshow" ? "BookMyShow" : item.site === "district" ? "District" : item.site) +
          (item.showTime ? " · " + item.showTime : "");
        meta.appendChild(origin);
      }

      meta.appendChild(name);
      meta.appendChild(theatre);
      meta.appendChild(sub);

      const del = document.createElement("button");
      del.className = "del";
      del.type = "button";
      del.title = "Delete this saved layout";
      del.setAttribute("aria-label", "Delete saved layout " + name.textContent);
      del.appendChild(icon(true));
      del.addEventListener("click", () => {
        const next = { ...all };
        delete next[item.key];
        chrome.storage.local.set({ savedScreens: next }, render);
      });

      li.appendChild(meta);
      li.appendChild(del);
      listEl.appendChild(li);
    }
  });
}

clearEl.addEventListener("click", () => {
  chrome.storage.local.set({ savedScreens: {} }, render);
});

render();
