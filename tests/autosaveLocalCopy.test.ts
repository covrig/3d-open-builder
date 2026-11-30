// @vitest-environment happy-dom
// Autosave: the localStorage copy (the fallback for a broken IndexedDB) must not outlive a good IndexedDB save.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  fail: { put: false, keys: false },
}));
vi.mock('../src/app/idb', () => ({
  idbGet: async (_s: string, key: string) => h.store.get(key),
  idbPut: async (_s: string, key: string, value: unknown) => {
    if (h.fail.put) throw new Error('quota');
    h.store.set(key, value);
  },
  idbDelete: async (_s: string, key: string) => void h.store.delete(key),
  idbKeys: async () => {
    if (h.fail.keys) throw new Error('idb unavailable');
    return [...h.store.keys()];
  },
}));

import { Autosave, clearAutosave, loadAutosave, toJson, toSaved } from '../src/app/autosave';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';

const LOCAL_KEY = '3d-open-builder.autosave';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

function sampleDoc(): SceneDocument {
  const doc = new SceneDocument(new THREE.Group());
  doc.add('Cube', createPrimitive(wasm, 'cube'));
  return doc;
}

beforeEach(() => {
  h.store.clear();
  h.fail.put = false;
  h.fail.keys = false;
  localStorage.clear();
});

describe('leftover localStorage copy', () => {
  it('a good IndexedDB save removes the old localStorage copy, so a new tab cannot be offered it', async () => {
    localStorage.setItem(LOCAL_KEY, toJson({ ...toSaved(sampleDoc().exportState(), 'stale', {}), savedAt: 1 }));
    const autosave = new Autosave(sampleDoc(), () => 'fresh');
    expect(await autosave.saveNow()).toBe(true);
    expect(localStorage.getItem(LOCAL_KEY)).toBeNull();
  });

  it('clearAutosave removes the localStorage copy too', async () => {
    localStorage.setItem(LOCAL_KEY, 'x');
    await clearAutosave();
    expect(localStorage.getItem(LOCAL_KEY)).toBeNull();
  });

  it('still works: with IndexedDB unusable, the save lands in localStorage and loads back from there', async () => {
    h.fail.put = true;
    h.fail.keys = true;
    const autosave = new Autosave(sampleDoc(), () => 'fallback');
    expect(await autosave.saveNow()).toBe(true);
    expect(localStorage.getItem(LOCAL_KEY)).not.toBeNull();
    expect((await loadAutosave())?.name).toBe('fallback');
  });
});
