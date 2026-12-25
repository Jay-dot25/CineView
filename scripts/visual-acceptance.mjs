// Reproducible comparison fixture. This does not change the shipped viewer.
// Supply VISUAL_OUTPUT and CINEVIEW_BROWSER_EXECUTABLE for the local Chromium.
import { chromium } from '@playwright/test';

const output = process.env.VISUAL_OUTPUT;
if (!output) throw new Error('Set VISUAL_OUTPUT to a screenshot path');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CINEVIEW_BROWSER_EXECUTABLE || undefined,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('cineview.lowGraphics', '0');
    // Three.Clock uses performance.now(): freeze the fallback screen's time and
    // the breathing screen-light intensity. requestAnimationFrame remains live.
    Object.defineProperty(performance, 'now', { value: () => 1000 });
    // A fixed neutral reference image on the screen across both builds. This
    // replaces the animated fallback only in this test page, not in the app.
    const fillRect = CanvasRenderingContext2D.prototype.fillRect;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const isScreen = ctx => ctx.canvas.width === 1024 && ctx.canvas.height === 512;
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      if (!isScreen(this)) return fillRect.apply(this, args);
      this.save(); this.globalCompositeOperation = 'source-over'; this.fillStyle = '#4b5051';
      fillRect.call(this, 0, 0, 1024, 512); this.restore();
    };
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (!isScreen(this)) return fillText.apply(this, args);
    };
  });
  // Force the same fallback source regardless of local files/network.
  await page.route('**/trailer.mp4', route => route.abort());
  await page.route('**/BigBuckBunny.mp4', route => route.abort());
  await page.goto(`${process.env.VISUAL_BASE_URL || 'http://127.0.0.1:4180'}/auditoriums`, { waitUntil: 'domcontentloaded' });
  await page.locator('canvas').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(6000);
  const renderer = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable', version: gl.getParameter(gl.VERSION) };
  });
  await page.screenshot({ path: output, timeout: 150000 });
  // Date.now is intentionally not frozen, unlike Three's animation clock.
  const sample = await page.evaluate(() => new Promise(resolve => {
    const start = Date.now(); let frames = 0;
    function frame() { frames++; const elapsedMs = Date.now() - start; if (elapsedMs >= 10000) resolve({ frames, elapsedMs }); else requestAnimationFrame(frame); }
    requestAnimationFrame(frame);
  }));
  console.log(JSON.stringify({ output, viewport: [800, 600], deviceScaleFactor: 1, renderer, sample, errors }));
} finally {
  await browser.close();
}
