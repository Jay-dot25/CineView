import { describe, expect, it } from 'vitest';
import { serializeAsync } from '@/server/realtime/serializeAsync';

describe('per-stream snapshot serialization', () => {
  it('does not start a later read until the earlier read settles, including failures', async () => {
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const entered: number[] = [];
    let index = 0;
    const run = serializeAsync(async () => {
      const n = ++index; entered.push(n);
      if (n === 1) { await barrier; throw new Error('first read failed'); }
      return n;
    });
    const first = run(), second = run(), third = run();
    await Promise.resolve(); expect(entered).toEqual([1]);
    release(); await expect(first).rejects.toThrow('first read failed');
    expect(await second).toBe(2); expect(await third).toBe(3);
    expect(entered).toEqual([1, 2, 3]);
  });
});
