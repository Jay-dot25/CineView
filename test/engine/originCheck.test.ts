import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { checkOrigin } from '@/server/auth/http';

function request(host:string,origin:string,internal='http://localhost:4173/api/auth/register') {
 return new NextRequest(internal,{method:'POST',headers:{host,origin}});
}
describe('mutation origin check',()=>{
 it('uses the browser host rather than the Next internal bind URL',()=>{
  expect(()=>checkOrigin(request('127.0.0.1:4173','http://127.0.0.1:4173'))).not.toThrow();
  expect(()=>checkOrigin(request('public.example','https://public.example','https://0.0.0.0:3000/api/auth/register'))).not.toThrow();
 });
 it('rejects different hosts, schemes, ports, and malformed host headers',()=>{
  for(const [host,origin] of [['127.0.0.1:4173','http://localhost:4173'],['example.com','https://evil.example'],['example.com','https://example.com'],['example.com:80','http://example.com:81'],['user@example.com','http://example.com'],['example.com/path','http://example.com'],['example.com','null']]) {
   expect(()=>checkOrigin(request(host,origin))).toThrow('Invalid origin');
  }
 });
});
