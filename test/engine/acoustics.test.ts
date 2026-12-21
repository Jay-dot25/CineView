import { describe,expect,it } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { estimateAcoustics,geometricSpeakerPower } from '@/engine/acoustics/estimator';

describe('geometric acoustics',()=>{
 it.each(Object.keys(AUDITORIUM_PRESETS))('provides labeled coverage for every seat in %s',id=>{
  const spec=AUDITORIUM_PRESETS[id],out=estimateAcoustics(spec);expect(out.seats).toHaveLength(generateSeatsFromSpec(spec).length);expect(out.kind).toBe('uncalibrated-geometric-approximation');expect(out.seats.every(s=>Number.isFinite(s.relativeSplDb)&&s.kind===out.kind)).toBe(true);expect(out.stats.varianceDb2).toBeGreaterThanOrEqual(0);
 });
 it('obeys inverse square on axis, symmetric power, and obstacle attenuation',()=>{
  const s={id:'L',position:{x:0,y:1,z:0},orientation:{x:0,y:0,z:1},channelRole:'L'},power=(z:number)=>geometricSpeakerPower(s,{x:0,y:1,z},[]);
  expect(power(1)/power(2)).toBeCloseTo(4);expect(geometricSpeakerPower(s,{x:-1,y:1,z:2},[])).toBeCloseTo(geometricSpeakerPower(s,{x:1,y:1,z:2},[]));
  expect(geometricSpeakerPower(s,{x:0,y:1,z:2},[{id:'wall',kind:'wall',position:{x:0,y:0,z:1},width:1,depth:0.1,height:2}])).toBeLessThan(power(2));
 });
 it('rejects missing speakers and invalid directions',()=>{const spec=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);spec.speakers=[];expect(()=>estimateAcoustics(spec)).toThrow();expect(()=>geometricSpeakerPower({id:'x',position:{x:0,y:0,z:0},orientation:{x:0,y:0,z:0},channelRole:'L'},{x:1,y:0,z:0},[])).toThrow();});
});
