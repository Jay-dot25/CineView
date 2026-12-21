import * as THREE from 'three';
import type { AuditoriumSpec } from './schema';

/** A screen-facing strip with linear horizontal UVs. The caller owns the geometry. */
export function createScreenGeometry(screen:AuditoriumSpec['screen'], segments=64):THREE.BufferGeometry {
  if(!Number.isFinite(screen.width) || !Number.isFinite(screen.height) || screen.width<=0 || screen.height<=0) throw new Error('Invalid screen dimensions');
  if(screen.kind==='flat') return new THREE.PlaneGeometry(screen.width,screen.height);
  const radius=screen.curvatureRadius;
  if(!radius || !Number.isFinite(radius) || radius<screen.width/2) throw new Error('Invalid screen curve radius');
  const count=Math.max(2,Math.min(512,Math.floor(segments)));
  const vertices:number[]=[],uvs:number[]=[],indices:number[]=[];
  for(let i=0;i<=count;i++) {
    const u=i/count,x=(u-0.5)*screen.width,z=radius-Math.sqrt(radius*radius-x*x);
    vertices.push(x,-screen.height/2,z,x,screen.height/2,z);uvs.push(u,0,u,1);
    if(i<count) {const j=i*2;indices.push(j,j+2,j+1,j+2,j+3,j+1);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));geometry.setIndex(indices);geometry.computeVertexNormals();geometry.computeBoundingBox();return geometry;
}
/** Parametric framing inputs derived from the room shell. */
export function auditoriumFrame(spec:AuditoriumSpec) {
  const {width,depth,ceilingHeight,frontZ}=spec.room;
  if([width,depth,ceilingHeight].some(x=>!Number.isFinite(x) || x<=0)) throw new Error('Invalid room bounds');
  return {target:{x:0,y:ceilingHeight*0.35,z:frontZ+depth/2},aerialRadius:Math.hypot(width,depth,ceilingHeight)*0.8,sideRadius:Math.hypot(depth,ceilingHeight)*0.7};
}
