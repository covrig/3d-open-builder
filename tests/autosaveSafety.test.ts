// @vitest-environment happy-dom
// Autosave safety: what counts as content, dirty flag around saves, slot meta records, sanitised stored scenes.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  reads: [] as string[],
  fail: { put: false, local: false },
  gate: undefined as Promise<void> | undefined,
}));
vi.mock('../src/app/idb', () => ({
  idbGet: async (_s: string, key: string) => {
    h.reads.push(key);
    return h.store.get(key);
  },
  idbPut: async (_s: string, key: string, value: unknown) => {
    if (h.gate) await h.gate;
    if (h.fail.put) throw new Error('quota');
    h.store.set(key, value);
  },
  idbDelete: async (_s: string, key: string) => void h.store.delete(key),
  idbKeys: async () => [...h.store.keys()],
}));

import {
  Autosave, clearAutosave, claimTab, hasSavedContent, loadAutosave, toSaved, validateSaved,
} from '../src/app/autosave';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';

const realSetItem = Storage.prototype.setItem;
vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
  if (h.fail.local) throw new Error('blocked');
  return realSetItem.call(this, k, v);
});

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const DAY = 24 * 3600 * 1000;
function sampleDoc(): SceneDocument {
  const doc = new SceneDocument(new THREE.Group());
  doc.add('Cube', createPrimitive(wasm, 'cube'));
  return doc;
}
const sampleSaved = (savedAt = Date.now()) => ({ ...toSaved(sampleDoc().exportState(), 'x', {}), savedAt });
const emptyDoc = () => new SceneDocument(new THREE.Group());
const PICTURE = { dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1, h: [1, 0, 0, 0, 1, 0, 0, 0, 1], opacity: 0.6 };

beforeEach(() => {
  h.store.clear();
  h.reads.length = 0;
  h.fail.put = false;
  h.fail.local = false;
  h.gate = undefined;
  localStorage.clear();
});

describe('what counts as a save with content', () => {
  it('objects, measurements or a non-empty extras entry count; nothing at all does not', () => {
    const empty = toSaved({ objects: [], measurements: [] }, 'x', { reference: null });
    expect(hasSavedContent(empty)).toBe(false);
    expect(hasSavedContent({ ...empty, extras: undefined })).toBe(false);
    expect(hasSavedContent({ ...empty, extras: { reference: PICTURE } })).toBe(true);
    expect(hasSavedContent(sampleSaved())).toBe(true);
    expect(hasSavedContent({ ...empty, measurements: [{ kind: 'distance', points: [] }] })).toBe(true);
  });

  it('saveNow keeps a drawing that only has a reference picture', async () => {
    const id = await claimTab();
    const autosave = new Autosave(emptyDoc(), () => 'x');
    autosave.extras.set('reference', () => PICTURE);
    expect(await autosave.saveNow()).toBe(true);
    expect(h.store.has(`scene:${id}`)).toBe(true);
    const back = await loadAutosave();
    expect(back?.extras?.reference).toEqual(PICTURE);
  });

  it('saveNow of a drawing with nothing at all still clears the save', async () => {
    const id = await claimTab();
    h.store.set(`scene:${id}`, sampleSaved());
    const autosave = new Autosave(emptyDoc(), () => 'x');
    autosave.extras.set('reference', () => null); // what the reference picture returns when there is none
    expect(await autosave.saveNow()).toBe(true);
    expect(h.store.has(`scene:${id}`)).toBe(false);
  });
});

describe('dirty flag around saveNow', () => {
  it('a successful saveNow leaves nothing unsaved', async () => {
    const autosave = new Autosave(sampleDoc(), () => 'x');
    autosave.markDirty();
    expect(await autosave.saveNow()).toBe(true);
    expect(autosave.hasUnsavedChanges).toBe(false);
  });

  it('a change made while a slow save is still writing stays unsaved', async () => {
    const doc = sampleDoc();
    const autosave = new Autosave(doc, () => 'x');
    autosave.markDirty();
    let release!: () => void;
    h.gate = new Promise<void>((r) => (release = r));
    const saving = autosave.saveNow();
    doc.emit('change');
    release();
    expect(await saving).toBe(true);
    expect(autosave.hasUnsavedChanges).toBe(true);
  });

  it('a failed saveNow leaves the changes unsaved', async () => {
    const autosave = new Autosave(sampleDoc(), () => 'x');
    autosave.markDirty();
    h.fail.put = true;
    h.fail.local = true;
    expect(await autosave.saveNow()).toBe(false);
    expect(autosave.hasUnsavedChanges).toBe(true);
  });
});

