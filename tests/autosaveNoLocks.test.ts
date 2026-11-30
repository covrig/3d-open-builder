// @vitest-environment happy-dom
// Autosave in a browser without the Web Locks API: a duplicated tab takes a new id, and a recently saved slot counts as open.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('../src/app/idb', () => ({
  idbGet: async (_s: string, key: string) => h.store.get(key),
  idbPut: async (_s: string, key: string, value: unknown) => void h.store.set(key, value),
  idbDelete: async (_s: string, key: string) => void h.store.delete(key),
  idbKeys: async () => [...h.store.keys()],
}));

import { toSaved } from '../src/app/autosave';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';

const TAB_KEY = '3d-open-builder.tab';
const MIN = 60_000;

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

// A fake BroadcastChannel: every channel hears what any other one posts (the name is ignored).
const channels = new Set<FakeChannel>();
class FakeChannel {
  static created = 0;
  private listeners = new Set<(e: { data: unknown }) => void>();
  constructor(_name: string) {
    FakeChannel.created++;
    channels.add(this);
  }
  addEventListener(_t: string, fn: (e: { data: unknown }) => void) { this.listeners.add(fn); }
  removeEventListener(_t: string, fn: (e: { data: unknown }) => void) { this.listeners.delete(fn); }
  postMessage(data: unknown) {
    for (const c of channels) if (c !== this) setTimeout(() => c.listeners.forEach((fn) => fn({ data })), 0);
  }
  close() { channels.delete(this); }
}

/** Another open tab that owns `id` and answers a ping for it. */
function otherTabOwns(id: string): FakeChannel {
  const ch = new FakeChannel('x');
  ch.addEventListener('message', (e) => {
    if ((e.data as { ping?: string }).ping === id) ch.postMessage({ pong: id });
  });
  return ch;
}

// happy-dom has no Web Locks (navigator.locks is null), so both modes are set up here.
const withoutLocks = () => Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
/** A tiny Web Locks: a name can be held once; query() lists the held names. */
function withLocks(alreadyHeld: string[] = []) {
  const held = new Set(alreadyHeld);
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, _o: unknown, cb: (lock: unknown) => unknown) => {
        if (held.has(name)) return Promise.resolve(cb(null));
        held.add(name);
        return Promise.resolve(cb({ name }));
      },
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
    },
  });
}
async function freshAutosaveModule() {
  vi.resetModules();
  return import('../src/app/autosave');
}

beforeEach(() => {
  h.store.clear();
  channels.clear();
  FakeChannel.created = 0;
  sessionStorage.clear();
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});
afterEach(() => {
  delete (navigator as unknown as Record<string, unknown>).locks;
  vi.unstubAllGlobals();
});

describe('claimTab without Web Locks', () => {
  it('a duplicated tab (same stored id, another tab answers the ping) takes a new id', async () => {
    withoutLocks();
    sessionStorage.setItem(TAB_KEY, 'dup');
    otherTabOwns('dup');
    const { claimTab } = await freshAutosaveModule();
    const id = await claimTab();
    expect(id).not.toBe('dup');
    expect(sessionStorage.getItem(TAB_KEY)).toBe(id);
  });

  it('a reloaded tab (nobody answers) keeps its id', async () => {
    withoutLocks();
    sessionStorage.setItem(TAB_KEY, 'mine');
    otherTabOwns('someone-else');
    const { claimTab } = await freshAutosaveModule();
    expect(await claimTab()).toBe('mine');
  });

  it('two real tabs: the first keeps the id and answers, the duplicate gets a new one', async () => {
    withoutLocks();
    sessionStorage.setItem(TAB_KEY, 'dup');
    const first = await (await freshAutosaveModule()).claimTab();
    expect(first).toBe('dup');
    const second = await (await freshAutosaveModule()).claimTab();
    expect(second).not.toBe('dup');
  });

  it('without BroadcastChannel it just keeps the stored id', async () => {
    withoutLocks();
    vi.stubGlobal('BroadcastChannel', undefined);
    sessionStorage.setItem(TAB_KEY, 'dup');
    const { claimTab } = await freshAutosaveModule();
    expect(await claimTab()).toBe('dup');
  });

  it('still works: with Web Locks present no channel is used and the stored id is kept', async () => {
    withLocks();
    sessionStorage.setItem(TAB_KEY, 'dup');
    otherTabOwns('dup');
    const before = FakeChannel.created;
    const { claimTab } = await freshAutosaveModule();
    expect(await claimTab()).toBe('dup');
    expect(FakeChannel.created).toBe(before);
  });

  it('still works: with Web Locks a held id still gives a new id', async () => {
    withLocks(['3d-open-builder.tab.dup']);
    sessionStorage.setItem(TAB_KEY, 'dup');
    const { claimTab } = await freshAutosaveModule();
    expect(await claimTab()).not.toBe('dup');
  });
});

