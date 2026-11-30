import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { analyze, weld } from '../src/geometry/meshCheck';
import { meshDataToManifold, type MeshData } from '../src/geometry/meshData';
import { repairMesh } from '../src/geometry/meshTools';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const volume = (mesh: MeshData) => {
  const m = meshDataToManifold(wasm, mesh);
  const v = m.volume();
  m.delete();
  return v;
};

/**
 * Cubes (edge `size`, corner at the given point) joined into one mesh, each with its own corners.
 * Every cube is cut into triangles the same way, so the faces two cubes share match exactly.
 */
function cubesAt(corners: [number, number, number][], size: number): MeshData {
  const tris = [0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6];
  const positions: number[] = [];
  const indices: number[] = [];
  for (const c of corners) {
    const base = positions.length / 3;
    for (let v = 0; v < 8; v++) positions.push(c[0] + (v & 1) * size, c[1] + ((v >> 1) & 1) * size, c[2] + ((v >> 2) & 1) * size);
    for (const i of tris) indices.push(i + base);
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

describe('duplicate triangles when welding', () => {
  it('two cubes sharing a face: the shared face (two triangles per cube, opposite winding) is dropped', () => {
    const mesh = cubesAt([[0, 0, 0], [10, 0, 0]], 10);
    const w = weld(mesh);
    expect(w.indices.length / 3).toBe(24 - 4);
    expect(analyze(w)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
  });

  it('repairMesh turns two cubes sharing a face into one solid of the right volume', () => {
    const r = repairMesh(wasm, cubesAt([[0, 0, 0], [10, 0, 0]], 10));
    expect(volume(r.mesh)).toBeCloseTo(2000, 3);
  });

  it('repairMesh handles the same two cubes as STL-style triangle soup', () => {
    const mesh = cubesAt([[0, 0, 0], [10, 0, 0]], 10);
    const pos: number[] = [];
    for (const i of mesh.indices) pos.push(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]);
    const soup: MeshData = { positions: Float32Array.from(pos), indices: Uint32Array.from({ length: mesh.indices.length }, (_, i) => i) };
    expect(volume(repairMesh(wasm, soup).mesh)).toBeCloseTo(2000, 3);
  });

  it('an exact duplicate with the same winding still keeps one copy', () => {
    const cube = cubesAt([[0, 0, 0]], 10);
    const doubled: MeshData = {
      positions: Float32Array.from([...cube.positions, ...cube.positions]),
      indices: Uint32Array.from([...cube.indices, ...[...cube.indices].map((i) => i + cube.positions.length / 3)]),
    };
    const w = weld(doubled);
    expect(w.indices.length / 3).toBe(12);
    expect(analyze(w)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    expect(volume(repairMesh(wasm, doubled).mesh)).toBeCloseTo(1000, 3);
  });
});
