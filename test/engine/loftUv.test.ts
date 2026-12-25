import { describe, expect, it } from 'vitest';
import { loftGeometry } from '@/utils/proceduralGeometry';

describe('upholstery texture coordinates', () => {
  it('adds finite UVs without changing the established loft topology', () => {
    const geometry = loftGeometry({sections:[{z:0,halfWidth:0.5,y0:0,y1:0.2},{z:1,halfWidth:0.5,y0:0,y1:0.2}]});
    const positions=geometry.getAttribute('position'), uv=geometry.getAttribute('uv');
    expect(positions.count).toBe(26);
    expect(geometry.index?.count).toBe(144);
    expect(uv.count).toBe(positions.count);
    expect(Array.from(uv.array).every(Number.isFinite)).toBe(true);
    expect(positions.getZ(0)).toBe(0);
    expect(positions.getZ(12)).toBe(1);
    geometry.dispose();
  });
});
