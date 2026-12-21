/** Exact HTTP(S) origins only. Invalid entries fail closed rather than becoming CSP syntax. */
export function embedAncestors(raw = '') {
 const allowed = new Set(["'self'"]);
 for (const token of raw.split(/[\s,]+/).filter(Boolean)) {
  try { const url = new URL(token); if (['https:', 'http:'].includes(url.protocol) && (/^[a-z0-9.-]+$/i.test(url.hostname) || /^\[[0-9a-f:.]+\]$/i.test(url.hostname)) && !url.username && !url.password && url.origin === token.replace(/\/$/, '')) allowed.add(url.origin); } catch { /* invalid origin ignored */ }
 }
 return [...allowed].join(' ');
}
export function contentSecurityPolicy(ancestors = "'none'") {
 return ["default-src 'self'", "base-uri 'self'", "object-src 'none'", `frame-ancestors ${ancestors}`, "form-action 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:", "connect-src 'self'", "frame-src https://www.youtube.com https://www.youtube-nocookie.com", "media-src 'self' blob: https:", "worker-src 'self' blob:"].join('; ');
}
