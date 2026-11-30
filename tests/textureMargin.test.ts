import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { meshDataToManifold, type MeshData } from '../src/geometry/meshData';
import { surfaceTexture, type SurfaceTextureOptions } from '../src/geometry/surfaceTexture';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const meshOf = (m: Manifold): MeshData => {
  const g = m.getMesh();
  return { positions: g.vertProperties.slice(), indices: g.triVerts.slice() };
};
const volumeOf = (mesh: MeshData) => {
  const m = meshDataToManifold(wasm, mesh);
  const v = m.volume();
  m.delete();
  return v;
};

const base: SurfaceTextureOptions = {
  pattern: 'pyramids', cell: 4, gap: 1, depth: 1, mode: 'raised', angle: 0, margin: 0, faces: 'one',
  point: [0, 0, 20], normal: [0, 0, 1],
};

describe('surface texture margin', () => {
  // 40 mm cube centred on the origin: the top face is at z = 20.
  const cube = () => meshOf(wasm.Manifold.cube([40, 40, 40], true));

  it('margin 0 on a flat top face resolves and adds volume', () => {
    const before = volumeOf(cube());
    const r = surfaceTexture(wasm, { mesh: cube(), matrix: IDENTITY }, { ...base, margin: 0 });
    expect(r.faces).toBe(1);
    expect(volumeOf(r.mesh)).toBeGreaterThan(before);
  });

  it('margin above 0 still resolves and adds volume', () => {
    const before = volumeOf(cube());
    const r = surfaceTexture(wasm, { mesh: cube(), matrix: IDENTITY }, { ...base, margin: 5 });
    expect(volumeOf(r.mesh)).toBeGreaterThan(before);
  });

  it('cylinder walls are textured as before', () => {
    const cyl = meshOf(wasm.Manifold.cylinder(30, 15, 15, 64, true));
    const before = volumeOf(cyl);
    const a = Math.PI / 64; // middle of the first facet of the 64-sided wall
    const r = surfaceTexture(wasm, { mesh: cyl, matrix: IDENTITY }, { ...base, point: [15 * Math.cos(a), 15 * Math.sin(a), 0], normal: [Math.cos(a), Math.sin(a), 0], margin: 0 });
    expect(volumeOf(r.mesh)).toBeGreaterThan(before);
  });
});
