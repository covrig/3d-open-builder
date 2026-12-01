// @vitest-environment happy-dom
// A 3MF object with per-triangle materials (painted faces) is one part, not one part per material.
import { strToU8, zipSync } from 'fflate';
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { analyze } from '../src/geometry/meshCheck';
import { meshDataToManifold } from '../src/geometry/meshData';
import { createPrimitive } from '../src/geometry/primitives';
import { importFile } from '../src/io/importFile';
import { build3mfModel, CONTENT_TYPES, RELS } from '../src/io/threemf';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const file3mf = (model: string) =>
  new File([zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES),
    '_rels/.rels': strToU8(RELS),
    '3D/3dmodel.model': strToU8(model),
  }) as Uint8Array<ArrayBuffer>], 'painted.3mf');

/** A 10 mm cube whose triangles on the top face (z = +5) use material 1 (blue), the rest the object's material 0 (red). */
function paintedCube(): File {
  const cube = createPrimitive(wasm, 'cube', 10);
  const p = cube.positions, ix = cube.indices;
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>',
    '<basematerials id="1"><base name="red" displaycolor="#FF0000FF"/><base name="blue" displaycolor="#0000FFFF"/></basematerials>',
    '<object id="2" type="model" pid="1" pindex="0"><mesh><vertices>',
  ];
  for (let i = 0; i < p.length; i += 3) out.push(`<vertex x="${p[i]}" y="${p[i + 1]}" z="${p[i + 2]}"/>`);
  out.push('</vertices><triangles>');
  for (let i = 0; i < ix.length; i += 3) {
    const top = [0, 1, 2].every((k) => p[ix[i + k] * 3 + 2] > 4.9);
    out.push(`<triangle v1="${ix[i]}" v2="${ix[i + 1]}" v3="${ix[i + 2]}"${top ? ' pid="1" p1="1"' : ''}/>`);
  }
  out.push('</triangles></mesh></object></resources><build><item objectid="2"/></build></model>');
  return file3mf(out.join('\n'));
}

describe('3MF object with painted faces', () => {
  it('imports as one closed solid part with the majority colour', async () => {
    const parts = await importFile(paintedCube());
    expect(parts).toHaveLength(1);
    const [part] = parts;
    expect(part.data.indices.length / 3).toBe(12);
    expect(part.data.positions.length / 3).toBe(8);
    expect(analyze(part.data)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    const m = meshDataToManifold(wasm, part.data);
    expect(m.volume()).toBeCloseTo(1000, 3);
    m.delete();
    expect(part.color).toBe('#ff0000');
  });

  it('still works: a 3MF with two objects gives two parts, each with its own colour', async () => {
    const mk = (name: string, color: string, dx: number) => ({
      name,
      color,
      mesh: createPrimitive(wasm, 'cube', 10),
      matrix: identity.map((v, i) => (i === 12 ? dx : v)),
    });
    const parts = await importFile(file3mf(build3mfModel([mk('A', '#e03131', 0), mk('B', '#1971c2', 30)])));
    expect(parts).toHaveLength(2);
    expect(parts.map((q) => q.color)).toEqual(['#e03131', '#1971c2']);
    for (const q of parts) expect(q.data.indices.length / 3).toBe(12);
  });
});
