import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { ISO_THREADS, makeThreaded, type ThreadSize } from '../src/geometry/threads';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const SIZES = Object.keys(ISO_THREADS) as ThreadSize[];

describe('thread triangle limit', () => {
  // The Add bolt / rod dialog starts at length 20; a nut is built from its own height (m + 2).
  it('every size at its default length builds far below the limit', () => {
    for (const size of SIZES) {
      for (const kind of ['rod', 'bolt'] as const) {
        const n = makeThreaded(wasm, { kind, size, length: 20, clearance: 0 }).mesh.indices.length / 3;
        expect(n).toBeLessThan(250_000);
      }
    }
  });

  it('the finest quality at the default length stays below the limit for the smallest pitch', () => {
    const n = makeThreaded(wasm, { kind: 'rod', size: 'M2', length: 20, clearance: 0, quality: 'fine' }).mesh.indices.length / 3;
    expect(n).toBeLessThan(250_000);
  });

  it('a very long M2 thread is refused with a hint', () => {
    expect(() => makeThreaded(wasm, { kind: 'rod', size: 'M2', length: 5000, clearance: 0 })).toThrow(/Draft quality or a shorter length/);
  });

  it('a long M2 thread over the limit is refused before it is built', () => {
    expect(() => makeThreaded(wasm, { kind: 'bolt', size: 'M2', length: 400, clearance: 0 })).toThrow(/Draft quality or a shorter length/);
  });
});

describe('nut wall at the flats', () => {
  // The Add nut dialog starts at clearance 0.2 and allows up to 1.
  it('every size builds at the default clearance', () => {
    for (const size of SIZES) {
      const nut = makeThreaded(wasm, { kind: 'nut', size, length: 0, clearance: 0.2 });
      expect(nut.mesh.indices.length).toBeGreaterThan(0);
    }
  });

  it('a nut whose wall at the flats would be thinner than 0.4 mm is refused', () => {
    expect(() => makeThreaded(wasm, { kind: 'nut', size: 'M2', clearance: 1, length: 0 })).toThrow(/wall/i);
    expect(() => makeThreaded(wasm, { kind: 'nut', size: 'M3', clearance: 1, length: 0 })).toThrow(/wall/i);
  });

  it('the 0.3 mm the clearance tip suggests for printed bolts still builds, for every size', () => {
    for (const size of SIZES) {
      expect(makeThreaded(wasm, { kind: 'nut', size, length: 0, clearance: 0.3 }).mesh.indices.length).toBeGreaterThan(0);
    }
  });

  it('larger sizes still build at the full clearance range', () => {
    for (const size of ['M6', 'M10', '1/2-13'] as const) {
      expect(makeThreaded(wasm, { kind: 'nut', size, length: 0, clearance: 1 }).mesh.indices.length).toBeGreaterThan(0);
    }
  });
});
