import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { meshDataToManifold, type MeshData } from '../src/geometry/meshData';
import { layoutStats, surfaceTexture, TEXTURE_LIMITS, type SurfaceTextureOptions } from '../src/geometry/surfaceTexture';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const cube = (size: number): MeshData => {
  const g = wasm.Manifold.cube([size, size, size], true).getMesh();
  return { positions: g.vertProperties.slice(), indices: g.triVerts.slice() };
};
const volumeOf = (mesh: MeshData) => {
  const m = meshDataToManifold(wasm, mesh);
  const v = m.volume();
  m.delete();
  return v;
};
const options = (size: number, cell: number): SurfaceTextureOptions => ({
  pattern: 'pyramids', cell, gap: cell >= 4 ? 1 : 0.4, depth: 1, mode: 'raised', angle: 0, margin: 0, faces: 'one',
  point: [0, 0, size / 2], normal: [0, 0, 1],
});

describe('texture tile limit', () => {
  it('a face far over the limit throws the usual message and builds only a few more spots than the limit allows', () => {
    // 1000 mm face with 1.3 mm cells: about 590 000 spots over the face, 6 000 allowed.
    layoutStats.built = 0;
    expect(() => surfaceTexture(wasm, { mesh: cube(1000), matrix: IDENTITY }, options(1000, 1.3)))
      .toThrow(/^This pattern would have (too many|[\d.,]+) features: use a larger cell, or texture one face\.$/);
    expect(layoutStats.built).toBeGreaterThan(0);
    expect(layoutStats.built).toBeLessThanOrEqual(TEXTURE_LIMITS.maxTiles + 1);
  });

  it('still works: a face just under the limit is textured with every spot built', () => {
    // 112 mm face, 1.5 mm cells: a little under 6 000 spots.
    layoutStats.built = 0;
    const r = surfaceTexture(wasm, { mesh: cube(112), matrix: IDENTITY }, options(112, 1.5));
    expect(r.tiles).toBeGreaterThan(5000);
    expect(r.tiles).toBeLessThanOrEqual(TEXTURE_LIMITS.maxTiles);
    expect(layoutStats.built).toBe(r.tiles);
    expect(volumeOf(r.mesh)).toBeGreaterThan(112 ** 3);
  }, 120000);

  it('a thin long face is judged by the spots inside its outline, not by its bounding square', () => {
    // 2000 x 4 x 4 bar: a huge bounding square, but only the strip along the top face holds spots (about 1 500 of them).
    const g = wasm.Manifold.cube([2000, 4, 4], true).getMesh();
    const bar = { positions: g.vertProperties.slice(), indices: g.triVerts.slice() };
    layoutStats.built = 0;
    const r = surfaceTexture(wasm, { mesh: bar, matrix: IDENTITY }, { ...options(4, 4), point: [0, 0, 2] });
    expect(r.tiles).toBeLessThanOrEqual(TEXTURE_LIMITS.maxTiles);
    expect(layoutStats.built).toBe(r.tiles);
  }, 120000);
});
