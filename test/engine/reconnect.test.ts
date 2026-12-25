import { describe, expect, it } from 'vitest';
import { reconnectDelay } from '@/lib/reconnect';

describe('reconnect backoff',()=>{
 it('uses bounded equal jitter and caps delay',()=>{
  expect(reconnectDelay(0,0)).toBe(500);expect(reconnectDelay(0,1)).toBe(1000);
  expect(reconnectDelay(2,0)).toBe(2000);expect(reconnectDelay(2,1)).toBe(4000);
  expect(reconnectDelay(50,0)).toBe(15000);expect(reconnectDelay(50,1)).toBe(30000);
 });
});
