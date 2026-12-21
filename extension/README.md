# CineView 3D extension (Chrome / Edge)

This is an experimental Manifest V3 extension. It reads the current supported BookMyShow seat-layout page; it does not require a CineView theater database, account, or showtime record. No layouts are written to extension storage. The viewer URL preference is saved; versions before 2.0 may have left `savedScreens` in extension storage, which can be cleared by removing the old extension's data. The existing parser and its DOM/canvas/Konva fixture tests are reused, not a guaranteed parser for every BMS page or future site change. Geometry, physical dimensions and optics are estimates, not venue surveys. Always verify prices and selected seats on BookMyShow before paying there.

## Three-step installation on Windows

1. Start the CineView app from `D:\CineView` (for example, `npm ci`, then `npm run dev`). To allow a BMS page to frame and message the viewer, set `EMBED_ALLOWED_ORIGINS=https://in.bookmyshow.com` in `.env.local` and restart the server. Add the **exact** origin of any other trusted BMS host you test, separated by spaces. This grants that host access to the viewer; do not add origins you do not trust.
2. Open `chrome://extensions` (Edge: `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked**, select `D:\CineView\extension`, and reload the BookMyShow tab if it was already open.

Open a supported BMS seat-layout page, wait for its map, and click **View in 3D** or the extension toolbar button. The viewer URL defaults to `http://localhost:3000/embed` and can be changed in the popup (HTTPS for non-loopback hosts). The content script requires the exact configured viewer origin and frame source when receiving messages; the viewer requires an explicitly allowed parent origin and parent window. Frame CSP must also permit that origin. If a page refuses framing, paints an unsupported format, or rejects synthetic input, the integration may not work; use BMS directly. Re-scan and verify the real page after every change. This is not a checkout or payment integration.

For offline inspection, paste or load a **CineView layout payload JSON** in the popup and select **Preview snapshot**. The app validates it and builds the auditorium in browser memory; this preview is not connected to a live map. The snapshot appears in the viewer URL fragment and may remain in local browser history; do not include personal or sensitive information. The app itself must be running; this is not an offline copy of the renderer. The local fixture at `/test/bms-seatmap.html` is also available for parser development.

## Konva bridge limitations

The packaged `bmsCanvasHook.js` runs in the page MAIN world and reads `Konva.stages` on an explicit scan. The isolated content script requests a fresh snapshot and sends seat IDs back for a native group event; after each request it re-reads the page. The bridge and page share a trust boundary: page scripts can observe or forge page-world messages. Seat statuses and prices are not independently authenticated, synthetic click/tap events may be ignored or handled differently by BookMyShow, and live behavior must be verified on the real page before paying. Never rely on a preview as a reservation. Unknown states are unavailable.
