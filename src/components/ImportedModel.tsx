'use client';
import { useEffect } from 'react';
import * as THREE from 'three';
import { disposeModel } from '@/engine/importers/geometry';

export type ModelState={root:THREE.Object3D; position:[number,number,number];scale:number;opacity:number;visible:boolean};
/** This component owns the scene tree for exactly its mounted lifetime. */
export default function ImportedModel({model,disposeOnUnmount=true}:{model:ModelState;disposeOnUnmount?:boolean}) {
  useEffect(()=>()=>{if(disposeOnUnmount)disposeModel(model.root);},[model.root,disposeOnUnmount]);
  useEffect(()=>{model.root.traverse(object=>{if(object instanceof THREE.Mesh) for(const material of Array.isArray(object.material)?object.material:[object.material]) {material.transparent=model.opacity<1;material.opacity=model.opacity;material.needsUpdate=true;}});},[model.root,model.opacity]);
  return <primitive object={model.root} position={model.position} scale={model.scale} visible={model.visible} dispose={null} />;
}
