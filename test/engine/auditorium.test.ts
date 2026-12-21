import { describe,it,expect } from 'vitest';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { validateAuditoriumSpec } from '@/engine/auditorium/validator';
import { buildSeats } from '@/config/theatreConfig';
import { buildGridLayout } from '@/config/theatreGeometry';
import { getGrid } from '@/data/vijayawadaData';

describe('auditorium twin',()=>{
  it.each(Object.entries(AUDITORIUM_PRESETS))('%s validates',(_,spec)=>{const result=validateAuditoriumSpec(spec);expect(result.errors).toEqual([]);expect(result.valid).toBe(true);});
  it('reproduces all baseline seats exactly',()=>{
    const original=buildGridLayout(getGrid('capital-sc3')!).seats;
    expect(original).toHaveLength(210);
    expect(buildSeats()).toEqual(original);
  });
  it('generates symmetric curved row coordinates and facing',()=>{
    const seats=generateSeatsFromSpec(AUDITORIUM_PRESETS['curved-dolby']).filter(s=>s.row==='B');
    expect(seats[0].z).toBeCloseTo(seats.at(-1)!.z,10);
    expect(seats[0].yaw).toBeCloseTo(-seats.at(-1)!.yaw,10);
    expect(seats[0].z).toBeLessThan(seats[6].z);
  });
  it('reports bad dimensions, screen, curve, obstacles and aisle',()=>{
    const s=structuredClone(AUDITORIUM_PRESETS['curved-dolby']);s.room.width=-1;s.screen.curvatureRadius=1;s.rows[0].aisles=[{minX:-0.2,maxX:0.2}];s.obstacles.push({id:'p',kind:'pillar',position:{x:s.rows[0].seats[0].x,y:0,z:s.rows[0].z},radius:1,height:3});
    const codes=validateAuditoriumSpec(s).errors.map(x=>x.code);
    expect(codes).toEqual(expect.arrayContaining(['room_dimension','screen_bounds','screen_curve','aisle_clearance','obstacle_collision']));
  });
  it('reports balcony railing/headroom and inaccessible bay',()=>{
    const s=structuredClone(AUDITORIUM_PRESETS['balcony-multiplex']);s.zones[1].railingHeight=0;s.zones[1].deckElevation=11;s.wheelchairBays[0].clearanceWidth=0.5;s.exits=[];
    const result=validateAuditoriumSpec(s);expect(result.errors.map(x=>x.code)).toEqual(expect.arrayContaining(['balcony_railing','balcony_headroom','wheelchair_clearance']));expect(result.errors.map(x=>x.code)).toContain('missing_exit');
  });
});

describe('physical geometry rule checks',()=>{
  const base=()=>structuredClone(AUDITORIUM_PRESETS['balcony-multiplex']);
  const codes=(s:ReturnType<typeof base>)=>validateAuditoriumSpec(s).errors.map(x=>x.code);
  it('rejects a seat footprint crossing a wall when its centre is inside',()=>{const s=base();s.rows[0].seats[5].x=s.room.acousticWallBounds.maxX-0.1;expect(codes(s)).toContain('seat_wall_clearance');});
  it('rejects cylindrical and box obstacles in the clearance margin',()=>{
    for(const shape of ['cylinder','box']) {const s=base(),seat=s.rows[1].seats[5];s.obstacles.push(shape==='cylinder'?{id:'new',kind:'pillar',position:{x:seat.x+0.54,y:s.rows[1].elevation,z:s.rows[1].z},radius:0.25,height:2}:{id:'new',kind:'wall',position:{x:seat.x+0.54,y:s.rows[1].elevation,z:s.rows[1].z},width:0.5,depth:0.5,height:2});expect(codes(s)).toContain('obstacle_collision');}
  });
  it('detects overlaps within and across rows and tiers',()=>{
    const a=base();a.rows[0].seats[4].x=a.rows[0].seats[3].x+0.2;expect(codes(a)).toContain('seat_overlap');
    const b=base();b.rows[1].z=b.rows[0].z+0.2;expect(codes(b)).toContain('seat_overlap');
    const c=base();c.rows[5].z=c.rows[4].z;c.rows[5].elevation=c.rows[4].elevation;expect(codes(c)).toContain('seat_overlap');
  });
  it('checks screen clearance, headroom and physical front railing',()=>{
    const s=base();s.screen.z=5.2;s.zones[1].overhangZ=10;s.zones[1].deckElevation=1.5;s.obstacles=s.obstacles.filter(o=>o.kind!=='railing');
    expect(codes(s)).toEqual(expect.arrayContaining(['screen_clearance','balcony_clearance','balcony_railing']));
    const t=base();const rail=t.obstacles.find(o=>o.kind==='railing')!;rail.height=0.5;expect(codes(t)).toContain('balcony_railing');
  });
  it('rejects narrow or blocked aisles and missing or disconnected exits',()=>{
    const s=base();s.rows[0].aisles=[{minX:-0.3,maxX:0.3}];expect(codes(s)).toEqual(expect.arrayContaining(['aisle_clearance','aisle_obstruction']));
    const t=base();t.exits=[];expect(codes(t)).toContain('missing_exit');
    const u=base();u.routes=[];expect(codes(u)).toContain('exit_unreachable');
  });
  it('rejects undersized or occupied wheelchair floor space',()=>{
    const s=base();s.wheelchairBays[0].clearanceWidth=0.7;expect(codes(s)).toContain('wheelchair_clearance');
    const side=base();side.wheelchairBays[0].clearanceDepth=1.4;expect(codes(side)).toContain('wheelchair_clearance');
    const t=base();t.obstacles.push({id:'bay-box',kind:'wall',position:{x:-5.5,y:0,z:6},width:0.2,depth:0.2,height:1});expect(codes(t)).toContain('wheelchair_obstruction');
  });
  it('requires a present, adjacent companion on the same level and tier',()=>{
    const s=base();delete s.wheelchairBays[0].companionSeatId;expect(codes(s)).toContain('companion_adjacency');
    const t=base();t.rows[0].seats[1].x=-3;expect(codes(t)).toContain('companion_adjacency');
    const u=base();u.wheelchairBays[0].companionSeatId='F-2';expect(codes(u)).toContain('companion_adjacency');
    const v=base();v.rows[0].seats[1].tier='different';expect(codes(v)).toContain('companion_adjacency');
  });
  it('rejects blocked, stepped, steep and disconnected accessible routes',()=>{
    const s=base();s.obstacles.push({id:'blocking',kind:'pillar',position:{x:-7,y:0,z:6},radius:0.3,height:2});expect(codes(s)).toEqual(expect.arrayContaining(['route_blocked','accessible_route']));
    const t=base();t.routes!.find(r=>r.to==='A-1')!.stepFree=false;expect(codes(t)).toContain('accessible_route');
    const u=base();u.routeAnchors[0].position.y=1;expect(codes(u)).toContain('route_step');
    const overlap=base();overlap.routeAnchors[0].position.x=-4;expect(codes(overlap)).toContain('route_blocked');
    const step=base();step.steps=[{id:'step',position:{x:-7,y:0,z:6},width:0.2,depth:1,rise:0.15}];expect(codes(step)).toEqual(expect.arrayContaining(['route_step','accessible_route']));
    const v=base();v.routes=v.routes!.filter(r=>r.to!=='A-1');expect(codes(v)).toContain('accessible_route');
  });
});
