'use client';
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLowGraphics, setLowGraphics, shouldMountWebGL } from '@/hooks/useGraphicsMode';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import SpecEnvironment from '@/components/SpecEnvironment';
import ImportedModel from '@/components/ImportedModel';
import { disposeModel } from '@/engine/importers/geometry';
import ImportModelPanel from '@/components/ImportModelPanel';
import { generateSeatsFromSpec } from '@/engine/auditorium/generator';
import { createScreenGeometry } from '@/engine/auditorium/renderGeometry';
import { eyeHeightAboveFloor } from '@/engine/viewing/optics';
import { useStudioStore, type StudioOverlay } from '@/store/useStudioStore';
import type { AuditoriumSpec } from '@/engine/auditorium/schema';
import type { StudioAnalysis } from '@/engine/studio/analyzer';

type Seat=ReturnType<typeof generateSeatsFromSpec>[number];
function colorFor(id:string,overlay:StudioOverlay,analysis:StudioAnalysis|null):string {
 const seat=analysis?.perSeat.find(s=>s.seatId===id);
 if(overlay==='quality'&&seat){const v=Math.max(0,Math.min(1,seat.score/100));return `rgb(${Math.round(225*(1-v))},${Math.round(95+140*v)},110)`;}
 if(overlay==='sightlines'&&seat)return seat.obstructions.length?'#f87171':'#4ade80';
 if(overlay==='accessibility'&&analysis){const e=analysis.accessibility.audit.seatEgress.find(s=>s.seatId===id);return e?.status==='verified-in-model'?'#38bdf8':e?.status==='unreachable-in-model'?'#ef4444':'#94a3b8';}
 if(overlay==='acoustics'&&analysis?.acoustics){const a=analysis.acoustics,x=a.seats.find(s=>s.seatId===id),range=a.stats.maxDb-a.stats.minDb,t=x?(x.relativeSplDb-a.stats.minDb)/(range||1):0;return `rgb(${Math.round(40+190*t)},100,${Math.round(200-150*t)})`;}
 return '#9f2439';
}
function Map2D({spec,seats,analysis}:{spec:AuditoriumSpec;seats:Seat[];analysis:StudioAnalysis|null}){
 const overlay=useStudioStore(s=>s.studioOverlay),focus=useStudioStore(s=>s.focusSeat),focused=useStudioStore(s=>s.focusedSeatId),r=spec.room;
 const nodes=new Map(spec.walkwayGraph?.nodes.map(n=>[n.id,n])??[]);
 return <div className="h-full overflow-auto bg-[#0a0b10] p-3"><p className="mb-2 text-center text-[10px] uppercase tracking-[.25em] text-slate-400">Screen ↑ · select a seat to inspect</p><svg role="img" aria-label="Auditorium seat map" viewBox={`${-r.width/2} ${r.frontZ} ${r.width} ${r.depth}`} className="mx-auto h-auto max-h-[600px] min-h-[270px] w-full max-w-3xl rounded border border-slate-800 bg-[#11131b]">
 <line x1={-spec.screen.width/2} x2={spec.screen.width/2} y1={spec.screen.z} y2={spec.screen.z} stroke="#e2e8f0" strokeWidth=".18"/>
 {overlay==='accessibility'&&analysis?.accessibility.audit.checks.map((e,i)=>{const a=nodes.get(e.from),b=nodes.get(e.to);return a&&b?<line key={i} x1={a.position.x} y1={a.position.z} x2={b.position.x} y2={b.position.z} stroke={!e.clear?'#ef4444':e.stepFree?'#38bdf8':'#64748b'} strokeWidth=".12"/>:null;})}
 {spec.obstacles.map(o=><rect key={o.id} x={o.position.x-(o.kind==='pillar'&&o.radius?o.radius:(o.width??.4)/2)} y={o.position.z-(o.kind==='pillar'&&o.radius?o.radius:(o.depth??.4)/2)} width={o.kind==='pillar'&&o.radius?o.radius*2:o.width??.4} height={o.kind==='pillar'&&o.radius?o.radius*2:o.depth??.4} fill="#a8a29e"/>)}
 {seats.map(s=><rect key={s.id} role="button" tabIndex={0} aria-label={`Inspect ${s.id}`} x={s.x-.23} y={s.z-.3} width=".46" height=".6" rx=".08" fill={colorFor(s.id,overlay,analysis)} stroke={s.id===focused?'#fff':'#0f172a'} strokeWidth={s.id===focused?.1:.025} onClick={()=>focus(s.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' ')focus(s.id);}}><title>{s.id}</title></rect>)}
 </svg><p className="mt-2 text-center text-xs text-slate-400">{overlay==='quality'?'Red lower → green higher quality':overlay==='sightlines'?'Red sampled obstruction · green none':overlay==='accessibility'?'Blue step-free / reachable · red blocked · gray unverified':overlay==='acoustics'?'Blue low → red high relative uncalibrated dB':'Select an overlay to inspect modeled metrics.'}</p></div>;
}
function Rig({spec,seats}:{spec:AuditoriumSpec;seats:Seat[]}){
 const {camera}=useThree(),mode=useStudioStore(s=>s.cameraMode),id=useStudioStore(s=>s.focusedSeatId),viewer=useStudioStore(s=>s.viewerProfile);
 const target=useMemo(()=>{const seat=seats.find(s=>s.id===id);return mode==='firstPerson'&&seat?{position:new THREE.Vector3(seat.x,seat.y+eyeHeightAboveFloor(viewer),seat.z),look:new THREE.Vector3(0,spec.screen.bottomElevation+spec.screen.height/2,spec.screen.z)}:{position:new THREE.Vector3(spec.room.width*.62,spec.room.ceilingHeight*1.5,spec.room.frontZ+spec.room.depth*1.25),look:new THREE.Vector3(0,1,spec.room.frontZ+spec.room.depth*.48)};},[spec,seats,id,mode,viewer]);
 const look=useRef(target.look.clone());useFrame((_,dt)=>{const t=1-Math.exp(-dt*3);camera.position.lerp(target.position,t);look.current.lerp(target.look,t);camera.lookAt(look.current);});return null;
}
function Geometry({spec,seats,analysis}:{spec:AuditoriumSpec;seats:Seat[];analysis:StudioAnalysis|null}){
 const overlay=useStudioStore(s=>s.studioOverlay),focus=useStudioStore(s=>s.focusSeat),focused=useStudioStore(s=>s.focusedSeatId),mode=useStudioStore(s=>s.cameraMode);
 const screen=useMemo(()=>{try{return createScreenGeometry(spec.screen);}catch{return null;}},[spec.screen]);
 const chair=useMemo(()=>new THREE.BoxGeometry(.48,.65,.5),[]),material=useMemo(()=>new THREE.MeshStandardMaterial({color:'white',roughness:.8}),[]),mesh=useRef<THREE.InstancedMesh>(null);
 const head=useMemo(()=>new THREE.SphereGeometry(.12,12,8),[]),body=useMemo(()=>new THREE.CylinderGeometry(.16,.2,1,10),[]),personMat=useMemo(()=>new THREE.MeshBasicMaterial({color:'#60a5fa',transparent:true,opacity:.45,depthWrite:false}),[]),headRef=useRef<THREE.InstancedMesh>(null),bodyRef=useRef<THREE.InstancedMesh>(null);
 const people=useMemo(()=>seats.filter(s=>analysis?.simulation.headTopM[s.id]!==undefined&&!(mode==='firstPerson'&&s.id===focused)),[seats,analysis,mode,focused]);
 const lines=useMemo(()=>{const values:number[]=[],colors:number[]=[];if(overlay==='accessibility'&&analysis&&spec.walkwayGraph){const nodes=new Map(spec.walkwayGraph.nodes.map(n=>[n.id,n]));for(const edge of analysis.accessibility.audit.checks){const a=nodes.get(edge.from),b=nodes.get(edge.to);if(!a||!b)continue;values.push(a.position.x,a.position.y+.1,a.position.z,b.position.x,b.position.y+.1,b.position.z);const c=new THREE.Color(!edge.clear?'#ef4444':edge.stepFree?'#38bdf8':'#64748b');colors.push(c.r,c.g,c.b,c.r,c.g,c.b);}}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(values,3));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));const m=new THREE.LineBasicMaterial({vertexColors:true});return {g,m,line:new THREE.LineSegments(g,m)};},[overlay,analysis,spec]);
 useLayoutEffect(()=>()=>{screen?.dispose();chair.dispose();material.dispose();head.dispose();body.dispose();personMat.dispose();},[screen,chair,material,head,body,personMat]);useLayoutEffect(()=>()=>{lines.g.dispose();lines.m.dispose();},[lines]);
 useLayoutEffect(()=>{const dummy=new THREE.Object3D(),color=new THREE.Color();seats.forEach((seat,i)=>{dummy.position.set(seat.x,seat.y+.55,seat.z);dummy.rotation.set(0,seat.yaw,0);dummy.scale.set(1,1,1);dummy.updateMatrix();mesh.current?.setMatrixAt(i,dummy.matrix);mesh.current?.setColorAt(i,color.set(colorFor(seat.id,overlay,analysis)));});if(mesh.current){mesh.current.instanceMatrix.needsUpdate=true;if(mesh.current.instanceColor)mesh.current.instanceColor.needsUpdate=true;}people.forEach((seat,i)=>{const top=analysis!.simulation.headTopM[seat.id],h=Math.max(.04,top-.67);dummy.rotation.set(0,0,0);dummy.scale.set(1,1,1);dummy.position.set(seat.x,seat.y+top-.12,seat.z);dummy.updateMatrix();headRef.current?.setMatrixAt(i,dummy.matrix);dummy.scale.set(1,h,1);dummy.position.set(seat.x,seat.y+.43+h/2,seat.z);dummy.updateMatrix();bodyRef.current?.setMatrixAt(i,dummy.matrix);});if(headRef.current)headRef.current.instanceMatrix.needsUpdate=true;if(bodyRef.current)bodyRef.current.instanceMatrix.needsUpdate=true;},[seats,overlay,analysis,people]);
 return <><SpecEnvironment spec={spec} mode={mode}/>{screen&&<mesh geometry={screen} position={[0,spec.screen.bottomElevation+spec.screen.height/2,spec.screen.z]}><meshBasicMaterial color="#dbeafe" side={THREE.DoubleSide}/></mesh>}<instancedMesh ref={mesh} args={[chair,material,seats.length]} onClick={e=>{e.stopPropagation();if(e.instanceId!==undefined&&seats[e.instanceId])focus(seats[e.instanceId].id);}}/>{people.length>0&&<><instancedMesh key={`h${people.length}`} ref={headRef} args={[head,personMat,people.length]}/><instancedMesh key={`b${people.length}`} ref={bodyRef} args={[body,personMat,people.length]}/></>}<primitive object={lines.line}/><Rig spec={spec} seats={seats}/></>;
}
class Boundary extends Component<{children:ReactNode;onFail:()=>void},{failed:boolean}>{state={failed:false};static getDerivedStateFromError(){return {failed:true};}componentDidCatch(){this.props.onFail();}render(){return this.state.failed?null:this.props.children;}}
function ContextGuard({fail}:{fail:()=>void}){const {gl}=useThree();useEffect(()=>{const lost=(event:Event)=>{event.preventDefault();fail();};gl.domElement.addEventListener('webglcontextlost',lost);return()=>gl.domElement.removeEventListener('webglcontextlost',lost);},[gl,fail]);return null;}
export default function StudioViewport(){
 const target=useStudioStore(s=>s.viewportTarget),spec=useStudioStore(s=>s.viewportTarget==='draft'?s.draftSpec:s.baselineSpec),analysis=useStudioStore(s=>s.viewportTarget==='draft'?s.draftAnalysis:s.baselineAnalysis),model=useStudioStore(s=>s.importedModel),setModel=useStudioStore(s=>s.setImportedModel),[view,setView]=useState<'3d'|'2d'>('3d'),[failed,setFailed]=useState(false);
 const modelRoot=model?.root;
 useEffect(()=>()=>{if(modelRoot)disposeModel(modelRoot);},[modelRoot]);
 const low=useLowGraphics();
 const focused=useStudioStore(s=>s.focusedSeatId);
 useEffect(()=>{if(focused&&!failed&&!low)setView('3d');},[focused,failed,low]);
 const seats=useMemo(()=>{try{return generateSeatsFromSpec(spec);}catch{return [];}},[spec]);
 const fail=()=>{setFailed(true);setView('2d');};
 return <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0a0b10]"><div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-3"><span className="mr-auto text-xs font-semibold uppercase tracking-[.2em] text-slate-300">Digital twin · {target}</span><button className="rounded border border-white/15 px-3 py-1 text-xs" onClick={()=>{setLowGraphics(false);setView('3d');}} disabled={failed}>3D</button><button className="rounded border border-white/15 px-3 py-1 text-xs" aria-pressed={low} onClick={()=>{setLowGraphics(!low);if(!low)setView('2d');}}>2D Only / Low-Graphics Mode</button><button className="rounded border border-white/15 px-3 py-1 text-xs" onClick={()=>setView('2d')}>2D map</button><button className="rounded border border-white/15 px-3 py-1 text-xs" onClick={()=>useStudioStore.getState().setCamera('aerial')}>Aerial</button></div><div className="relative min-h-[360px] flex-1">{view==='3d'&&shouldMountWebGL(low,failed)?<Boundary onFail={fail}><Canvas dpr={[1,1.5]} camera={{position:[15,20,35],fov:55}} gl={{antialias:true,powerPreference:'low-power'}}><color attach="background" args={['#08090e']}/><ContextGuard fail={fail}/><Geometry key={`${target}:${JSON.stringify(spec)}`} spec={spec} seats={seats} analysis={analysis}/>{model&&<ImportedModel model={model} disposeOnUnmount={false}/>}</Canvas></Boundary>:<Map2D spec={spec} seats={seats} analysis={analysis}/>}<ImportModelPanel model={model} setModel={setModel} room={spec.room} showtimeId={spec.id}/></div>{failed&&<p role="alert" className="bg-amber-950 p-2 text-xs text-amber-200">WebGL unavailable or context lost. Showing the 2D analysis map.</p>}</div>;
}
