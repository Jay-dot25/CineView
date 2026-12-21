'use client';
import { useEffect, useRef, useState } from 'react';
import { loadLocalModel } from '@/engine/importers/loader';
import { disposeModel } from '@/engine/importers/geometry';
import type { ModelState } from './ImportedModel';

export default function ImportModelPanel({model,setModel,room,showtimeId}:{model:ModelState|null;setModel:(model:ModelState|null)=>void;room:{width:number;depth:number;height:number};showtimeId:string|null}) {
  const [message,setMessage]=useState('');
  const serial=useRef(0);
  useEffect(()=>()=>{serial.current++;},[showtimeId]);
  const load=async(file:File)=>{
    const current=++serial.current;setMessage('Loading local model…');
    try {const result=await loadLocalModel(file,room);if(current!==serial.current){disposeModel(result.root);return;}setModel({root:result.root,position:[0,0,0],scale:1,opacity:1,visible:true});setMessage(result.warnings.join(' ') || `Loaded ${result.meshes} meshes (${result.vertices} vertices).`);}
    catch(error){if(current===serial.current)setMessage(error instanceof Error?error.message:'Could not load model.');}
  };
  const update=(patch:Partial<ModelState>)=>{if(model)setModel({...model,...patch});};
  return <details className="absolute right-3 top-14 z-20 max-h-[45vh] w-60 overflow-y-auto rounded md:top-3 border border-ink-600 bg-ink-900/95 p-2 text-xs text-paper-100">
    <summary className="cursor-pointer font-semibold">Import 3D Model</summary>
    <p className="mt-2 text-slate-300">Local GLB, embedded glTF or OBJ, max 25 MiB. IFC/BIM and CAD need external conversion.</p>
    <input className="mt-2 w-full text-[10px]" aria-label="Import 3D model" type="file" accept=".glb,.gltf,.obj" onChange={e=>{const file=e.target.files?.[0];if(file) void load(file);e.target.value='';}} />
    <p role="status" className="mt-1 text-slate-300">{message}</p>
    {model && <div className="mt-2 space-y-1">
      <label className="block"><input type="checkbox" checked={model.visible} onChange={e=>update({visible:e.target.checked})} /> Visible</label>
      {(['X','Y','Z'] as const).map((axis,i)=><label key={axis} className="flex justify-between">{axis}<input aria-label={`Model ${axis} position`} className="w-20 bg-ink-800" type="number" step="0.1" value={model.position[i]} onChange={e=>{const p=[...model.position] as [number,number,number];p[i]=Number(e.target.value);update({position:p});}} /></label>)}
      <label className="flex justify-between">Scale <input aria-label="Model scale" className="w-20 bg-ink-800" type="number" min="0.01" max="100" step="0.1" value={model.scale} onChange={e=>update({scale:Math.max(0.01,Math.min(100,Number(e.target.value)||0.01))})}/></label>
      <label className="block">Opacity <input aria-label="Model opacity" type="range" min="0.05" max="1" step="0.05" value={model.opacity} onChange={e=>update({opacity:Number(e.target.value)})}/></label>
      <button className="border border-ink-600 px-2 py-1" type="button" onClick={()=>{serial.current++;setModel(null);setMessage('Model cleared.');}}>Clear Imported Model</button>
    </div>}
  </details>;
}
