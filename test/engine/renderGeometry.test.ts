import { describe,it,expect,vi } from 'vitest';
import * as THREE from 'three';
import { merge } from '@/utils/proceduralGeometry';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { createScreenGeometry,auditoriumFrame } from '@/engine/auditorium/renderGeometry';

describe('parametric rendering helpers',()=>{
  it('creates a curved arc with horizontal UVs spanning zero to one',()=>{
    const geometry=createScreenGeometry(AUDITORIUM_PRESETS['curved-dolby'].screen,32);const pos=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
    expect(uv.getX(0)).toBe(0);expect(uv.getX(uv.count-1)).toBe(1);
    for(let i=0;i<uv.count;i++) {expect(uv.getX(i)).toBeGreaterThanOrEqual(0);expect(uv.getX(i)).toBeLessThanOrEqual(1);expect(uv.getY(i)).toBeGreaterThanOrEqual(0);expect(uv.getY(i)).toBeLessThanOrEqual(1);}
    expect(pos.getZ(0)).toBeGreaterThan(pos.getZ(32));expect(pos.getZ(0)).toBeCloseTo(pos.getZ(pos.count-1),5);geometry.dispose();
  });
  it('releases consumed geometry when merging procedural parts',()=>{const a=new THREE.BoxGeometry(),b=new THREE.BoxGeometry();const first=vi.spyOn(a,'dispose'),second=vi.spyOn(b,'dispose');const combined=merge([a,b]);expect(first).toHaveBeenCalledTimes(1);expect(second).toHaveBeenCalledTimes(1);combined.dispose();});
  it.each(Object.entries(AUDITORIUM_PRESETS))('produces finite positive framing inputs for %s',(_,spec)=>{const f=auditoriumFrame(spec);expect(f.aerialRadius).toBeGreaterThan(0);expect(f.sideRadius).toBeGreaterThan(0);expect(Object.values(f.target).every(Number.isFinite)).toBe(true);});
});
