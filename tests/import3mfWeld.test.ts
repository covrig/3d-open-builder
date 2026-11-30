// @vitest-environment happy-dom
// 3MF files in metres (or feet): corners are welded 1e-4 mm apart, not 1e-4 of the file's own unit.
import { strToU8, zipSync } from 'fflate';
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { bounds } from '../src/geometry/meshOps';
import { createPrimitive } from '../src/geometry/primitives';
import { importFile } from '../src/io/importFile';
import { build3mfModel, CONTENT_TYPES, RELS } from '../src/io/threemf';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A cube `side` file units wide, in a 3MF that says its unit is `unit`. */
function cube3mf(side: number, unit: string): File {
  const item = { mesh: createPrimitive(wasm, 'cube', { width: side, depth: side, height: side }), matrix: identity, name: 'Cube', color: '#e03131' };
  const model = build3mfModel([item]).replace('unit="millimeter"', `unit="${unit}"`);
  const bytes = zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES),
    '_rels/.rels': strToU8(RELS),
    '3D/3dmodel.model': strToU8(model),
  });
  return new File([bytes as Uint8Array<ArrayBuffer>], 'a.3mf');
}

describe('3MF weld tolerance in the file\'s own unit', () => {
  it('a metre file keeps 0.05 mm detail (a 5e-5 m cube is still a cube)', async () => {
    const [part] = await importFile(cube3mf(5e-5, 'meter'));
    expect(part.data.positions.length / 3).toBe(8);
    expect(part.data.indices.length / 3).toBe(12);
    const b = bounds(part.data);
    expect(b.max[0] - b.min[0]).toBeCloseTo(0.05, 4);
  });

  it('a foot file keeps 0.015 mm detail (a 5e-5 ft cube)', async () => {
    const [part] = await importFile(cube3mf(5e-5, 'foot'));
    expect(part.data.positions.length / 3).toBe(8);
  });

  it('still works: a millimetre file welds corners 1e-4 mm apart, as before', async () => {
    const [big] = await importFile(cube3mf(10, 'millimeter'));
    expect(big.data.positions.length / 3).toBe(8);
    expect(big.data.indices.length / 3).toBe(12);
    const b = bounds(big.data);
    expect(b.max[0] - b.min[0]).toBeCloseTo(10, 4);
    // 0.00005 mm is below the 1e-4 mm weld: that cube collapses to one point, as before.
    const [tiny] = await importFile(cube3mf(5e-5, 'millimeter'));
    expect(tiny.data.positions.length / 3).toBe(1);
  });

  it('still works: an inch file imports at the right size', async () => {
    const [part] = await importFile(cube3mf(1, 'inch'));
    const b = bounds(part.data);
    expect(b.max[0] - b.min[0]).toBeCloseTo(25.4, 4);
    expect(part.data.indices.length / 3).toBe(12);
  });
});
