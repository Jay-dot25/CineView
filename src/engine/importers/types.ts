/** Import is a Phase 3B boundary, not a parser. All geometry must be normalized
 * to metres, Y-up and mapped into an auditorium coordinate frame by an adapter.
 * IFC/BIM and CAD require an external conversion step to GLB/GLTF or OBJ;
 * this interface does not claim to parse, validate or certify those formats. */
export type ImportFormat = 'glb' | 'gltf' | 'obj';
export interface GeometryImportRequest { format: ImportFormat; data: ArrayBuffer; sourceName: string; units: 'm' | 'cm' | 'mm'; }
export interface ImportedObstacle { id: string; bounds: { min: [number,number,number]; max: [number,number,number] }; sourceName: string }
export interface GeometryImportResult { obstacles: ImportedObstacle[]; warnings: string[]; provenance: { sourceName: string; format: ImportFormat; units: string } }
export interface GeometryImporter { import(request: GeometryImportRequest): Promise<GeometryImportResult>; }
