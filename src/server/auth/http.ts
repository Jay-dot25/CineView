import { NextResponse, type NextRequest } from 'next/server';
import { isIP } from 'node:net';
import { ZodError } from 'zod';
import { logEvent } from '@/server/logger';
import { AuthError } from './index';
const rates = new Map<string, { count: number; reset: number }>();
/**
 * Next's route request does not provide an authenticated socket peer. Never
 * infer one from arbitrary forwarding headers. Only opt in when network
 * policy ensures that a trusted edge replaces this single-value header.
 */
export function rateLimitClient(request: NextRequest): string {
  if (process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP !== '1') return 'unknown';
  const candidate = request.headers.get('x-cineview-client-ip')?.trim() ?? '';
  const version = candidate.includes('%') ? 0 : isIP(candidate);
  if (version === 4) return candidate;
  if (version === 6) return new URL(`http://[${candidate}]/`).hostname.slice(1, -1);
  return 'unknown';
}
/** Process-local only; use a shared trusted-proxy-aware limiter before deployment. */
export function rateLimit(request: NextRequest, scope: string, max = 20) {
  const ip = rateLimitClient(request);
  const key = `${scope}:${ip}`, now = Date.now();
  const row = rates.get(key);
  if (!row || row.reset <= now) rates.set(key, { count: 1, reset: now + 60_000 });
  else if (++row.count > max) throw new AuthError(429, 'Too many requests');
  if (rates.size > 10000) for (const [k,v] of rates) if (v.reset <= now) rates.delete(k);
}
export function checkOrigin(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (!origin) return;
  // nextUrl uses Next's internal bind hostname and normalizes loopback addresses;
  // neither is necessarily the host the browser actually requested. Compare to
  // the Host header instead. Proxies must preserve Host and sanitize forwarded
  // protocol; they must also reject unrecognized hosts at the edge.
  const host = request.headers.get('host');
  if (!host || /[\s\/\\@,?#]/.test(host)) throw new AuthError(403, 'Invalid origin');
  let expected: URL;
  try { expected = new URL(`${request.nextUrl.protocol}//${host}`); }
  catch { throw new AuthError(403, 'Invalid origin'); }
  if (!['http:', 'https:'].includes(expected.protocol) || origin !== expected.origin) throw new AuthError(403, 'Invalid origin');
}
export function authError(error: unknown) {
  if (error instanceof AuthError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof ZodError || error instanceof SyntaxError) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  logEvent('error','api.request_failed');
  return NextResponse.json({ error: 'Service unavailable' }, { status: 500 });
}

/** Stream-limited JSON decoding: Content-Length alone is not trusted. */
export async function readJsonLimited(request:Request,maxBytes=16384):Promise<unknown> {
 const length=request.headers.get('content-length');if(length&&(!/^\d+$/.test(length)||Number(length)>maxBytes))throw new AuthError(413,'Request body too large');
 const reader=request.body?.getReader();if(!reader)throw new SyntaxError('Missing request body');const chunks:Uint8Array[]=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBytes){await reader.cancel();throw new AuthError(413,'Request body too large');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return JSON.parse(new TextDecoder().decode(bytes));
}
