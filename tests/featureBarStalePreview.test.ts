// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { FeatureBar, type FeatureSpec, type Values } from '../src/ui/featureBar';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  document.body.innerHTML = `<div id="feature-bar" hidden>
    <span class="bar-title"></span>
    <div class="feature-fields"></div>
    <div class="feature-main"></div>
    <span class="feature-info"></span>
    <div class="bar-actions">
      <button data-feature="apply">Apply</button>
      <button data-feature="cancel">Cancel</button>
    </div>
  </div>`;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Result = { run: number; width: number };

/** A spec whose computes finish only when the test says so. */
const deferredSpec = () => {
  const pending: ((r: Result) => void)[] = [];
  const spec: FeatureSpec<Result> = {
    title: 'Test tool',
    hint: 'Do the thing',
    fields: [{ key: 'width', label: 'Width', type: 'number', value: 20, unit: 'mm' }],
    compute: vi.fn((values: Values) => new Promise<Result>((resolve) => {
      const run = pending.length + 1;
      pending.push(() => resolve({ run, width: Number(values.width) }));
    })),
    show: () => [],
    apply: vi.fn(),
  };
  /** Finish compute number `n` (1-based) */
  const finish = async (n: number) => {
    pending[n - 1]({ run: n, width: 0 });
    await Promise.resolve();
    await Promise.resolve();
  };
  return { spec, finish };
};

const setup = () => {
  const gizmo = { enabled: true } as unknown as Gizmo;
  const viewport = { scene: new THREE.Scene(), invalidate() {} } as unknown as Viewport;
  const doc = new SceneDocument(new THREE.Group());
  return new FeatureBar(viewport, gizmo, doc, vi.fn());
};

const input = () => document.querySelector<HTMLInputElement>('#feature-bar input[data-number]')!;
const apply = () => document.querySelector<HTMLElement>('[data-feature="apply"]')!.click();
const flush = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await Promise.resolve();
};

describe('Apply while a refresh is pending (item 3)', () => {
  it('an older compute finishing before the refresh timer fires does not apply the stale preview', async () => {
    const bar = setup();
    const { spec, finish } = deferredSpec();
    bar.open(spec);
    await flush(0); // the first compute starts
    expect(spec.compute).toHaveBeenCalledTimes(1);
    // Something outside the fields changed (an edge pick): the preview refreshes in 50 ms.
    bar.refresh(50);
    bar.applyWhenReady();
    await finish(1); // the old compute finishes before the timer fires
    expect(spec.apply).not.toHaveBeenCalled();
    expect(bar.active).toBe(true);
    await flush(50); // the refresh starts the new compute
    expect(spec.compute).toHaveBeenCalledTimes(2);
    expect(spec.apply).not.toHaveBeenCalled();
    await finish(2);
    expect(spec.apply).toHaveBeenCalledTimes(1);
    expect(vi.mocked(spec.apply).mock.calls[0][0]).toMatchObject({ run: 2 });
    expect(bar.active).toBe(false);
  });

  it('still works: Apply with nothing pending applies at once', async () => {
    const bar = setup();
    const { spec, finish } = deferredSpec();
    bar.open(spec);
    await flush(0);
    await finish(1);
    apply();
    expect(spec.apply).toHaveBeenCalledTimes(1);
    expect(vi.mocked(spec.apply).mock.calls[0][0]).toMatchObject({ run: 1 });
    expect(spec.compute).toHaveBeenCalledTimes(1);
  });

  it('still works: Apply while the compute for the current values is running waits for it', async () => {
    const bar = setup();
    const { spec, finish } = deferredSpec();
    bar.open(spec);
    await flush(0);
    apply();
    expect(spec.apply).not.toHaveBeenCalled();
    await finish(1);
    expect(spec.apply).toHaveBeenCalledTimes(1);
    expect(spec.compute).toHaveBeenCalledTimes(1);
  });

  it('still works: Enter after typing (no change event yet) waits for the new preview', async () => {
    const bar = setup();
    const { spec, finish } = deferredSpec();
    bar.open(spec);
    await flush(0);
    await finish(1);
    input().value = '33,5';
    bar.applyWhenReady();
    expect(spec.apply).not.toHaveBeenCalled();
    await flush(0);
    expect(spec.compute).toHaveBeenCalledTimes(2);
    expect(spec.apply).not.toHaveBeenCalled();
    await finish(2);
    expect(spec.apply).toHaveBeenCalledTimes(1);
    expect(vi.mocked(spec.apply).mock.calls[0][0]).toMatchObject({ run: 2, width: 33.5 });
  });
});
