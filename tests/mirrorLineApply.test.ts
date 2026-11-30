// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { FeatureBar } from '../src/ui/featureBar';
import type { PickOptions } from '../src/ui/snapPicker';
import { TurnTools } from '../src/ui/turnTools';

// The point picker needs the 3D view; the test drives its callbacks directly.
const picker: { opts: PickOptions | null } = { opts: null };
vi.mock('../src/ui/snapPicker', () => ({
  SnapPicker: class {
    start(opts: PickOptions) {
      picker.opts = opts;
    }
    stop() {
      picker.opts = null;
    }
  },
}));

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  // happy-dom has no Option constructor (the tool bar's dropdowns use it).
  vi.stubGlobal('Option', function Option(text: string, value: string) {
    const o = document.createElement('option');
    o.textContent = text;
    o.value = value;
    return o;
  });
  picker.opts = null;
  document.body.innerHTML = `<button data-action="mirror"></button><button data-action="duplicate"></button>
    <div id="feature-bar" hidden>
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

const setup = () => {
  const gizmo = { enabled: true } as unknown as Gizmo;
  const viewport = {
    scene: new THREE.Scene(), invalidate() {}, camera: { position: new THREE.Vector3(0, -100, 100) },
  } as unknown as Viewport;
  const doc = new SceneDocument(new THREE.Group());
  const toast = vi.fn();
  const bar = new FeatureBar(viewport, gizmo, doc, toast);
  new TurnTools(doc, bar, toast);
  const cube = doc.add('Cube', createPrimitive(wasm, 'cube', 10));
  cube.mesh.position.set(0, 0, 5);
  doc.setSelection([cube]);
  return { doc, bar, toast, cube };
};
const settle = async () => {
  await vi.runOnlyPendingTimersAsync();
  await Promise.resolve();
};
const click = (sel: string) => document.querySelector<HTMLElement>(sel)!.click();
const setMode = async (mode: string) => {
  const select = document.querySelector<HTMLSelectElement>('#feature-bar [data-key="mode"] select')!;
  select.value = mode;
  select.dispatchEvent(new Event('change'));
  await settle();
};

describe.each([['mirror', 'Mirror'], ['duplicate', 'Duplicate']])('%s in Line mode', (action, title) => {
  it('Apply before both points are picked keeps the tool open and says to pick the points', async () => {
    const { bar, toast, doc } = setup();
    click(`[data-action="${action}"]`);
    await settle();
    expect(document.querySelector('#feature-bar .bar-title')!.textContent).toBe(title);
    await setMode('line');
    const before = doc.canUndo;
    click('[data-feature="apply"]');
    await settle();
    expect(toast).toHaveBeenCalledWith('Pick the points first');
    expect(bar.active).toBe(true);
    expect(doc.canUndo).toBe(before); // nothing applied
    // One point is still not enough, and Apply again says so again.
    picker.opts!.onPick(new THREE.Vector3(0, 0, 0));
    await settle();
    click('[data-feature="apply"]');
    await settle();
    expect(toast).toHaveBeenCalledTimes(2);
    expect(bar.active).toBe(true);
    bar.close();
  });

  it('still works: with both points picked, Apply applies and closes', async () => {
    const { bar, toast, doc } = setup();
    click(`[data-action="${action}"]`);
    await settle();
    await setMode('line');
    picker.opts!.onPick(new THREE.Vector3(20, 0, 0));
    picker.opts!.onPick(new THREE.Vector3(20, 10, 0));
    await settle();
    click('[data-feature="apply"]');
    await settle();
    expect(toast).not.toHaveBeenCalled();
    expect(bar.active).toBe(false);
    expect(doc.canUndo).toBe(true);
    if (action === 'duplicate') expect(doc.objects).toHaveLength(2);
    else expect(doc.objects[0].mesh.position.x).toBeCloseTo(40, 3);
  });

  it('still works: in axis mode Apply applies and closes as before', async () => {
    const { bar, toast, doc } = setup();
    click(`[data-action="${action}"]`);
    await settle();
    click('[data-feature="apply"]');
    await settle();
    expect(toast).not.toHaveBeenCalled();
    expect(bar.active).toBe(false);
    expect(doc.canUndo).toBe(true);
  });
});
