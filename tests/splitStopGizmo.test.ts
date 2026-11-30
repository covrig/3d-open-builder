// @vitest-environment happy-dom
// SplitTool.stop() is also called when Split is not open (e.g. while a drawing is replaced): it must not touch the gizmo then.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { SplitTool } from '../src/ui/splitTool';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

beforeEach(() => {
  document.body.innerHTML = `
    <div id="split-bar" hidden>
      <div class="segmented"><button data-split-axis="0">X</button><button data-split-axis="1">Y</button><button data-split-axis="2">Z</button></div>
      <label><input type="range" id="split-range" /><input type="text" data-number id="split-value" /><span class="unit">mm</span></label>
      <label><input type="text" data-number id="split-tilt-a" value="0" /><input type="text" data-number id="split-tilt-b" value="0" /><span class="unit">°</span></label>
      <div class="segmented"><button data-split-keep="both">Both</button><button data-split-keep="positive">Top</button><button data-split-keep="negative">Bottom</button></div>
      <button data-split="apply">Apply</button><button data-split="cancel">Cancel</button>
    </div>`;
});

const viewport = () => ({
  scene: new THREE.Scene(),
  renderer: { localClippingEnabled: false },
  element: document.createElement('div'),
  camera: { position: new THREE.Vector3(0, 0, 10) },
  orbit: { target: new THREE.Vector3() },
  clipFilter: null,
  onFrame() {},
  beforeFrame() {},
  invalidate() {},
  project: () => new THREE.Vector2(),
}) as unknown as Viewport;

function setup(gizmoEnabled: boolean) {
  const doc = new SceneDocument(new THREE.Group());
  const cube = doc.add('Cube', createPrimitive(wasm, 'cube', 40));
  cube.mesh.position.set(0, 0, 20);
  doc.setSelection([cube]);
  const gizmo = { enabled: gizmoEnabled } as unknown as Gizmo & { enabled: boolean };
  const tool = new SplitTool(viewport(), doc, gizmo, (async () => {}) as never, () => {});
  return { tool, gizmo };
}

describe('SplitTool.stop and the gizmo', () => {
  it('stop() while Split is not open leaves the gizmo as it was', () => {
    const { tool, gizmo } = setup(false);
    tool.stop();
    expect(gizmo.enabled).toBe(false);
  });

  it('still works: stop() while not open leaves an enabled gizmo enabled', () => {
    const { tool, gizmo } = setup(true);
    tool.stop();
    expect(gizmo.enabled).toBe(true);
  });

  it('still works: start() switches the gizmo off and stop() switches it back on', () => {
    const { tool, gizmo } = setup(true);
    tool.start();
    expect(tool.active).toBe(true);
    expect(gizmo.enabled).toBe(false);
    tool.stop();
    expect(tool.active).toBe(false);
    expect(gizmo.enabled).toBe(true);
  });
});
