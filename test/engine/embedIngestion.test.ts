import { describe, expect, it } from 'vitest';
import { isEmbedLayoutPayload, isLoadLayoutMessage, type EmbedLayoutPayload } from '@/embed/bridge';
import { screeningFromPayload } from '@/embed/embedScreening';

const layout:EmbedLayoutPayload={movieTitle:'Test',theatreInfo:'Live hall · 7:00 PM',screenPosition:'bottom',screenName:'Screen 1',tiers:[{name:'Gold',price:200,rowLabels:['A','B']}],rows:[
 {rowLabel:'A',rowIndex:0,hasCrossAisleBefore:false,tierName:'Gold',price:200,seats:[{id:'A-1',label:'1',colIndex:0,status:'available',domKey:'seat-a1'},{id:'A-2',label:'2',colIndex:2,status:'booked',domKey:'seat-a2'}]},
 {rowLabel:'B',rowIndex:1,hasCrossAisleBefore:true,tierName:'Gold',price:200,seats:[{id:'B-3',label:'3',colIndex:2,status:'selected',domKey:'seat-b3'}]},
]};
describe('stateless embed layout validation and ingestion',()=>{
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
