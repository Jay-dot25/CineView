import { NextResponse } from 'next/server';
import { contentSecurityPolicy, embedAncestors } from './lib/securityPolicy.mjs';
/** Runtime allowlist, so a single image can serve different explicitly configured hosts. */
export function middleware(){const response=NextResponse.next();response.headers.set('Content-Security-Policy',contentSecurityPolicy(embedAncestors(process.env.EMBED_ALLOWED_ORIGINS)));return response;}
export const config={matcher:['/embed/:path*']};
