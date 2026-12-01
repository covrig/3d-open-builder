import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MeshData } from '../geometry/meshData';

/**
 * Reading STL and OBJ files into mesh data. Kept apart from importFile.ts so
 * the geometry worker can run it: these readers need no page (3MF does: its
 * reader uses the page's XML parser, so 3MF stays on the page).
 */

export interface ImportedPart {
  name: string;
  /** World-space geometry, welded so shared corners are one vertex. */
  data: MeshData;
  /** #rrggbb, when the file says */
  color?: string;
}

/**
 * Turn a Three.js geometry into indexed MeshData in world space. STL and
 * most loaders give one separate vertex per triangle corner; Manifold needs
 * shared vertices to see a closed solid, so positions are merged (corners closer than
 * `weld`, in the geometry's own units, count as one).
 */
export function geometryToMeshData(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, weld = 1e-4): MeshData {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', geometry.getAttribute('position').clone());
  if (geometry.index) g.setIndex(geometry.index.clone());
  g.applyMatrix4(matrix);
  const welded = mergeVertices(g, weld);
  g.dispose();

  const positions = new Float32Array(welded.getAttribute('position').array);
  const indices = new Uint32Array(welded.index!.array);
  welded.dispose();
  // A mirroring transform turns faces inside out; flip them back.
  if (matrix.determinant() < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
  }
  return { positions, indices };
}

function colorOf(material: THREE.Material | THREE.Material[]): string | undefined {
  const m = Array.isArray(material) ? material[0] : material;
  const color = (m as THREE.MeshStandardMaterial | undefined)?.color;
  return color ? `#${color.getHexString()}` : undefined;
}

/**
 * One part from several meshes that came from one 3MF object (the loader splits an object with
 * per-triangle materials into a mesh per material): world-space geometry joined before welding,
 * so the pieces connect again. The colour is that of the material with the most triangles.
 */
function mergedPart(meshes: THREE.Mesh[], readColors: boolean, weld: number): ImportedPart {
  const positions: number[] = [];
  const indices: number[] = [];
  const triangles = new Map<string, number>();
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const base = positions.length / 3;
    const world = g.getAttribute('position').clone().applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i < world.count; i++) positions.push(world.getX(i), world.getY(i), world.getZ(i));
    const n = g.index ? g.index.count : world.count;
    for (let i = 0; i < n; i += 3) {
      const a = g.index ? g.index.getX(i) : i, b = g.index ? g.index.getX(i + 1) : i + 1, c = g.index ? g.index.getX(i + 2) : i + 2;
      // A mirroring transform turns faces inside out; flip them back.
      if (mesh.matrixWorld.determinant() < 0) indices.push(base + a, base + c, base + b);
      else indices.push(base + a, base + b, base + c);
    }
    const color = readColors ? colorOf(mesh.material) : undefined;
    if (color) triangles.set(color, (triangles.get(color) ?? 0) + n / 3);
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  joined.setIndex(indices);
  const data = geometryToMeshData(joined, new THREE.Matrix4(), weld);
  joined.dispose();
  let color: string | undefined;
  let most = 0;
  for (const [c, n] of triangles) if (n > most) { most = n; color = c; }
  return { name: meshes[0].name || meshes[0].parent?.name || '', data, color };
}

/**
 * Colours are only read from 3MF; the OBJ reader gives every part its default white.
 * `mergeSiblings` (3MF): the meshes sharing one parent come from one object, so they make one part.
 */
export function partsFromGroup(root: THREE.Object3D, fallbackName: string, readColors = true, weld = 1e-4, mergeSiblings = false): ImportedPart[] {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry.getAttribute('position')) return;
    meshes.push(mesh);
  });
  // Each entry is one part; siblings after the first join the entry of the first.
  const groups: THREE.Mesh[][] = [];
  const byParent = new Map<THREE.Object3D, THREE.Mesh[]>();
  for (const mesh of meshes) {
    const siblings = mergeSiblings && mesh.parent ? byParent.get(mesh.parent) : undefined;
    if (siblings) { siblings.push(mesh); continue; }
    const group = [mesh];
    groups.push(group);
    if (mergeSiblings && mesh.parent) byParent.set(mesh.parent, group);
  }
  return groups.map((group) => {
    if (group.length === 1) {
      const mesh = group[0];
      return {
        name: mesh.name || mesh.parent?.name || fallbackName,
        data: geometryToMeshData(mesh.geometry, mesh.matrixWorld, weld),
        color: readColors ? colorOf(mesh.material) : undefined,
      };
    }
    const part = mergedPart(group, readColors, weld);
    return { ...part, name: part.name || fallbackName };
  });
}

/**
 * Drop parts with no triangles; refuse a file with no usable geometry or with
 * NaN / infinite coordinates (those would break every later step).
 */
export function checkParts(parts: ImportedPart[]): ImportedPart[] {
  const usable = parts.filter((p) => p.data.indices.length > 0);
  if (usable.length === 0) throw new Error('This file has no usable geometry.');
  for (const p of usable) {
    const pos = p.data.positions;
    for (let i = 0; i < pos.length; i++) {
      if (!Number.isFinite(pos[i])) throw new Error('This file contains invalid numbers (NaN or infinity) and cannot be opened.');
    }
  }
  return usable;
}

/** An STL or OBJ file's parts (STL: the file's bytes; OBJ: its text). */
export function parseMeshFile(a: { format: 'stl'; buffer: ArrayBuffer; name: string } | { format: 'obj'; text: string; name: string }): ImportedPart[] {
  if (a.format === 'stl') return checkParts([{ name: a.name, data: geometryToMeshData(new STLLoader().parse(a.buffer), new THREE.Matrix4()) }]);
  return checkParts(partsFromGroup(new OBJLoader().parse(a.text), a.name, false));
}
