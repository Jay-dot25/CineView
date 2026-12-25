'use client';
import type { AuditoriumSpec } from '@/engine/auditorium/schema';
import type { CameraMode } from '@/types';
import Proscenium from './Proscenium';
import { isConstrainedRenderer, useSurfaceMaps } from '@/components/viewer/surfaceMaps';
import { useThree } from '@react-three/fiber';
import { useBookingStore } from '@/store/useBookingStore';
/** Spec-driven shell. Declarative R3F geometries and materials are owned by the mounted tree. */
export default function SpecEnvironment({spec,mode}:{spec:AuditoriumSpec;mode:CameraMode}) {
  const constrained=isConstrainedRenderer(useThree(state=>state.gl));
  const carpet=useSurfaceMaps("carpet"), acoustic=useSurfaceMaps("acoustic");
  const scale=useBookingStore(s=>s.screenScale);
  const r=spec.room, center=r.frontZ+r.depth/2;
  const width=Math.min(spec.screen.width*scale,r.width-0.6);
  const front=Math.min(...spec.rows.map(row=>row.z-row.rowSpacing/2-(row.shape==='curved' && row.arcRadius ? Math.max(...row.seats.map(seat=>row.arcRadius!-Math.sqrt(Math.max(0,row.arcRadius!**2-(seat.x-(row.arcCenterX??0))**2)))) : 0)));
  return <group key={spec.id}>
    {!constrained && <directionalLight position={[-r.width*0.25,r.ceilingHeight,center+r.depth*0.3]} intensity={0.32} color="#f4dfc8" castShadow shadow-mapSize={[512,512]} shadow-camera-left={-r.width*0.65} shadow-camera-right={r.width*0.65} shadow-camera-top={r.depth*0.65} shadow-camera-bottom={-r.depth*0.65} shadow-camera-far={r.depth*3} shadow-bias={-0.0002} shadow-normalBias={0.025} shadow-radius={2}/>}
    <ambientLight intensity={0.3} color="#bfcde0"/><hemisphereLight intensity={0.3} color="#c8d8ef" groundColor="#3e2c24"/>
    <pointLight position={[0,spec.screen.bottomElevation+spec.screen.height/2,spec.screen.z+2]} intensity={22} distance={Math.max(12,r.depth)} color="#b6d9ff"/>
    {[-1,1].map(side=><pointLight key={`wash-${side}`} position={[side*(r.width/2-0.6),r.ceilingHeight*0.55,center]} intensity={9} distance={r.depth*0.8} color="#e8b98c"/>)}
    <pointLight position={[0,r.ceilingHeight*0.8,center]} intensity={38} distance={r.depth*1.5} color="#f8e0bf" />
    <mesh position={[0,-0.1,center]} receiveShadow><boxGeometry args={[r.width,0.2,r.depth]}/><meshStandardMaterial color="#1c1c20" roughness={1} {...carpet}/></mesh>
    {mode!=='aerial' && <mesh position={[0,r.ceilingHeight,center]}><boxGeometry args={[r.width,0.15,r.depth]}/><meshStandardMaterial color="#1a1d25" roughness={0.95} {...acoustic}/></mesh>}
    {[-1,1].filter(side=>mode!=='side'||side!==1).map(side=><mesh key={side} position={[side*r.width/2,r.ceilingHeight/2,center]}><boxGeometry args={[0.15,r.ceilingHeight,r.depth]}/><meshStandardMaterial color="#22232c"/></mesh>)}
    {(mode==='aerial'?[r.frontZ]:[r.frontZ,r.frontZ+r.depth]).map(z=><mesh key={z} position={[0,r.ceilingHeight/2,z]}><boxGeometry args={[r.width,r.ceilingHeight,0.15]}/><meshStandardMaterial color="#151722"/></mesh>)}
    <Proscenium width={r.width} height={r.ceilingHeight} screenWidth={width} screenBottom={spec.screen.bottomElevation} screenZ={spec.screen.z} firstRowFrontZ={front}/>
    {[-1,1].filter(side=>mode!=='side'||side!==1).map(side=><group key={`panels-${side}`}>
      {Array.from({length:Math.max(1,Math.floor(r.depth/3.5))},(_,i)=><mesh key={i} position={[side*(r.width/2-0.1),r.ceilingHeight*0.48,r.frontZ+2+i*3.5]}><boxGeometry args={[0.05,r.ceilingHeight*0.68,1.8]}/><meshStandardMaterial color={i%2?'#38353a':'#433e42'} roughness={0.95} {...acoustic}/></mesh>)}
      {mode!=='aerial'&&<mesh position={[side*(r.width/2-0.35),r.ceilingHeight-0.2,center]}><boxGeometry args={[0.035,0.03,r.depth-0.4]}/><meshStandardMaterial color="#82634e" emissive="#b18466" emissiveIntensity={0.28} toneMapped={false}/></mesh>}
    </group>)}
    {spec.zones.filter(z=>z.kind==='balcony' && z.overhangZ!==undefined).map(zone=><mesh key={zone.id} position={[0,zone.deckElevation-0.15,zone.overhangZ!+zone.deckDepth/2]} receiveShadow><boxGeometry args={[r.width-1,0.3,zone.deckDepth]}/><meshStandardMaterial color="#393a43"/></mesh>)}
    {spec.rows.map(row=><group key={row.label}>
      <mesh position={[0,row.elevation-0.06,row.z]} receiveShadow><boxGeometry args={[r.width-2,0.12,row.rowSpacing]}/><meshStandardMaterial color="#3a3031" roughness={0.98} {...carpet}/></mesh>
      {[-1,1].map(side=><mesh key={side} position={[side*(r.width/2-0.7),row.elevation+0.02,row.z-row.rowSpacing/2+0.08]}><boxGeometry args={[0.25,0.04,0.05]}/><meshBasicMaterial color="#d9a65d"/></mesh>)}
    </group>)}
    {spec.obstacles.map(ob=><mesh key={ob.id} position={[ob.position.x,ob.position.y+ob.height/2,ob.position.z]} castShadow receiveShadow>{ob.kind==='pillar' && ob.radius!==undefined?<cylinderGeometry args={[ob.radius,ob.radius,ob.height,20]}/>:<boxGeometry args={[ob.width??0.4,ob.height,ob.depth??0.4]}/>}<meshStandardMaterial color={ob.kind==='railing'?'#b6b8be':'#5f6067'} metalness={ob.kind==='railing'?0.5:0.05} roughness={0.7}/></mesh>)}
    {spec.exits.map(exit=><mesh key={exit.id} position={[exit.position.x,exit.position.y+2,exit.position.z]}><boxGeometry args={[0.7,0.2,0.1]}/><meshBasicMaterial color="#4fc680"/></mesh>)}
    {spec.entrances.filter(e=>e.stepFree).map(entrance=><mesh key={entrance.id} rotation={[-Math.PI/2,0,0]} position={[entrance.position.x,entrance.position.y+0.03,entrance.position.z]}><circleGeometry args={[0.35,24]}/><meshBasicMaterial color="#6fb5ef"/></mesh>)}
  </group>;
}
