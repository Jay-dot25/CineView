import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { disposeModel, fileFormat, inspectModel, MAX_MODEL_BYTES } from './geometry';

/** Local only. Separate external glTF assets are intentionally not fetched. */
export async function loadLocalModel(file:File,room:{width:number;depth:number;height:number}) {
  const format=fileFormat(file.name);
  if(!file.size || file.size>MAX_MODEL_BYTES) throw new Error('File must be non-empty and at most 25 MiB.');
  const data=await file.arrayBuffer();
  let root:THREE.Object3D;
  if(format==='obj') root=new OBJLoader().parse(new TextDecoder().decode(data));
  else {
    const manager=new THREE.LoadingManager();
    manager.setURLModifier(url=>{if(url.startsWith('data:') || url.startsWith('blob:')) return url;throw new Error('External glTF resources are not supported; use a self-contained GLB or embedded glTF.');});
    const loader=new GLTFLoader(manager);
    root=(await loader.parseAsync(format==='gltf'?new TextDecoder().decode(data):data,'')).scene;
  }
  try {return {root,...inspectModel(root,room)};}
  catch(error) {disposeModel(root);throw error;}
}
