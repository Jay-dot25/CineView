import { describe, expect, it } from 'vitest';
import { embedLayoutError, isEmbedLayoutPayload, isLoadLayoutMessage, type EmbedLayoutPayload } from '@/embed/bridge';
import { screeningFromPayload } from '@/embed/embedScreening';
import { payloadToGrid } from '@/embed/payloadToGrid';
import { stageApron, SCREEN_ASSEMBLY } from '@/engine/auditorium/screenStage';
import { CHAIR_SPECS, headrestTop } from '@/engine/viewing/chairGeometry';
import liveKonva from '../fixtures/bms-live-konva.json';

const layout:EmbedLayoutPayload={movieTitle:'Test',theatreInfo:'Live hall · 7:00 PM',screenPosition:'bottom',screenName:'Screen 1',tiers:[{name:'Gold',price:200,rowLabels:['A','B']}],rows:[
 {rowLabel:'A',rowIndex:0,hasCrossAisleBefore:false,tierName:'Gold',price:200,seats:[{id:'A-1',label:'1',colIndex:0,status:'available',domKey:'seat-a1'},{id:'A-2',label:'2',colIndex:2,status:'booked',domKey:'seat-a2'}]},
 {rowLabel:'B',rowIndex:1,hasCrossAisleBefore:true,tierName:'Gold',price:200,seats:[{id:'B-3',label:'3',colIndex:2,status:'selected',domKey:'seat-b3'}]},
]};
describe('captured BookMyShow Konva payload',()=>{
 it('ingests the sampled IDs, status, 28px-pitch gaps and prices',()=>{
  const seats=liveKonva.sampleKonva.filter(n=>n.className==='Group').map((group,i)=>({
   id:group.attrs.seatObj!.seatId,label:group.attrs.seatObj!.displaySeatNumber,
   colIndex:[0,2,5][i],status:(group.attrs.seatObj!.seatStatus===2?'booked':'available') as 'booked'|'available',domKey:group.attrs.seatObj!.seatId,
  }));
  const payload:EmbedLayoutPayload={movieTitle:'Live movie',theatreInfo:'CCTL',screenPosition:'top',sourceUrl:liveKonva.url,tiers:[{name:'Tier 2',price:500,rowLabels:['Z']}],rows:[{rowLabel:'Z',rowIndex:0,hasCrossAisleBefore:false,tierName:'Tier 2',price:500,seats}]};
  expect(isEmbedLayoutPayload(payload)).toBe(true);
  const {grid,sourceToGrid}=payloadToGrid(payload),built=screeningFromPayload(payload);
  expect(grid.rows[0].kind).toBe('row');
  expect(built.seats.map(s=>s.gridCol)).toEqual([0,2,5]);
  expect(built.seats.map(s=>s.status)).toEqual(['booked','booked','available']);
  expect(built.seats.every(s=>s.price===500)).toBe(true);
  expect(sourceToGrid.get('Seat-A-1-4-026')).toBe('Z-4');
  expect(built.embed?.sourceIds?.get('Z-4')).toBe('Seat-A-1-4-026');
  expect(built.embed?.domKeys.get('Z-4')).toBe('Seat-A-1-4-026');
  payload.rows[0].seats[2].status='selected';
  expect(screeningFromPayload(payload).embed?.preselected).toEqual(['Z-4']);
  payload.rows[0].seats[2].colIndex=160;
  expect(embedLayoutError(payload)).toContain('Invalid column for seat Seat-A-1-4-026');
 });
});

