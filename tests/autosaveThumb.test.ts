// @vitest-environment happy-dom
// The small picture kept with an autosave: sanitised on load, written on save.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('../src/app/idb', () => ({
  idbGet: async (_s: string, key: string) => h.store.get(key),
  idbPut: async (_s: string, key: string, value: unknown) => void h.store.set(key, value),
  idbDelete: async (_s: string, key: string) => void h.store.delete(key),
  idbKeys: async () => [...h.store.keys()],
}));

import { Autosave, claimTab, toSaved, validateSaved } from '../src/app/autosave';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});
beforeEach(() => {
  h.store.clear();
  localStorage.clear();
});

const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';

function rawSave(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    savedAt: 5,
    name: 'x',
    objects: [{
      id: 1, name: 'Cube', color: '#4c9be8',
      data: { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) },
      position: [0, 0, 0], scale: [1, 1, 1], quaternion: [0, 0, 0, 1],
    }],
    measurements: [],
    ...extra,
  };
}

describe('validateSaved and the picture', () => {
  it('keeps a good JPEG data URL', () => {
    expect(validateSaved(rawSave({ thumb: JPEG })).thumb).toBe(JPEG);
  });

  it('old saves without a picture still validate', () => {
    const saved = validateSaved(rawSave());
    expect(saved.thumb).toBeUndefined();
    expect('thumb' in saved).toBe(false);
    expect(saved.objects).toHaveLength(1);
  });

  it.each([
    ['a PNG data URL', 'data:image/png;base64,AAAA'],
    ['a web address', 'https://example.com/a.jpg'],
    ['a number', 42],
    ['an object', { src: JPEG }],
    ['an empty string', ''],
    ['an oversized picture', 'data:image/jpeg;base64,' + 'A'.repeat(200_000)],
  ])('drops %s but keeps the scene', (_label, bad) => {
    const saved = validateSaved(rawSave({ thumb: bad }));
    expect('thumb' in saved).toBe(false);
    expect(saved.objects).toHaveLength(1);
    expect(saved.name).toBe('x');
  });

  it('a picture just under the size limit is kept', () => {
    const edge = 'data:image/jpeg;base64,' + 'A'.repeat(199_999 - 'data:image/jpeg;base64,'.length);
    expect(edge.length).toBe(199_999);
    expect(validateSaved(rawSave({ thumb: edge })).thumb).toBe(edge);
  });

  it('does not change the stored record it was given', () => {
    const raw = rawSave({ thumb: 'data:image/png;base64,AAAA' });
    validateSaved(raw);
    expect(raw.thumb).toBe('data:image/png;base64,AAAA');
  });
});

function docWithCube(): SceneDocument {
  const doc = new SceneDocument(new THREE.Group());
  doc.add('Cube', createPrimitive(wasm, 'cube'));
  return doc;
}
const storedSave = async () => h.store.get('scene:' + (await claimTab())) as Record<string, unknown>;

describe('Autosave writes the picture', () => {
  it('toSaved puts a given picture in the record, and leaves it out without one', () => {
    const state = docWithCube().exportState();
    expect(toSaved(state, 'x', {}, JPEG).thumb).toBe(JPEG);
    expect('thumb' in toSaved(state, 'x', {})).toBe(false);
  });

  it('a save carries the picture the provider returns', async () => {
    const autosave = new Autosave(docWithCube(), () => 'x');
    autosave.thumb = () => JPEG;
    expect(await autosave.saveNow()).toBe(true);
    expect((await storedSave()).thumb).toBe(JPEG);
  });

  it('a save has no picture when the provider returns undefined, or when there is no provider', async () => {
    const autosave = new Autosave(docWithCube(), () => 'x');
    expect(await autosave.saveNow()).toBe(true);
    expect('thumb' in (await storedSave())).toBe(false);
    autosave.thumb = () => undefined;
    expect(await autosave.saveNow()).toBe(true);
    expect('thumb' in (await storedSave())).toBe(false);
  });

  it('a provider that throws does not stop the save', async () => {
    const autosave = new Autosave(docWithCube(), () => 'x');
    autosave.thumb = () => {
      throw new Error('no canvas');
    };
    expect(await autosave.saveNow()).toBe(true);
    const stored = await storedSave();
    expect('thumb' in stored).toBe(false);
    expect((stored.objects as unknown[]).length).toBe(1);
  });
});
