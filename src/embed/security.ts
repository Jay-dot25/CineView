/** A parent can drive the bridge only if it is this origin or explicitly allowed. */
export function trustedParentOrigin(candidate:string|null, ownOrigin:string, allowedOrigins:readonly string[]):string|null {
 if (!candidate || (candidate!==ownOrigin && !allowedOrigins.includes(candidate))) return null;
 try { const url=new URL(candidate);return ['http:','https:'].includes(url.protocol) && url.origin===candidate && !url.username && !url.password ? candidate : null; }
 catch { return null; }
}
