import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { extrudeToPlane } from '../src/geometry/cut';
import { meshDataToManifold, type MeshData } from '../src/geometry/meshData';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const lift = (z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1];
const cubeMesh = (size: number): MeshData => {
  const m = wasm.Manifold.cube([size, size, size], true);
  const g = m.getMesh();
  m.delete();
  return { positions: g.vertProperties.slice(), indices: g.triVerts.slice() };
};
const volume = (mesh: MeshData) => {
  const m = meshDataToManifold(wasm, mesh);
  const v = m.volume();
  m.delete();
  return v;
};

describe('extrude down when the plane reaches the plate inside the object', () => {
  // A 40 mm cube resting on the plate (z = 0 to 40); the plane passes (0, 0, 10) tilted 30 degrees about Y,
  // so z = 10 - x tan30: it leaves the cube through its bottom edge at x = 10 / tan30 = 17.32 mm.
  const s = Math.sin(Math.PI / 6), c = Math.cos(Math.PI / 6);
  const plane = { point: [0, 0, 10] as [number, number, number], normal: [s, 0, c] as [number, number, number] };

  it('falls back to the boolean method and gives the analytic volume', () => {
    const r = extrudeToPlane(wasm, { mesh: cubeMesh(40), matrix: lift(20) }, plane);
    expect(r).toHaveLength(1);
    // Over x from -20 to xe the plane is inside the cube: above it (40 - z) high, below it the column z high, so together
    // the full 40 mm; beyond xe (up to x = 20) the plane is under the plate and the whole 40 mm stays. Total: the cube.
    const t = s / c, xe = 10 / t;
    const above = 40 * (30 * (xe + 20) + (t * (xe * xe - 400)) / 2 + 40 * (20 - xe));
    const column = 40 * (10 * (xe + 20) - (t * (xe * xe - 400)) / 2);
    expect(volume(r[0].mesh)).toBeCloseTo(above + column, 0);
    expect(volume(r[0].mesh)).toBeCloseTo(64000, 0);
  });

  it('a plane that truly misses the object still says so', () => {
    expect(() => extrudeToPlane(wasm, { mesh: cubeMesh(10), matrix: lift(5) }, 40)).toThrow('Move the plane so it cuts through the object');
    expect(() => extrudeToPlane(wasm, { mesh: cubeMesh(10), matrix: lift(20) }, 40)).toThrow('Move the plane so it cuts through the object');
  });
});
