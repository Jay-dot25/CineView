import type { SeatCategory } from '@/types';

/** Shared dimensions of the illustrative chairs, in metres above row floor. */
export const SEAT_PAN_HEIGHT = 0.43;
export interface ChairSpec {
 tier: SeatCategory; width:number; depth:number; finish:'fabric'|'leather'|'velvet';
 recline:number; luxe:boolean; panY:number;
}
export const CHAIR_SPECS:Record<SeatCategory,ChairSpec>={
 Normal:{tier:'Normal',width:0.52,depth:0.60,finish:'fabric',recline:0.15,luxe:false,panY:SEAT_PAN_HEIGHT},
 Executive:{tier:'Executive',width:0.53,depth:0.62,finish:'fabric',recline:0.17,luxe:false,panY:SEAT_PAN_HEIGHT},
 Premium:{tier:'Premium',width:0.53,depth:0.66,finish:'leather',recline:0.20,luxe:false,panY:SEAT_PAN_HEIGHT-0.01},
 Recliner:{tier:'Recliner',width:0.74,depth:0.94,finish:'velvet',recline:0.34,luxe:true,panY:SEAT_PAN_HEIGHT-0.02},
};
export function chairForCategory(category?:string):ChairSpec {
 return Object.prototype.hasOwnProperty.call(CHAIR_SPECS,category ?? '') ? CHAIR_SPECS[category as SeatCategory] : CHAIR_SPECS.Executive;
}
export function chairPanTop(spec:ChairSpec):number {return spec.panY+0.02;}
export function backHeight(spec:ChairSpec):number {return spec.finish==='velvet'?0.41:spec.finish==='leather'?0.44:0.43;}
export function headrestPillow(spec:ChairSpec):number {return spec.finish==='velvet'?0.095:0.06;}
/** The highest point of the lofted pillow, same formula used by the mesh. */
export function headrestTop(spec:ChairSpec):number {return spec.panY+0.03+backHeight(spec)*0.88+headrestPillow(spec);}
/** Conservative local-axis backrest envelope for optical ray tests. */
export function backrestBounds(spec:ChairSpec) {
 const lean=backHeight(spec)*0.88*Math.tan(spec.recline),z=spec.depth*0.22;
 return {min:{x:-spec.width*0.45-0.006,y:spec.panY-0.17,z:z-0.04},max:{x:spec.width*0.45+0.006,y:headrestTop(spec),z:z+lean+(spec.luxe?0.08:0.09)}};
}

/** Focused chair is hidden in Seat View, independent of eye height. */
export function hideFocusedChair(seatId:string,focusedId:string|null):boolean {return seatId===focusedId;}
