// The 3MF model is written in byte chunks (a string of millions of triangles is too long for the engine).
// Every size gives the same bytes as the old single string did.
import { strFromU8, unzipSync } from 'fflate';
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { bakeMesh } from '../src/geometry/meshData';
import { createPrimitive } from '../src/geometry/primitives';
import { build3mfModel, build3mfModelBytes, export3mf, type ColoredPlacedMesh } from '../src/io/threemf';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

/** The old one-string builder, kept here as the reference the chunked one must match byte for byte. */
const XML_FORBIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const escapeXml = (s: string) => s.replace(XML_FORBIDDEN, '').replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (v: number) => String(Math.round(v * 1e6) / 1e6);
function oldBuild(items: ColoredPlacedMesh[]): string {
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">');
  out.push('<metadata name="Application">3D Open Builder</metadata>');
  out.push('<resources>');
  out.push('<basematerials id="1">');
  for (const item of items) out.push(`<base name="${escapeXml(item.name)}" displaycolor="${escapeXml(item.color.toUpperCase())}FF"/>`);
  out.push('</basematerials>');
  items.forEach((item, index) => {
    const { positions: p, indices } = bakeMesh(item);
    out.push(`<object id="${index + 2}" type="model" name="${escapeXml(item.name)}" pid="1" pindex="${index}"><mesh><vertices>`);
    for (let i = 0; i < p.length; i += 3) out.push(`<vertex x="${num(p[i])}" y="${num(p[i + 1])}" z="${num(p[i + 2])}"/>`);
    out.push('</vertices><triangles>');
    for (let i = 0; i < indices.length; i += 3) out.push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>`);
    out.push('</triangles></mesh></object>');
  });
  out.push('</resources>');
  out.push('<build>');
  items.forEach((_, index) => out.push(`<item objectid="${index + 2}"/>`));
  out.push('</build>');
  out.push('</model>');
  return out.join('\n');
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const move = (x: number) => identity.map((v, i) => (i === 12 ? x : v));
const scene = (): ColoredPlacedMesh[] => [
  { mesh: createPrimitive(wasm, 'cube', 10), matrix: identity, name: 'Cube', color: '#e03131' },
  { mesh: createPrimitive(wasm, 'sphere', 7), matrix: move(25.123456789), name: 'Ball <é☃> "&"', color: '#1971c2' },
  { mesh: createPrimitive(wasm, 'cylinder', 5), matrix: move(-30), name: 'Zylinder', color: '#2f9e44' },
];
const join = (chunks: Uint8Array[]) => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
};

describe('3MF model written in chunks', () => {
  it('gives the very same bytes as the old string, for a multi-object coloured scene', () => {
    const items = scene();
    const expected = new TextEncoder().encode(oldBuild(items));
    expect(join(build3mfModelBytes(items))).toEqual(expected);
  });

  it.each([1, 2, 7, 50, 1000])('chunks of %i lines give the same bytes (and several chunks)', (lines) => {
    const items = scene();
    const expected = new TextEncoder().encode(oldBuild(items));
    const chunks = build3mfModelBytes(items, lines);
    expect(join(chunks)).toEqual(expected);
    if (lines <= 50) expect(chunks.length).toBeGreaterThan(5);
  });

  it('still works: build3mfModel gives the same string, and export3mf holds the same model bytes', () => {
    const items = scene();
    const text = oldBuild(items);
    expect(build3mfModel(items)).toBe(text);
    const model = unzipSync(export3mf(items))['3D/3dmodel.model'];
    expect(strFromU8(model)).toBe(text);
  });
});