describe('slots of other tabs without Web Locks', () => {
  const saved = (name: string, savedAt: number) => ({
    ...toSaved((() => {
      const doc = new SceneDocument(new THREE.Group());
      doc.add('Cube', createPrimitive(wasm, 'cube'));
      return doc.exportState();
    })(), name, {}),
    savedAt,
  });

  it('a slot of another tab saved within 5 minutes is not offered, moved or deleted', async () => {
    withoutLocks();
    vi.stubGlobal('BroadcastChannel', undefined);
    h.store.set('scene:other', saved('theirs', Date.now() - 1 * MIN));
    const { loadAutosave } = await freshAutosaveModule();
    expect(await loadAutosave()).toBeUndefined();
    expect(h.store.has('scene:other')).toBe(true);
  });

  it('the meta record decides the time when there is one', async () => {
    withoutLocks();
    vi.stubGlobal('BroadcastChannel', undefined);
    h.store.set('scene:other', saved('theirs', Date.now() - 20 * MIN));
    h.store.set('meta:scene:other', { savedAt: Date.now() - 1 * MIN });
    const { loadAutosave } = await freshAutosaveModule();
    expect(await loadAutosave()).toBeUndefined();
    expect(h.store.has('scene:other')).toBe(true);
  });

  it('a slot older than 5 minutes is adopted as before (moved to this tab)', async () => {
    withoutLocks();
    vi.stubGlobal('BroadcastChannel', undefined);
    h.store.set('scene:other', saved('theirs', Date.now() - 10 * MIN));
    const { loadAutosave, claimTab } = await freshAutosaveModule();
    expect((await loadAutosave())?.name).toBe('theirs');
    expect(h.store.has('scene:other')).toBe(false);
    expect(h.store.has(`scene:${await claimTab()}`)).toBe(true);
  });

  it('recent slots are never pruned, even beyond the 5 newest', async () => {
    withoutLocks();
    vi.stubGlobal('BroadcastChannel', undefined);
    for (let i = 0; i < 7; i++) h.store.set(`scene:t${i}`, saved(`t${i}`, Date.now() - (i + 1) * 10_000));
    const { loadAutosave } = await freshAutosaveModule();
    expect(await loadAutosave()).toBeUndefined();
    expect([...h.store.keys()].filter((k) => k.startsWith('scene:'))).toHaveLength(7);
  });

  it('this tab\'s own recent slot is still its own', async () => {
    withoutLocks();
    vi.stubGlobal('BroadcastChannel', undefined);
    const { loadAutosave, claimTab } = await freshAutosaveModule();
    h.store.set(`scene:${await claimTab()}`, saved('mine', Date.now() - 1 * MIN));
    expect((await loadAutosave())?.name).toBe('mine');
  });

  it('still works: with Web Locks a recent slot of a closed tab is adopted, and one of an open tab is not', async () => {
    withLocks(['3d-open-builder.tab.open']);
    h.store.set('scene:open', saved('open', Date.now() - 1 * MIN));
    h.store.set('scene:other', saved('theirs', Date.now() - 2 * MIN));
    const { loadAutosave } = await freshAutosaveModule();
    expect((await loadAutosave())?.name).toBe('theirs');
    expect(h.store.has('scene:open')).toBe(true);
  });
});
