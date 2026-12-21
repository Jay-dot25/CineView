'use client';
import type { AuditoriumSpec } from '@/engine/auditorium/schema';
import type { CameraMode } from '@/types';
/** Spec-driven shell. Declarative R3F geometries and materials are owned by the mounted tree. */
export default function SpecEnvironment({spec,mode}:{spec:AuditoriumSpec;mode:CameraMode}) {
  const r=spec.room, center=r.frontZ+r.depth/2;
  return <group key={spec.id}>
    <ambientLight intensity={0.4} color="#bfcde0"/><hemisphereLight intensity={0.3} color="#c8d8ef" groundColor="#3e2c24"/>
    <pointLight position={[0,spec.screen.bottomElevation+spec.screen.height/2,spec.screen.z+2]} intensity={35} distance={Math.max(12,r.depth)} color="#b6d9ff"/>
    {[-1,1].map(side=><pointLight key={`wash-${side}`} position={[side*(r.width/2-0.6),r.ceilingHeight*0.55,center]} intensity={18} distance={r.depth*0.8} color="#e8b98c"/>)}
    <pointLight position={[0,r.ceilingHeight*0.8,center]} intensity={120} distance={r.depth*1.5} color="#f8e0bf" />
    <mesh position={[0,-0.1,center]} receiveShadow><boxGeometry args={[r.width,0.2,r.depth]}/><meshStandardMaterial color="#15171d" roughness={1}/></mesh>
    {mode!=='aerial' && <mesh position={[0,r.ceilingHeight,center]}><boxGeometry args={[r.width,0.15,r.depth]}/><meshStandardMaterial color="#1a1d25"/></mesh>}
    {[-1,1].filter(side=>mode!=='side'||side!==1).map(side=><mesh key={side} position={[side*r.width/2,r.ceilingHeight/2,center]}><boxGeometry args={[0.15,r.ceilingHeight,r.depth]}/><meshStandardMaterial color="#22232c"/></mesh>)}
    {(mode==='aerial'?[r.frontZ]:[r.frontZ,r.frontZ+r.depth]).map(z=><mesh key={z} position={[0,r.ceilingHeight/2,z]}><boxGeometry args={[r.width,r.ceilingHeight,0.15]}/><meshStandardMaterial color="#151722"/></mesh>)}
    {spec.zones.filter(z=>z.kind==='balcony' && z.overhangZ!==undefined).map(zone=><mesh key={zone.id} position={[0,zone.deckElevation-0.15,zone.overhangZ!+zone.deckDepth/2]} receiveShadow><boxGeometry args={[r.width-1,0.3,zone.deckDepth]}/><meshStandardMaterial color="#393a43"/></mesh>)}
    {spec.rows.map(row=><group key={row.label}>
      <mesh position={[0,row.elevation-0.06,row.z]} receiveShadow><boxGeometry args={[r.width-2,0.12,row.rowSpacing]}/><meshStandardMaterial color="#30292b"/></mesh>
      {[-1,1].map(side=><mesh key={side} position={[side*(r.width/2-0.7),row.elevation+0.02,row.z-row.rowSpacing/2+0.08]}><boxGeometry args={[0.25,0.04,0.05]}/><meshBasicMaterial color="#d9a65d"/></mesh>)}
    </group>)}
    {spec.obstacles.map(ob=><mesh key={ob.id} position={[ob.position.x,ob.position.y+ob.height/2,ob.position.z]} castShadow receiveShadow>{ob.kind==='pillar' && ob.radius!==undefined?<cylinderGeometry args={[ob.radius,ob.radius,ob.height,20]}/>:<boxGeometry args={[ob.width??0.4,ob.height,ob.depth??0.4]}/>}<meshStandardMaterial color={ob.kind==='railing'?'#b6b8be':'#5f6067'} metalness={ob.kind==='railing'?0.5:0.05} roughness={0.7}/></mesh>)}
    {spec.exits.map(exit=><mesh key={exit.id} position={[exit.position.x,exit.position.y+2,exit.position.z]}><boxGeometry args={[0.7,0.2,0.1]}/><meshBasicMaterial color="#4fc680"/></mesh>)}
    {spec.entrances.filter(e=>e.stepFree).map(entrance=><mesh key={entrance.id} rotation={[-Math.PI/2,0,0]} position={[entrance.position.x,entrance.position.y+0.03,entrance.position.z]}><circleGeometry args={[0.35,24]}/><meshBasicMaterial color="#6fb5ef"/></mesh>)}
  </group>;
}
