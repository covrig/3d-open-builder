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

const TRIS = [0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6];

/** A cube (edge `size`, corner at `at`) as 8 vertices and 12 triangles. */
function cube(at: [number, number, number], size: number): MeshData {
  const positions: number[] = [];
  for (let v = 0; v < 8; v++) positions.push(at[0] + (v & 1) * size, at[1] + ((v >> 1) & 1) * size, at[2] + ((v >> 2) & 1) * size);
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(TRIS) };
}

const reversed = (indices: ArrayLike<number>, offset: number) => {
  const out: number[] = [];
  for (let i = 0; i < indices.length; i += 3) out.push(indices[i] + offset, indices[i + 2] + offset, indices[i + 1] + offset);
  return out;
};

/** Every face written twice, the reversed copy on its own vertices. */
function doubleSidedSeparate(c: MeshData): MeshData {
  return {
    positions: Float32Array.from([...c.positions, ...c.positions]),
    indices: Uint32Array.from([...c.indices, ...reversed(c.indices, c.positions.length / 3)]),
  };
}

/** Every face written twice, the reversed copy on the same vertices. */
function doubleSidedShared(c: MeshData): MeshData {
  return { positions: c.positions, indices: Uint32Array.from([...c.indices, ...reversed(c.indices, 0)]) };
}

describe('weld of a double-sided model', () => {
  it('reversed copy on separate vertices: keeps one copy, closed solid of volume 1000', () => {
    const mesh = doubleSidedSeparate(cube([0, 0, 0], 10));
    const w = weld(mesh);
    expect(w.indices.length / 3).toBe(12);
    expect(analyze(w)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    expect(analyze(w).signedVolume).toBeCloseTo(1000, 3);
    expect(volume(repairMesh(wasm, mesh).mesh)).toBeCloseTo(1000, 3);
  });

  it('reversed copy sharing the vertices: 12 triangles', () => {
    const mesh = doubleSidedShared(cube([0, 0, 0], 10));
    const w = weld(mesh);
    expect(w.indices.length / 3).toBe(12);
    expect(analyze(w)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
  });
});
