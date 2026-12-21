'use client';

import { SCREEN_ASSEMBLY, stageApron } from '@/engine/auditorium/screenStage';

/** Illustrative screen wall and stage, shared by spec and grid auditoriums. */
export default function Proscenium({width,height,screenWidth,screenBottom,screenZ,firstRowFrontZ}:{width:number;height:number;screenWidth:number;screenBottom:number;screenZ:number;firstRowFrontZ:number}) {
  const apron=stageApron(screenZ,firstRowFrontZ);
  const curtainWidth=Math.max(0, (width-screenWidth)/2-0.12);
  return <group>
    {/* The front face is only 6 cm behind the screen plane. */}
    <mesh position={[0,height/2,screenZ+SCREEN_ASSEMBLY.prosceniumFaceZ-0.04]} receiveShadow>
      <boxGeometry args={[width,height,0.08]}/><meshStandardMaterial color="#34313a" roughness={1}/>
    </mesh>
    {curtainWidth>0.08 && [-1,1].map(side=><group key={side}>
      <mesh position={[side*(screenWidth/2+0.12+curtainWidth/2),height/2,screenZ-0.025]} receiveShadow>
        <boxGeometry args={[curtainWidth,height,0.06]}/><meshStandardMaterial color="#332129" roughness={1}/>
      </mesh>
      {Array.from({length:Math.max(1,Math.floor(curtainWidth/0.4))},(_,i)=><mesh key={i} position={[side*(screenWidth/2+0.2+i*0.4),height/2,screenZ+0.012]}>
        <boxGeometry args={[0.045,height,0.025]}/><meshStandardMaterial color="#493039" roughness={1}/>
      </mesh>)}
    </group>)}
    {apron.depth>0.05 && <group>
      <mesh position={[0,0.07,apron.center]} receiveShadow><boxGeometry args={[width-0.1,0.14,apron.depth]}/><meshStandardMaterial color="#343034" roughness={0.98}/></mesh>
      <mesh position={[0,0.145,apron.end-0.025]}><boxGeometry args={[width-0.25,0.012,0.035]}/><meshStandardMaterial color="#665040" emissive="#a16b3d" emissiveIntensity={0.22} roughness={1}/></mesh>
    </group>}
    {/* Gently graze the wall, not the picture. */}
    {[-1,1].map(side=><pointLight key={side} position={[side*Math.min(width*0.37,screenWidth*0.58),Math.min(height-0.4,screenBottom+1.2),screenZ+1.1]} color="#e3b893" intensity={7} distance={Math.max(7,width*0.7)} decay={2}/>)}
  </group>;
}
