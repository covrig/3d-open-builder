import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { manifoldToMeshData, type MeshData } from '../src/geometry/meshData';
import { checkMesh } from '../src/geometry/meshTools';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Separate cubes (edge `size`) at the given centres, as one mesh of several loose parts. */
function cubes(centres: [number, number, number][], size: number): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const c of centres) {
    const cube = wasm.Manifold.cube([size, size, size], true).translate(c);
    const d = manifoldToMeshData(cube);
    cube.delete();
    const base = positions.length / 3;
    positions.push(...d.positions);
    for (const i of d.indices) indices.push(i + base);
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

const overlaps = (mesh: MeshData) => checkMesh(wasm, { mesh, matrix: IDENTITY }, 0.8).items.find((i) => i.id === 'overlaps')!;

describe('overlap check between separate parts', () => {
  it('300 separate cubes finish quickly and none overlap', () => {
    const centres: [number, number, number][] = [];
    for (let i = 0; i < 300; i++) centres.push([(i % 10) * 5, Math.floor((i % 100) / 10) * 5, Math.floor(i / 100) * 5]);
    const mesh = cubes(centres, 2);
    const t0 = performance.now();
    const item = overlaps(mesh);
    const ms = performance.now() - t0;
    console.log(`300 cubes overlap check: ${Math.round(ms)} ms`);
    expect(item.status).toBe('pass');
    expect(item.detail).toBe('300 separate parts, none overlapping.');
    expect(ms).toBeLessThan(3000);
  });

  it('two genuinely overlapping parts are still reported among many', () => {
    const centres: [number, number, number][] = [[0, 0, 0], [1, 0, 0]];
    for (let i = 0; i < 20; i++) centres.push([20 + i * 5, 0, 0]);
    const item = overlaps(cubes(centres, 2));
    expect(item.status).toBe('warn');
    expect(item.detail).toMatch(/^1 pairs? of parts overlap/);
  });

  it('parts that only touch are not reported', () => {
    expect(overlaps(cubes([[0, 0, 0], [2, 0, 0]], 2)).status).toBe('pass');
  });
});
