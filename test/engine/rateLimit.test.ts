import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { rateLimit, rateLimitClient } from '@/server/auth/http';

const original = process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP;
afterEach(()=>{if(original===undefined)delete process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP;else process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP=original;vi.useRealTimers();});
const req=(headers:Record<string,string>={})=>new NextRequest('http://localhost/api/auth/login',{headers});
describe('process-local rate limiter trust boundary',()=>{
 it('ignores client-supplied forwarding headers by default',()=>{
  delete process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP;
  expect(rateLimitClient(req({'x-forwarded-for':'198.51.100.1','x-cineview-client-ip':'198.51.100.2'}))).toBe('unknown');
 });
 it('uses only a single valid IP in the explicitly enabled trusted-edge header',()=>{
  process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP='1';
  expect(rateLimitClient(req({'x-forwarded-for':'198.51.100.9','x-cineview-client-ip':'198.51.100.2'}))).toBe('198.51.100.2');
  expect(rateLimitClient(req({'x-cineview-client-ip':'2001:db8::2'}))).toBe('2001:db8::2');
  for(const value of ['198.51.100.2, 198.51.100.3','127.0.0.1:123','not-an-ip','[::1]','::1%eth0']) expect(rateLimitClient(req({'x-cineview-client-ip':value}))).toBe('unknown');
 });
 it('shares the untrusted bucket, enforces limits and resets after a minute',()=>{
  delete process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP;vi.useFakeTimers();vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
  const a=req({'x-forwarded-for':'192.0.2.1'}),b=req({'x-forwarded-for':'192.0.2.2'});
  expect(()=>rateLimit(a,'test-spoofed-scope',2)).not.toThrow();expect(()=>rateLimit(b,'test-spoofed-scope',2)).not.toThrow();
  expect(()=>rateLimit(a,'test-spoofed-scope',2)).toThrow('Too many requests');
  vi.advanceTimersByTime(60_000);expect(()=>rateLimit(a,'test-spoofed-scope',2)).not.toThrow();
 });
 it('separates distinct validated addresses only when edge trust is enabled',()=>{
  process.env.CINEVIEW_TRUST_EDGE_CLIENT_IP='1';
  const a=req({'x-cineview-client-ip':'192.0.2.1'}),b=req({'x-cineview-client-ip':'192.0.2.2'});
  rateLimit(a,'test-trusted-scope',1);expect(()=>rateLimit(a,'test-trusted-scope',1)).toThrow('Too many requests');expect(()=>rateLimit(b,'test-trusted-scope',1)).not.toThrow();
 });
});
