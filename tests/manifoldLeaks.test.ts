import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pointInside } from '../src/geometry/features';
import { makeThreaded } from '../src/geometry/threads';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

/**
 * Counts the Manifold objects made through the JS API (statics and methods) and
 * the ones deleted, so a test can say how many are still alive.
 */
function tally(w: ManifoldToplevel) {
  // The instances' own class sits between Manifold and the embind base, so take its prototype from an instance.
  const probe = w.Manifold.cube([1, 1, 1]);
  const proto = Object.getPrototypeOf(probe) as Record<string, unknown>;
  probe.delete();
  const M = Object.assign(Object.create(null), { prototype: proto }) as Record<string, unknown> & { prototype: Record<string, unknown> };
  const S = w.Manifold as unknown as Record<string, unknown>;
  const created = new Set<object>();
  const deleted = new Set<object>();
  const restore: (() => void)[] = [];
  const wrap = (target: Record<string, unknown>, name: string) => {
    const orig = target[name] as (...a: unknown[]) => unknown;
    const own = Object.prototype.hasOwnProperty.call(target, name);
    target[name] = function (this: unknown, ...args: unknown[]) {
      const r = orig.apply(this, args);
      if (r instanceof (w.Manifold as never as new () => object)) created.add(r as object);
      return r;
    };
    restore.push(() => { if (own) target[name] = orig; else delete target[name]; });
  };
  for (const name of ['cube', 'cylinder', 'sphere', 'extrude', 'revolve', 'union', 'difference', 'intersection', 'compose', 'hull']) {
    if (typeof S[name] === 'function') wrap(S, name);
  }
  for (const name of ['translate', 'rotate', 'scale', 'add', 'subtract', 'intersect', 'transform', 'mirror', 'hull']) {
    if (typeof M.prototype[name] === 'function') wrap(M.prototype, name);
  }
  const origDelete = M.prototype.delete as () => void;
  M.prototype.delete = function (this: object) {
    deleted.add(this);
    return origDelete.call(this);
  };
  restore.push(() => { M.prototype.delete = origDelete; });
  return {
    live: () => [...created].filter((m) => !deleted.has(m)).length,
    made: () => created.size,
    stop: () => restore.forEach((r) => r()),
  };
}

let stop: (() => void) | undefined;
afterEach(() => { stop?.(); stop = undefined; });

describe('Manifold clean-up', () => {
  it('pointInside frees its small cube when the two rays disagree', () => {
    const t = tally(wasm);
    stop = t.stop;
    const real = wasm.Manifold.cube([10, 10, 10], true);
    // A solid whose two rays disagree (one hits once, the other not at all), so the small cube decides.
    let call = 0;
    const solid = {
      rayCast: () => (call++ % 2 === 0 ? [1] : []),
      intersect: (c: Manifold) => real.intersect(c),
    } as unknown as Manifold;
    for (let i = 0; i < 100; i++) expect(pointInside(wasm, solid, [0, 0, 0], 100)).toBe(true);
    real.delete();
    expect(t.made()).toBeGreaterThanOrEqual(300);
    expect(t.live()).toBe(0);
  });

  it('pointInside still answers from the rays when they agree', () => {
    const solid = wasm.Manifold.cube([10, 10, 10], true);
    expect(pointInside(wasm, solid, [0, 0, 0], 100)).toBe(true);
    expect(pointInside(wasm, solid, [50, 0, 0], 100)).toBe(false);
    solid.delete();
  });

  it('a Phillips bolt leaves no Manifold behind', () => {
    const t = tally(wasm);
    stop = t.stop;
    const r = makeThreaded(wasm, { kind: 'bolt', size: 'M6', length: 10, clearance: 0, drive: 'phillips' });
    expect(r.mesh.indices.length).toBeGreaterThan(0);
    expect(t.made()).toBeGreaterThan(10);
    expect(t.live()).toBe(0);
  });

  it('slot and hex-socket bolts leave no Manifold behind either', () => {
    const t = tally(wasm);
    stop = t.stop;
    for (const drive of ['slot', 'hex-socket'] as const) makeThreaded(wasm, { kind: 'bolt', size: 'M6', length: 10, clearance: 0, drive });
    expect(t.live()).toBe(0);
  });
});
