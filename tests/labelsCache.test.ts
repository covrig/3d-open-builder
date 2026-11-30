// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeLabel, makeSprite } from '../src/scene/labels';

/** happy-dom has no 2D canvas: hand out a fake one that only measures text. */
let canvases = 0;
const disposed = { texture: 0, geometry: 0, material: 0 };

beforeEach(() => {
  canvases = 0;
  disposed.texture = disposed.geometry = disposed.material = 0;
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return create(tag);
    canvases++;
    return {
      width: 0,
      height: 0,
      getContext: () => ({ font: '', fillStyle: '', textBaseline: '', measureText: (t: string) => ({ width: t.length * 10 }), fillText() {} }),
    } as unknown as HTMLCanvasElement;
  }) as typeof document.createElement);
  vi.spyOn(THREE.Texture.prototype, 'dispose').mockImplementation(() => void disposed.texture++);
  vi.spyOn(THREE.BufferGeometry.prototype, 'dispose').mockImplementation(() => void disposed.geometry++);
  vi.spyOn(THREE.Material.prototype, 'dispose').mockImplementation(() => void disposed.material++);
});
afterEach(() => vi.restoreAllMocks());

const colour = '#112233';

describe('ruler label caches stay bounded', () => {
  it('2,000 distinct label texts keep the live textures, geometries and materials bounded and dispose the evicted ones', () => {
    for (let i = 0; i < 2000; i++) makeLabel(`${i}.00 mm`, colour, 4);
    // Every label made one canvas/texture, geometry and material.
    expect(canvases).toBe(2000);
    expect(canvases - disposed.texture).toBeLessThanOrEqual(600);
    expect(2000 - disposed.geometry).toBeLessThanOrEqual(600);
    expect(2000 - disposed.material).toBeLessThanOrEqual(600);
    expect(disposed.texture).toBeGreaterThan(1000);
  });

  it('2,000 distinct sprite texts keep the live textures bounded', () => {
    for (let i = 0; i < 2000; i++) makeSprite(`s${i}`, colour, 1);
    expect(canvases - disposed.texture).toBeLessThanOrEqual(600);
    expect(disposed.texture).toBeGreaterThan(1000);
  });

  it('still works: a repeated text reuses the same texture, geometry and material', () => {
    const a = makeLabel('12.50 mm', colour, 4);
    const b = makeLabel('12.50 mm', colour, 6);
    expect(b.geometry).toBe(a.geometry);
    expect(b.material).toBe(a.material);
    expect(canvases).toBe(1);
    const s1 = makeSprite('X', colour, 1);
    const s2 = makeSprite('X', colour, 2);
    expect((s2.material as THREE.SpriteMaterial).map).toBe((s1.material as THREE.SpriteMaterial).map);
    expect(canvases).toBe(2);
  });

  it('still works: a text used again and again survives the eviction of the older ones', () => {
    const keep = makeLabel('keep', colour, 4);
    const keepTexture = (keep.material as THREE.MeshBasicMaterial).map;
    for (let i = 0; i < 2000; i++) {
      makeLabel(`t${i}`, colour, 4);
      if (i % 50 === 0) expect(makeLabel('keep', colour, 4).geometry).toBe(keep.geometry);
    }
    const again = makeLabel('keep', colour, 4);
    expect(again.geometry).toBe(keep.geometry);
    expect(again.material).toBe(keep.material);
    expect((again.material as THREE.MeshBasicMaterial).map).toBe(keepTexture);
  });

  it('a label that owns its material keeps it: eviction never disposes it', () => {
    const own = makeLabel('mine', colour, 4, { own: true });
    const ownMaterial = own.material as THREE.MeshBasicMaterial;
    const dispose = vi.fn();
    ownMaterial.dispose = dispose; // (the prototype's dispose is already a spy shared by every material)
    for (let i = 0; i < 2000; i++) makeLabel(`o${i}`, colour, 4);
    expect(dispose).not.toHaveBeenCalled();
  });
});
