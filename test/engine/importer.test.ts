import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { disposeModel, fileFormat, inspectModel } from '@/engine/importers/geometry';

const room={width:10,depth:10,height:5};
describe('local geometry import validation',()=>{
  it('accepts supported extensions and rejects other formats',()=>{
    expect(fileFormat('theatre.GLB')).toBe('glb');expect(fileFormat('room.gltf')).toBe('gltf');expect(fileFormat('pillar.obj')).toBe('obj');expect(()=>fileFormat('plan.ifc')).toThrow(/external conversion/);
  });
  it('rejects empty or nonfinite meshes and reports room fit',()=>{
    expect(()=>inspectModel(new THREE.Group(),room)).toThrow(/no non-empty meshes/);
    const bad=new THREE.BufferGeometry();bad.setAttribute('position',new THREE.Float32BufferAttribute([NaN,0,0,0,0,0,1,1,1],3));
    expect(()=>inspectModel(new THREE.Mesh(bad),room)).toThrow(/non-finite/);bad.dispose();
    const geometry=new THREE.BoxGeometry(20,2,2),material=new THREE.MeshBasicMaterial();const mesh=new THREE.Mesh(geometry,material);
    expect(inspectModel(mesh,room).warnings[0]).toMatch(/larger than the room/);
    disposeModel(mesh);
  });
  it('disposes each shared geometry and material only once',()=>{
    const geometry=new THREE.BoxGeometry(),material=new THREE.MeshBasicMaterial();const g=vi.spyOn(geometry,'dispose'),m=vi.spyOn(material,'dispose');const root=new THREE.Group();root.add(new THREE.Mesh(geometry,material),new THREE.Mesh(geometry,material));disposeModel(root);expect(g).toHaveBeenCalledTimes(1);expect(m).toHaveBeenCalledTimes(1);
  });
});

describe('local loader',()=>{
  it('parses a local OBJ and rejects unsupported extensions',async()=>{
    const {loadLocalModel}=await import('@/engine/importers/loader');
    const source=new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    const file={name:'triangle.obj',size:source.byteLength,arrayBuffer:async()=>source.buffer} as File;
    const result=await loadLocalModel(file,room);expect(result.meshes).toBe(1);expect(result.vertices).toBe(3);disposeModel(result.root);
    await expect(loadLocalModel({...file,name:'triangle.ifc'} as File,room)).rejects.toThrow(/external conversion/);
  });
});