describe('stateless embed layout validation and ingestion',()=>{
 it('places the synthetic picture and apron in front of the first row',()=>{
  const screening=screeningFromPayload(layout), {screenZ,screenBottom,slots}=screening.layout;
  const first=slots.filter(slot=>slot.entry.kind==='row').sort((a,b)=>a.z-b.z)[0];
  expect(first.z-screenZ).toBeGreaterThanOrEqual(3.8);
  expect(first.z-screenZ).toBeCloseTo(4.8);
  expect(screenBottom-first.y).toBeGreaterThanOrEqual(1.5);
  expect(screenBottom-first.y).toBeLessThanOrEqual(1.8);
  expect(screenBottom).toBeGreaterThan(first.y+Math.max(...Object.values(CHAIR_SPECS).map(headrestTop)));
  const apron=stageApron(screenZ,first.z-first.depth/2);
  expect(apron.depth).toBeGreaterThan(0);expect(apron.end).toBeLessThan(first.z-first.depth/2);
  expect(Math.abs(SCREEN_ASSEMBLY.backingZ-SCREEN_ASSEMBLY.pictureZ)).toBeLessThanOrEqual(0.015);
  expect(Math.abs(SCREEN_ASSEMBLY.iframeZ-SCREEN_ASSEMBLY.pictureZ)).toBeLessThanOrEqual(0.015);
  expect(Math.abs(SCREEN_ASSEMBLY.maskFrontZ-SCREEN_ASSEMBLY.pictureZ)).toBeLessThanOrEqual(0.015);
  expect(Math.abs(SCREEN_ASSEMBLY.iframeZ-SCREEN_ASSEMBLY.backingZ)).toBeLessThanOrEqual(0.015);
  expect(screening.layout.ceilFront).toBeGreaterThan(screenBottom+screening.layout.screenHeight*1.3+SCREEN_ASSEMBLY.maskWidth);
 });
 it('preserves aisle gaps, source statuses, selected seats and price without a database',()=>{
  expect(isLoadLayoutMessage({type:'CINEVIEW_LOAD_LAYOUT',payload:layout})).toBe(true);
  const screening=screeningFromPayload(layout),a1=screening.seats.find(s=>s.id==='A-1')!,a2=screening.seats.find(s=>s.id==='A-2')!;
  expect(a1.gridCol).toBe(0);expect(a2.gridCol).toBe(2);expect(a2.status).toBe('booked');expect(a1.price).toBe(200);
  expect(screening.embed?.preselected).toEqual(['B-3']);expect(screening.embed?.domKeys.get('B-3')).toBe('seat-b3');
  expect(screening.grid.rows.some(r=>r.kind==='aisle')).toBe(true);
 });
 it('rejects hostile or ambiguous layouts before constructing geometry',()=>{
  const malformed=structuredClone(layout);malformed.rows[0].seats[0].colIndex=100000000;
  expect(isEmbedLayoutPayload(malformed)).toBe(false);
  malformed.rows[0].seats[0].colIndex=2;expect(isEmbedLayoutPayload(malformed)).toBe(false);
  expect(isEmbedLayoutPayload({...layout,rows:[]})).toBe(false);
  expect(isLoadLayoutMessage({type:'CINEVIEW_LOAD_LAYOUT',payload:{...layout,rows:[{}]}})).toBe(false);
 });
});

import { trustedParentOrigin } from '@/embed/security';
describe('embed parent origin',()=>{
 it('requires exact configured origins and rejects malformed or untrusted candidates',()=>{
  expect(trustedParentOrigin('https://in.bookmyshow.com','http://localhost:3000',['https://in.bookmyshow.com'])).toBe('https://in.bookmyshow.com');
  expect(trustedParentOrigin('http://localhost:3000','http://localhost:3000',[])).toBe('http://localhost:3000');
  for(const bad of ['https://in.bookmyshow.com.evil.test','https://in.bookmyshow.com/path','null','javascript:alert(1)']) expect(trustedParentOrigin(bad,'http://localhost:3000',['https://in.bookmyshow.com'])).toBeNull();
 });
 it('maps duplicated printed labels to distinct source seats without misreporting booked inventory',()=>{
  const sample=structuredClone(layout);
  sample.rows[0].seats=[{id:'A-1',label:'1',colIndex:0,status:'available',domKey:'one'},{id:'A-1#2',label:'1',colIndex:2,status:'booked',domKey:'two'}];
  expect(isEmbedLayoutPayload(sample)).toBe(true);
  const built=screeningFromPayload(sample);
  expect(built.seats.find(s=>s.id==='A-1c1')?.status).toBe('available');
  expect(built.seats.find(s=>s.id==='A-1c3')?.status).toBe('booked');
  expect(built.embed?.sourceIds?.get('A-1c3')).toBe('A-1#2');
  expect(built.embed?.domKeys.get('A-1c3')).toBe('two');
 });
});
