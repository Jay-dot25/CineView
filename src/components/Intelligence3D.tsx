'use client';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useBookingStore } from '@/store/useBookingStore';
import { routeView } from '@/engine/intelligence/viewModels';
import type { Seat } from '@/types';

const EMPTY:Seat[]=[];
/** Dynamic resources are component-owned and explicitly released when rebuilt/unmounted. */
function GroupMarkers(){
 const seats=useBookingStore(s=>s.screening?.seats??EMPTY),ids=useBookingStore(s=>s.groupPreviewIds);
 const geometry=useMemo(()=>new THREE.RingGeometry(0.28,0.34,24),[]),material=useMemo(()=>new THREE.MeshBasicMaterial({color:'#38bdf8',side:THREE.DoubleSide,transparent:true,opacity:0.9,depthWrite:false}),[]);
 useLayoutEffect(()=>()=>{geometry.dispose();material.dispose();},[geometry,material]);
 return <group>{seats.filter(s=>ids.includes(s.id)).map(s=><mesh key={s.id} geometry={geometry} material={material} position={[s.x,s.y+0.05,s.z]} rotation={[-Math.PI/2,0,0]}/>)}</group>;
}
function SimulatedAudience(){
 const seats=useBookingStore(s=>s.screening?.seats??EMPTY),simulation=useBookingStore(s=>s.audienceSimulation),mode=useBookingStore(s=>s.occupancyScenario.mode),focus=useBookingStore(s=>s.focusedSeatId);
 const people=useMemo(()=>mode==='live'||!simulation?[]:seats.filter(s=>simulation.headTopM[s.id]!==undefined&&s.id!==focus),[mode,simulation,seats,focus]);
 const head=useMemo(()=>new THREE.SphereGeometry(0.12,12,8),[]),body=useMemo(()=>new THREE.CylinderGeometry(0.16,0.2,1,10),[]),material=useMemo(()=>new THREE.MeshBasicMaterial({color:'#38bdf8',transparent:true,opacity:0.42,depthWrite:false}),[]);
 const headRef=useRef<THREE.InstancedMesh>(null),bodyRef=useRef<THREE.InstancedMesh>(null);
 useLayoutEffect(()=>()=>{head.dispose();body.dispose();material.dispose();},[head,body,material]);
 useLayoutEffect(()=>{const dummy=new THREE.Object3D();people.forEach((s,i)=>{const top=simulation!.headTopM[s.id];dummy.position.set(s.x,s.y+top-0.12,s.z);dummy.scale.set(1,1,1);dummy.updateMatrix();headRef.current?.setMatrixAt(i,dummy.matrix);const h=Math.max(0.04,top-0.24-0.43);dummy.position.set(s.x,s.y+0.43+h/2,s.z);dummy.scale.set(1,h,1);dummy.updateMatrix();bodyRef.current?.setMatrixAt(i,dummy.matrix);});if(headRef.current)headRef.current.instanceMatrix.needsUpdate=true;if(bodyRef.current)bodyRef.current.instanceMatrix.needsUpdate=true;},[people,simulation]);
 if(!people.length)return null;
 return <group><instancedMesh key={`h:${people.length}`} ref={headRef} args={[head,material,people.length]}/><instancedMesh key={`b:${people.length}`} ref={bodyRef} args={[body,material,people.length]}/></group>;
}
function RouteLines(){
 const spec=useBookingStore(s=>s.screening?.spec),focused=useBookingStore(s=>s.focusedSeatId),active=useBookingStore(s=>s.activeOverlay);
 const result=useMemo(()=>active==='accessibility'?routeView(spec,focused):null,[active,spec,focused]);
 const resources=useMemo(()=>{
  if(!spec?.walkwayGraph||!result)return [];
  const nodes=new Map(spec.walkwayGraph.nodes.map(n=>[n.id,n])),groups:Record<string,number[]>={blocked:[],accessible:[],focused:[]};
  for(const edge of result.inspection.checks){const a=nodes.get(edge.from),b=nodes.get(edge.to);if(!a||!b)continue;const key=!edge.clear?'blocked':result.focusedEdges.has(edge.id)?'focused':edge.stepFree?'accessible':null;if(!key)continue;groups[key].push(a.position.x,a.position.y+0.08,a.position.z,b.position.x,b.position.y+0.08,b.position.z);}
  return Object.entries(groups).filter(([,v])=>v.length).map(([key,v])=>{const geom=new THREE.BufferGeometry();geom.setAttribute('position',new THREE.Float32BufferAttribute(v,3));const mat=new THREE.LineBasicMaterial({color:key==='blocked'?'#ef4444':key==='focused'?'#fbbf24':'#38bdf8',transparent:true,opacity:0.9});return {geom,mat,line:new THREE.LineSegments(geom,mat)};});
 },[spec,result]);
 useLayoutEffect(()=>()=>resources.forEach(x=>{x.geom.dispose();x.mat.dispose();}),[resources]);
 return <group>{resources.map((x,i)=><primitive key={i} object={x.line}/>)}</group>;
}
function SpeakerMarkers(){
 const spec=useBookingStore(s=>s.screening?.spec),active=useBookingStore(s=>s.activeOverlay);
 const geometry=useMemo(()=>new THREE.SphereGeometry(0.12,10,8),[]),material=useMemo(()=>new THREE.MeshBasicMaterial({color:'#fb923c'}),[]);
 const lines=useMemo(()=>{const pos:number[]=[];if(active==='acoustics')for(const speaker of spec?.speakers??[]){const p=speaker.position,o=speaker.orientation,n=Math.hypot(o.x,o.y,o.z)||1;pos.push(p.x,p.y,p.z,p.x+o.x/n,p.y+o.y/n,p.z+o.z/n);}const geom=new THREE.BufferGeometry();geom.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));const mat=new THREE.LineBasicMaterial({color:'#fb923c'});return {geom,mat,line:new THREE.LineSegments(geom,mat)};},[spec,active]);
 useLayoutEffect(()=>()=>{geometry.dispose();material.dispose();},[geometry,material]);useLayoutEffect(()=>()=>{lines.geom.dispose();lines.mat.dispose();},[lines]);
 if(active!=='acoustics')return null;
 return <group>{spec?.speakers?.map(s=><mesh key={s.id} geometry={geometry} material={material} position={[s.position.x,s.position.y,s.position.z]}/>)}<primitive object={lines.line}/></group>;
}
export default function Intelligence3D(){return <group><GroupMarkers/><SimulatedAudience/><RouteLines/><SpeakerMarkers/></group>;}
