// IndexedDB helper: a failed, blocked or superseded connection must not stay stuck, and the clipboard must never hold start-up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Mode = 'ok' | 'error' | 'blocked';

/** A small stand-in for indexedDB whose next open() can be made to succeed, fail or be blocked. */
class FakeDb {
  closed = false;
  onversionchange: (() => void) | null = null;
  constructor(private readonly data: Record<string, Map<string, unknown>>) {}
  objectStoreNames = { contains: (n: string) => n in this.data };
  createObjectStore(n: string) {
    this.data[n] = new Map();
  }
  close() {
    this.closed = true;
  }
  transaction(store: string) {
    if (this.closed) throw new Error('InvalidStateError: the connection is closing');
    const tx: any = { oncomplete: null, onerror: null, onabort: null };
    const m = this.data[store];
    const done = (result: unknown) => {
      const req = { result };
      setTimeout(() => tx.oncomplete?.());
      return req;
    };
    tx.objectStore = () => ({
      get: (k: string) => done(m.get(k)),
      put: (v: unknown, k: string) => done(void m.set(k, v)),
      delete: (k: string) => done(void m.delete(k)),
      getAllKeys: () => done([...m.keys()]),
    });
    return tx;
  }
}

let mode: Mode;
let opens: any[];
let dbs: FakeDb[];
let data: Record<string, Map<string, unknown>>;

beforeEach(() => {
  vi.resetModules();
  mode = 'ok';
  opens = [];
  dbs = [];
  data = {};
  (globalThis as any).indexedDB = {
    open: () => {
      const req: any = {};
      opens.push(req);
      setTimeout(() => {
        if (mode === 'error') {
          req.error = new Error('open failed');
          req.onerror?.();
        } else if (mode === 'blocked') {
          req.onblocked?.();
        } else {
          const db = new FakeDb(data);
          dbs.push(db);
          req.result = db;
          req.onupgradeneeded?.();
          req.onsuccess?.();
        }
      });
      return req;
    },
  };
});
afterEach(() => {
  delete (globalThis as any).indexedDB;
});

/** Fails the test (instead of hanging it) when a promise has not settled quickly. */
const settles = <T>(p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('still waiting')), 300))]);

describe('idb connection', () => {
  it('still stores, reads, lists and deletes', async () => {
    const idb = await import('../src/app/idb');
    await idb.idbPut('autosave', 'scene:a', { n: 1 });
    expect(await idb.idbGet('autosave', 'scene:a')).toEqual({ n: 1 });
    expect(await idb.idbKeys('autosave')).toEqual(['scene:a']);
    await idb.idbDelete('autosave', 'scene:a');
    expect(await idb.idbGet('autosave', 'scene:a')).toBeUndefined();
    expect(opens).toHaveLength(1); // one connection is shared
  });

  it('an open that fails rejects, and the next call tries again', async () => {
    const idb = await import('../src/app/idb');
    mode = 'error';
    await expect(settles(idb.idbGet('autosave', 'k'))).rejects.toThrow('open failed');
    mode = 'ok';
    await expect(settles(idb.idbGet('autosave', 'k'))).resolves.toBeUndefined();
    expect(opens).toHaveLength(2);
  });

  it('an open that is blocked rejects instead of waiting forever, and the next call tries again', async () => {
    const idb = await import('../src/app/idb');
    mode = 'blocked';
    await expect(settles(idb.idbGet('autosave', 'k'))).rejects.toThrow(/blocked/);
    mode = 'ok';
    await expect(settles(idb.idbPut('autosave', 'k', 1))).resolves.toBeUndefined();
    expect(opens).toHaveLength(2);
  });

  it('a connection that turns up after the open was given up on is closed again', async () => {
    const idb = await import('../src/app/idb');
    mode = 'blocked';
    await expect(settles(idb.idbGet('autosave', 'k'))).rejects.toThrow(/blocked/);
    const late = new FakeDb(data);
    opens[0].result = late;
    opens[0].onsuccess?.();
    expect(late.closed).toBe(true);
  });

  it('closes its connection when another tab wants to upgrade, and opens a new one next time', async () => {
    const idb = await import('../src/app/idb');
    await idb.idbPut('autosave', 'k', 1);
    expect(dbs[0].closed).toBe(false);
    dbs[0].onversionchange?.();
    expect(dbs[0].closed).toBe(true);
    await expect(settles(idb.idbGet('autosave', 'k'))).resolves.toBe(1);
    expect(opens).toHaveLength(2);
  });

  it('the clipboard loads as empty (and does not hang start-up) when the database fails or is blocked', async () => {
    const { loadClipboard } = await import('../src/ui/clipboardStore');
    mode = 'blocked';
    expect(await settles(loadClipboard())).toEqual([]);
    mode = 'error';
    expect(await settles(loadClipboard())).toEqual([]);
    mode = 'ok';
    expect(await settles(loadClipboard())).toEqual([]);
  });
});
