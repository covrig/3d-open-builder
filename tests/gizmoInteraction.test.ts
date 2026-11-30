// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MeshData } from '../src/geometry/meshData';
import { SceneDocument, type SceneObject } from '../src/scene/document';
import { Gizmo, type GizmoMode } from '../src/scene/gizmo';
import { settings } from '../src/settings';
import type { Viewport } from '../src/scene/viewport';

/** A box w x d x h centred on the origin (12 triangles). */
function box(w: number, d: number, h: number): MeshData {
  const x = w / 2, y = d / 2, z = h / 2;
  const positions = new Float32Array([-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { positions, indices };
}

const W = 800, H = 600;

/** Just enough of the Viewport for the gizmo: a camera, a projection and the frame callbacks. */
function fakeViewport() {
  const element = document.createElement('div');
  document.body.append(element);
  const camera = new THREE.PerspectiveCamera(45, W / H, 1, 5000);
  const before: (() => void)[] = [];
  const frames: (() => void)[] = [];
  const vp = {
    element,
    scene: new THREE.Scene(),
    camera,
    width: W,
    height: H,
    beforeFrame: (cb: () => void) => before.push(cb),
    onFrame: (cb: () => void) => frames.push(cb),
    invalidate() {},
    project(p: THREE.Vector3) {
      const v = p.clone().project(camera);
      return new THREE.Vector2(((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H);
    },
    /** Like the real one: null for a point behind the camera. */
    projectChecked(p: THREE.Vector3) {
      const inCamera = p.clone().applyMatrix4(camera.matrixWorldInverse);
      return inCamera.z < 0 ? vp.project(p) : null;
    },
    /** Look at the origin from a position (z up). */
    look(x: number, y: number, z: number) {
      camera.position.set(x, y, z);
      camera.up.set(0, 0, 1);
      if (x === 0 && y === 0) camera.up.set(0, 1, 0);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
    },
    frame() {
      before.forEach((f) => f());
      frames.forEach((f) => f());
    },
  };
  return vp;
}

function setup(mode: GizmoMode = 'translate') {
  document.body.innerHTML = '';
  const vp = fakeViewport();
  const doc = new SceneDocument(new THREE.Group());
  const gizmo = new Gizmo(vp as unknown as Viewport, doc);
  gizmo.setMode(mode);
  const svg = vp.element.querySelector('svg.gizmo') as SVGSVGElement;
  const handles = () => [...svg.querySelectorAll<SVGElement>('.handle')];
  const cube = (size = 20, at: [number, number, number] = [0, 0, size / 2]): SceneObject => {
    const o = doc.add('Cube', box(size, size, size));
    o.mesh.position.set(...at);
    o.mesh.updateMatrixWorld(true);
    return o;
  };
  return { vp, doc, gizmo, svg, handles, cube };
}

function pointer(type: string, id: number, x: number, y: number): PointerEvent {
  return new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true });
}

const savedSettings = { snapping: settings.snapping, collision: settings.collision };
beforeEach(() => {
  settings.snapping = false;
  settings.collision = false;
  if (!(SVGElement.prototype as { setPointerCapture?: unknown }).setPointerCapture) {
    (SVGElement.prototype as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
  }
});
afterEach(() => {
  settings.snapping = savedSettings.snapping;
  settings.collision = savedSettings.collision;
});

describe('Move arrows that point at the camera (item 10)', () => {
  it('Top view: the Z arrow is hidden, X and Y stay', () => {
    const { vp, doc, handles, cube } = setup();
    const o = cube(20, [5, 5, 10]);
    doc.setSelection([o]);
    vp.look(0, 0, 300);
    vp.frame();
    const [x, y, z] = handles();
    expect(x.style.display).toBe('');
    expect(y.style.display).toBe('');
    expect(z.style.display).toBe('none');
  });

  it('the hidden arrow is shown again when the view turns', () => {
    const { vp, doc, handles, cube } = setup();
    doc.setSelection([cube(20, [5, 5, 10])]);
    vp.look(0, 0, 300);
    vp.frame();
    expect(handles()[2].style.display).toBe('none');
    vp.look(200, -200, 150);
    vp.frame();
    expect(handles().map((h) => h.style.display)).toEqual(['', '', '']);
  });

  it('still works: an oblique view shows all three arrows and a 10 px drag along X moves under 50 mm', () => {
    const { vp, doc, handles, cube, svg } = setup();
    const o = cube(20, [0, 0, 10]);
    doc.setSelection([o]);
    vp.look(200, -200, 150);
    vp.frame();
    expect(handles().map((h) => h.style.display)).toEqual(['', '', '']);
    const x = handles()[0];
    x.dispatchEvent(pointer('pointerdown', 1, 100, 100));
    x.dispatchEvent(pointer('pointermove', 1, 110, 100));
    x.dispatchEvent(pointer('pointerup', 1, 110, 100));
    expect(Math.abs(o.mesh.position.x)).toBeGreaterThan(0);
    expect(Math.abs(o.mesh.position.x)).toBeLessThan(50);
    expect(svg.classList.contains('dragging')).toBe(false);
  });
});

/** A box turned 30 degrees about Z, so a per-axis stretch is previewed with a matrix. */
function turnedCube(ctx: ReturnType<typeof setup>): SceneObject {
  const o = ctx.cube(20, [0, 0, 10]);
  o.mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(30));
  o.mesh.updateMatrixWorld(true);
  return o;
}

describe('a second pointer during a drag (item 11)', () => {
  it('is ignored: the first drag ends cleanly and nothing is left in preview mode', () => {
    const ctx = setup('scale');
    ctx.gizmo.keepProportions = false;
    const o = turnedCube(ctx);
    ctx.doc.setSelection([o]);
    ctx.vp.look(200, -200, 150);
    ctx.vp.frame();
    const errors: unknown[] = [];
    window.addEventListener('error', (e) => errors.push(e));
    const sizeArrows = ctx.handles().filter((h) => h.tagName === 'path');
    const [a, b] = sizeArrows;
    a.dispatchEvent(pointer('pointerdown', 1, 100, 100));
    a.dispatchEvent(pointer('pointermove', 1, 140, 100));
    expect(o.mesh.matrixAutoUpdate).toBe(false); // previewed
    b.dispatchEvent(pointer('pointerdown', 2, 300, 300));
    b.dispatchEvent(pointer('pointermove', 2, 340, 300));
    // A foreign pointer's events on the running drag's handle change nothing.
    a.dispatchEvent(pointer('pointermove', 2, 400, 100));
    a.dispatchEvent(pointer('pointerup', 2, 400, 100));
    expect(ctx.gizmo.dragging).toBe(true);
    a.dispatchEvent(pointer('pointerup', 1, 140, 100));
    expect(ctx.gizmo.dragging).toBe(false);
    expect(o.mesh.matrixAutoUpdate).toBe(true);
    expect(errors).toEqual([]);
  });

  it('still works: one normal pointer drag moves the object and ends', () => {
    const ctx = setup();
    const o = ctx.cube(20, [0, 0, 10]);
    ctx.doc.setSelection([o]);
    ctx.vp.look(200, -200, 150);
    ctx.vp.frame();
    const x = ctx.handles()[0];
    x.dispatchEvent(pointer('pointerdown', 7, 100, 100));
    x.dispatchEvent(pointer('pointermove', 7, 130, 100));
    expect(ctx.gizmo.dragging).toBe(true);
    expect(o.mesh.position.x).not.toBe(0);
    x.dispatchEvent(pointer('pointerup', 7, 130, 100));
    expect(ctx.gizmo.dragging).toBe(false);
  });
});

describe('cancelling a drag (item 12)', () => {
  /** Run `begin`, move, check something changed, then `stop`; everything must be as at the start. */
  function cancelCase(mode: GizmoMode, pick: (ctx: ReturnType<typeof setup>, o: SceneObject) => SVGElement, to: [number, number], stop: 'cancel' | 'esc', turned = false, keep = true) {
    const ctx = setup(mode);
    ctx.gizmo.keepProportions = keep;
    const o = turned ? turnedCube(ctx) : ctx.cube(20, [0, 0, 10]);
    const other = ctx.cube(20, [100, 0, 10]);
    ctx.doc.setSelection([o]);
    ctx.vp.look(200, -200, 150);
    ctx.vp.frame();
    const pos = o.mesh.position.clone(), quat = o.mesh.quaternion.clone(), scale = o.mesh.scale.clone();
    const canUndo = ctx.doc.canUndo;
    const el = pick(ctx, o);
    el.dispatchEvent(pointer('pointerdown', 1, 400, 300));
    el.dispatchEvent(pointer('pointermove', 1, to[0], to[1]));
    const moved = !o.mesh.position.equals(pos) || !o.mesh.quaternion.equals(quat) || !o.mesh.scale.equals(scale) || !o.mesh.matrixAutoUpdate;
    expect(moved).toBe(true);
    expect(ctx.doc.canUndo).toBe(true);
    let esc: KeyboardEvent | undefined;
    if (stop === 'cancel') el.dispatchEvent(pointer('pointercancel', 1, to[0], to[1]));
    else {
      esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      document.dispatchEvent(esc);
    }
    expect(ctx.gizmo.dragging).toBe(false);
    expect(o.mesh.position.toArray()).toEqual(pos.toArray());
    expect(o.mesh.quaternion.toArray()).toEqual(quat.toArray());
    expect(o.mesh.scale.toArray()).toEqual(scale.toArray());
    expect(o.mesh.matrixAutoUpdate).toBe(true);
    expect(other.mesh.position.x).toBe(100);
    expect(ctx.doc.canUndo).toBe(canUndo);
    return { ctx, o, esc };
  }

  const handle = (i: number) => (c: ReturnType<typeof setup>) => c.handles()[i];

  it('a cancelled Move drag puts the object back and drops its undo step', () => {
    cancelCase('translate', handle(0), [450, 300], 'cancel');
  });

  it('a cancelled Turn drag puts the object back and drops its undo step', () => {
    cancelCase('rotate', handle(2), [560, 380], 'cancel');
  });

  it('a cancelled corner drag puts the object back and drops its undo step', () => {
    cancelCase('scale', handle(0), [700, 500], 'cancel');
  });

  it('a cancelled Size drag with locked proportions puts the object back and drops its undo step', () => {
    cancelCase('scale', handle(4), [450, 300], 'cancel');
  });

  it('a cancelled per-axis stretch of a turned object still goes back', () => {
    cancelCase('scale', handle(4), [450, 300], 'cancel', true, false);
  });

  it('Esc mid-drag does the same, is consumed, and keeps the selection', () => {
    const { ctx, o, esc } = cancelCase('translate', handle(0), [450, 300], 'esc');
    expect(esc!.defaultPrevented).toBe(true);
    expect(ctx.doc.selection).toEqual([o]);
  });

  it('the Esc listener is gone after the drag: a later Esc is not consumed', () => {
    const { ctx, o } = cancelCase('translate', handle(0), [450, 300], 'esc');
    const later = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
    expect(ctx.doc.selection).toEqual([o]);
  });

  it('still works: a normal finished drag is exactly one undo step', () => {
    const ctx = setup();
    const o = ctx.cube(20, [0, 0, 10]);
    ctx.doc.setSelection([o]);
    ctx.vp.look(200, -200, 150);
    ctx.vp.frame();
    const x = ctx.handles()[0];
    x.dispatchEvent(pointer('pointerdown', 1, 400, 300));
    x.dispatchEvent(pointer('pointermove', 1, 420, 300));
    x.dispatchEvent(pointer('pointermove', 1, 450, 300));
    x.dispatchEvent(pointer('pointerup', 1, 450, 300));
    expect(o.mesh.position.x).not.toBe(0);
    expect(ctx.doc.canUndo).toBe(true);
    ctx.doc.undo(); // rebuilds the objects
    expect(ctx.doc.objects[0].mesh.position.x).toBe(0);
    expect(ctx.doc.canUndo).toBe(false);
  });

  it('releasing the bottom arrow rests the dragged object on the plate even if the selection changed meanwhile', () => {
    const ctx = setup('scale');
    const o = ctx.cube(20, [0, 0, 10]);
    const other = ctx.cube(20, [100, 0, 10]);
    ctx.doc.setSelection([o]);
    ctx.vp.look(200, -200, 150);
    ctx.vp.frame();
    const bottom = ctx.handles()[9];
    bottom.dispatchEvent(pointer('pointerdown', 1, 400, 300));
    bottom.dispatchEvent(pointer('pointermove', 1, 400, 340));
    ctx.doc.setSelection([other]);
    bottom.dispatchEvent(pointer('pointerup', 1, 400, 340));
    o.mesh.updateMatrixWorld(true);
    expect(ctx.doc.worldBox([o]).min.z).toBeCloseTo(0, 5);
    expect(o.mesh.scale.x).toBeGreaterThan(1);
  });
});

describe('measurement points after a baked per-axis drag (item 13)', () => {
  it('a turned object stretched with the Size arrow keeps its points where the stretch puts them', () => {
    const ctx = setup('scale');
    ctx.gizmo.keepProportions = false;
    const o = turnedCube(ctx);
    ctx.doc.setMeasurements([{
      kind: 'distance',
      points: [{ objectId: o.id, local: new THREE.Vector3(10, 10, 10) }, { objectId: o.id, local: new THREE.Vector3(-10, -10, -10) }],
    }]);
    ctx.doc.setSelection([o]);
    ctx.vp.look(200, -200, 150);
    ctx.vp.frame();
    const worldPoints = () => ctx.doc.measurements[0].points.map((p) => (o.mesh.updateMatrixWorld(true), o.mesh.localToWorld(p.local.clone())));
    const before = worldPoints();
    const boxBefore = ctx.doc.worldBox([o]);
    const arrow = ctx.handles()[4]; // X, positive side
    arrow.dispatchEvent(pointer('pointerdown', 1, 400, 300));
    arrow.dispatchEvent(pointer('pointermove', 1, 470, 300));
    arrow.dispatchEvent(pointer('pointerup', 1, 470, 300));
    const boxAfter = ctx.doc.worldBox([o]);
    const f = (boxAfter.max.x - boxAfter.min.x) / (boxBefore.max.x - boxBefore.min.x);
    expect(f).not.toBeCloseTo(1, 2);
    const after = worldPoints();
    before.forEach((w, i) => {
      expect(after[i].x).toBeCloseTo(boxBefore.min.x + (w.x - boxBefore.min.x) * f, 3);
      expect(after[i].y).toBeCloseTo(w.y, 3);
      expect(after[i].z).toBeCloseTo(w.z, 3);
    });
  });
});
