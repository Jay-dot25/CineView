'use client';
import { useSyncExternalStore } from 'react';
const KEY='cineview.lowGraphics';
let memory=false;
const listeners=new Set<()=>void>();
export function shouldMountWebGL(lowGraphics:boolean,failed:boolean):boolean{return !lowGraphics&&!failed;}
export function setLowGraphics(value:boolean){memory=value;try{localStorage.setItem(KEY,value?'1':'0');}catch{/* memory fallback */}listeners.forEach(fn=>fn());}
function snapshot(){try{return localStorage.getItem(KEY)==='1'||memory;}catch{return memory;}}
function subscribe(fn:()=>void){listeners.add(fn);const changed=(e:StorageEvent)=>{if(e.key===KEY){memory=e.newValue==='1';fn();}};window.addEventListener('storage',changed);return()=>{listeners.delete(fn);window.removeEventListener('storage',changed);};}
/** Server snapshot starts in 2D to avoid creating a context before preference hydration. */
export function useLowGraphics(){return useSyncExternalStore(subscribe,snapshot,()=>true);}