describe('slot meta records', () => {
  it('saving a slot also writes a small {savedAt} record that is not itself a slot', async () => {
    const id = await claimTab();
    const autosave = new Autosave(sampleDoc(), () => 'x');
    await autosave.saveNow();
    const meta = h.store.get(`meta:scene:${id}`) as { savedAt: number };
    expect(typeof meta.savedAt).toBe('number');
    expect(meta.savedAt).toBe((h.store.get(`scene:${id}`) as { savedAt: number }).savedAt);
    h.store.clear();
    h.store.set('meta:scene:lonely', { savedAt: Date.now() });
    expect(await loadAutosave()).toBeUndefined(); // a meta record alone is not a slot
  });

  it('picking a slot reads only the chosen scene in full when the others have meta records', async () => {
    await claimTab();
    for (const [name, age] of [['a', 5], ['b', 3], ['c', 1]] as const) {
      h.store.set(`scene:${name}`, { ...sampleSaved(Date.now() - age * DAY), name });
      h.store.set(`meta:scene:${name}`, { savedAt: Date.now() - age * DAY });
    }
    h.reads.length = 0;
    const got = await loadAutosave();
    expect(got?.name).toBe('c');
    expect(h.reads.filter((k) => k.startsWith('scene:'))).toEqual(['scene:c']);
  });

  it('a slot without a meta record is read in full, as before', async () => {
    await claimTab();
    h.store.set('scene:a', { ...sampleSaved(Date.now() - 5 * DAY), name: 'a' });
    h.store.set('scene:b', { ...sampleSaved(Date.now() - 1 * DAY), name: 'b' });
    h.store.set('meta:scene:a', { savedAt: Date.now() - 5 * DAY });
    h.reads.length = 0;
    expect((await loadAutosave())?.name).toBe('b');
    expect(h.reads).toContain('scene:b');
  });

  it('moving another tab\'s slot moves its meta too', async () => {
    const id = await claimTab();
    // Without Web Locks (happy-dom) the other tab's save must be older than 5 minutes, or it counts as open.
    h.store.set('scene:other', sampleSaved(Date.now() - 10 * 60_000));
    h.store.set('meta:scene:other', { savedAt: Date.now() - 10 * 60_000 });
    expect(await loadAutosave()).toBeDefined();
    expect(h.store.has('scene:other')).toBe(false);
    expect(h.store.has('meta:scene:other')).toBe(false);
    expect(h.store.has(`scene:${id}`)).toBe(true);
    expect(typeof (h.store.get(`meta:scene:${id}`) as { savedAt: number }).savedAt).toBe('number');
  });

  it('pruned slots lose their meta; clearAutosave removes this tab\'s meta', async () => {
    const id = await claimTab();
    h.store.set('scene:ancient', sampleSaved(Date.now() - 40 * DAY));
    h.store.set('meta:scene:ancient', { savedAt: Date.now() - 40 * DAY });
    h.store.set(`scene:${id}`, sampleSaved());
    h.store.set(`meta:scene:${id}`, { savedAt: Date.now() });
    expect(await loadAutosave()).toBeDefined();
    expect(h.store.has('scene:ancient')).toBe(false);
    expect(h.store.has('meta:scene:ancient')).toBe(false);
    await clearAutosave();
    expect(h.store.has(`scene:${id}`)).toBe(false);
    expect(h.store.has(`meta:scene:${id}`)).toBe(false);
  });

  it('a failed move of another tab\'s save still returns the scene', async () => {
    await claimTab();
    h.store.set('scene:other', { ...sampleSaved(Date.now() - 10 * 60_000), name: 'theirs' }); // older than 5 minutes (see above)
    h.fail.put = true;
    const got = await loadAutosave();
    expect(got?.name).toBe('theirs');
  });
});

describe('validateSaved sanitises cosmetic fields', () => {
  const good = () => structuredClone(sampleSaved()) as any;
  const DAMAGED = 'The saved drawing is damaged and cannot be opened.';

  it('a normal save loads identically', () => {
    const s = good();
    s.objects[0].groupId = 4;
    s.objects[0].hidden = true;
    const v = validateSaved(s);
    expect(v.objects).toEqual(s.objects);
    const plain = validateSaved(good());
    expect(plain.objects).toEqual(good().objects);
    expect(plain.objects[0].hidden).toBeUndefined();
  });

  it('keeps a groupId only when it is a safe integer', () => {
    for (const bad of [1.5, NaN, Infinity, '3', null, 2 ** 60, {}]) {
      const s = good();
      s.objects[0].groupId = bad;
      expect(validateSaved(s).objects[0].groupId, String(bad)).toBeUndefined();
    }
  });

  it('keeps hidden only when it is exactly true', () => {
    for (const [given, want] of [[true, true], [false, false], ['yes', false], [1, false], [{}, false]] as const) {
      const s = good();
      s.objects[0].hidden = given;
      expect(validateSaved(s).objects[0].hidden, String(given)).toBe(want);
    }
  });

  it('keeps #rrggbb colours and replaces anything else with a valid one', () => {
    const s = good();
    s.objects[0].color = '#AbCdEf';
    s.objects[0].defaultColor = '#123456';
    let o = validateSaved(s).objects[0];
    expect([o.color, o.defaultColor]).toEqual(['#AbCdEf', '#123456']);
    for (const bad of ['red', '#12345', '#1234567', '"><x', '', '#gggggg']) {
      const t = good();
      t.objects[0].color = bad;
      t.objects[0].defaultColor = bad;
      o = validateSaved(t).objects[0];
      expect(o.color, bad).toMatch(/^#[0-9a-f]{6}$/i);
      expect(o.defaultColor, bad).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('does not change the record it was given', () => {
    const s = good();
    s.objects[0].groupId = 1.5;
    s.objects[0].color = 'red';
    validateSaved(s);
    expect(s.objects[0].groupId).toBe(1.5);
    expect(s.objects[0].color).toBe('red');
  });

  it('still rejects object ids that are not unique safe integers, and a colour that is not text', () => {
    const dup = good();
    dup.objects.push({ ...dup.objects[0] });
    expect(() => validateSaved(dup)).toThrow(DAMAGED);
    for (const bad of [1.5, NaN, 2 ** 60, '1']) {
      const s = good();
      s.objects[0].id = bad;
      expect(() => validateSaved(s), String(bad)).toThrow(DAMAGED);
    }
    const s = good();
    s.objects[0].color = undefined;
    expect(() => validateSaved(s)).toThrow(DAMAGED);
  });
});
