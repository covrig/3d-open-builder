// The colour written into the 3MF XML attribute is escaped; ordinary colours are written as before.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { build3mfModel } from '../src/io/threemf';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const item = (color: string) => ({ mesh: createPrimitive(wasm, 'cube'), matrix: identity, name: 'Cube', color });

describe('3MF colour attribute', () => {
  it('writes a valid colour exactly as before', () => {
    expect(build3mfModel([item('#e03131')])).toContain('<base name="Cube" displaycolor="#E03131FF"/>');
  });

  it('escapes a colour that would break out of the attribute', () => {
    const xml = build3mfModel([item('#ff0000"/><evil x="')]);
    expect(xml).not.toContain('<evil');
    expect(xml).not.toContain('"/><');
    expect(xml).toContain('displaycolor="#FF0000&#34;/&#62;&#60;EVIL X=&#34;FF"');
  });
});
