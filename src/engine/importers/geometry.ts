import * as THREE from 'three';

export const MAX_MODEL_BYTES = 25 * 1024 * 1024;
export function fileFormat(name:string):'glb'|'gltf'|'obj' {
  const extension=name.split('.').pop()?.toLowerCase();
  if(extension!=='glb' && extension!=='gltf' && extension!=='obj') throw new Error('Choose a .glb, .gltf or .obj file. IFC/BIM and CAD require external conversion.');
  return extension;
}
export function inspectModel(root:THREE.Object3D, room:{width:number;depth:number;height:number}) {
  root.updateMatrixWorld(true);
  let meshes=0,vertices=0;
  root.traverse(object=>{
    if(!(object instanceof THREE.Mesh)) return;
    const position=object.geometry?.getAttribute('position');
    if(!position || position.count===0) return;
    meshes++;vertices+=position.count;
    if(vertices>2_000_000) throw new Error('Model exceeds the two million vertex limit.');
    for(let i=0;i<position.count;i++) if(!Number.isFinite(position.getX(i)) || !Number.isFinite(position.getY(i)) || !Number.isFinite(position.getZ(i))) throw new Error('Model contains non-finite vertex coordinates.');
  });
  if(!meshes) throw new Error('Model contains no non-empty meshes.');
  if(vertices>2_000_000) throw new Error('Model exceeds the two million vertex limit.');
  const box=new THREE.Box3().setFromObject(root), size=box.getSize(new THREE.Vector3());
  if(box.isEmpty() || ![...box.min.toArray(),...box.max.toArray()].every(Number.isFinite) || Math.max(size.x,size.y,size.z)===0) throw new Error('Model has an empty or non-finite bounding box.');
  const warnings:string[]=[];
  if(size.x>room.width || size.y>room.height || size.z>room.depth) warnings.push('Model is larger than the room; check units and scale.');
  if(Math.max(size.x,size.y,size.z)<0.05) warnings.push('Model is very small; check units and scale.');
  return {box,size,meshes,vertices,warnings};
}
/** Dispose unique resources, including textures. Call once on ownership transfer or removal. */
export function disposeModel(root:THREE.Object3D) {
  const geometries=new Set<THREE.BufferGeometry>(), materials=new Set<THREE.Material>(), textures=new Set<THREE.Texture>(), skeletons=new Set<THREE.Skeleton>();
  root.traverse(object=>{if(object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);if(object instanceof THREE.Mesh){if(object.geometry) geometries.add(object.geometry);for(const material of Array.isArray(object.material)?object.material:[object.material]) if(material) materials.add(material);}});
  for(const material of materials) {for(const value of Object.values(material)) if(value instanceof THREE.Texture) textures.add(value);material.dispose();}
  for(const skeleton of skeletons) skeleton.dispose();
  for(const geometry of geometries) geometry.dispose();
  for(const texture of textures) {const image=texture.source?.data;if(typeof ImageBitmap!=='undefined' && image instanceof ImageBitmap) image.close();texture.dispose();}
}
