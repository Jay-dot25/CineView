# Test fixtures

`district-seatmap.html` is a static page that mimics a District seat layout:
legend rows (`3D GOLD : ₹330`), spacer gaps that create real aisles, asymmetric
left wings, a deterministic booked pattern and a "screen this way" marker below
the grid.

The **served** copy lives at `public/test/district-seatmap.html` so it is
reachable at `http://localhost:3000/test/district-seatmap.html`.

Content scripts do not run on `file://`, so the page has to be served over http
for the extension to see it. The parser itself can be exercised without a
browser:

```bash
node test/logic/run-all.js
```

That suite covers the fixture above, a hostile page (navbar, date pills,
filters, nested seat spans, a scrolled container), an unmeasured layout, the
layout cache, and the "never inject and never auto-open" route rules. Edit this file, then copy it over:

```bash
cp test/fixtures/district-seatmap.html public/test/district-seatmap.html
```
