// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { FeatureBar } from '../src/ui/featureBar';
import { showHint } from '../src/ui/hint';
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
// The hint element is looked up once per module, so record the texts instead.
vi.mock('../src/ui/hint', () => ({ showHint: vi.fn(), hideHint: vi.fn() }));

/** What the real picker does on Esc: stop, then tell the tool. */
const pressEsc = () => {
  const done = picker.opts!;
  picker.opts = null;
  done.onCancel?.();
};
const lastHint = () => {
  const calls = vi.mocked(showHint).mock.calls.filter((c) => c[0] === 'feature');
  return calls[calls.length - 1][1];
};

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('Option', function Option(text: string, value: string) {
    const o = document.createElement('option');
    o.textContent = text;
    o.value = value;
    return o;
  });
  vi.mocked(showHint).mockClear();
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
  return { doc, bar };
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

describe.each([['mirror', 'Mirror'], ['duplicate', 'Duplicate']])('%s in Line mode: Esc while picking points', (action) => {
  it('the hint stops asking for a point and says to click Pick again; picking again works', async () => {
    const { bar, doc } = setup();
    click(`[data-action="${action}"]`);
    await settle();
    await setMode('line');
    expect(lastHint()).toMatch(/Click point 1 of 2/);
    picker.opts!.onPick(new THREE.Vector3(20, 0, 0));
    await settle();
    expect(lastHint()).toMatch(/Click point 2 of 2/);

    pressEsc();
    expect(picker.opts).toBeNull();
    expect(lastHint()).not.toMatch(/Click point/);
    expect(lastHint()).toMatch(/Pick again/);
    expect(bar.active).toBe(true);

    click('[data-key="again"]'); // the Pick again button
    await settle();
    expect(lastHint()).toMatch(/Click point 1 of 2/);
    expect(picker.opts).not.toBeNull();
    picker.opts!.onPick(new THREE.Vector3(20, 0, 0));
    picker.opts!.onPick(new THREE.Vector3(20, 10, 0));
    await settle();
    click('[data-feature="apply"]');
    await settle();
    expect(bar.active).toBe(false);
    expect(doc.canUndo).toBe(true);
  });

  it('still works: without Esc the hint asks for the next point', async () => {
    setup();
    click(`[data-action="${action}"]`);
    await settle();
    await setMode('line');
    expect(lastHint()).toMatch(/Click point 1 of 2/);
    picker.opts!.onPick(new THREE.Vector3(20, 0, 0));
    await settle();
    expect(lastHint()).toMatch(/Click point 2 of 2/);
    expect(picker.opts).not.toBeNull();
  });
});
