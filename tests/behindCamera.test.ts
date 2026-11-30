// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EdgeSet } from '../src/geometry/edges';
import type { MeshData } from '../src/geometry/meshData';
import { SceneDocument } from '../src/scene/document';
import { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { settings } from '../src/settings';
import { EdgePicker } from '../src/ui/edgePicker';
import { viewClicks } from '../src/ui/interaction';
import { MeasureTool } from '../src/ui/measureTool';

const W = 800, H = 600;

function box(w: number, d: number, h: number): MeshData {
  const x = w / 2, y = d / 2, z = h / 2;
  const positions = new Float32Array([-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { positions, indices };
}

/** The parts of the Viewport the gizmo, the measure tool and the edge picker use, with the real project/projectChecked maths. */
function fakeViewport() {
  const element = document.createElement('div');
  document.body.append(element);
  const camera = new THREE.PerspectiveCamera(45, W / H, 1, 5000);
  const before: (() => void)[] = [];
  const frames: (() => void)[] = [];
  const project = (p: THREE.Vector3) => {
    const v = p.clone().project(camera);
    return new THREE.Vector2(((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H);
  };
  const vp = {
    element,
    scene: new THREE.Scene(),
    camera,
    width: W,
    height: H,
    beforeFrame: (cb: () => void) => before.push(cb),
    onFrame: (cb: () => void) => frames.push(cb),
    invalidate() {},
    hitsOn: () => [],
    palette: { dark: true },
    renderer: { domElement: document.createElement('canvas') },
    project,
    projectChecked(p: THREE.Vector3) {
      const e = camera.projectionMatrix.elements;
      const v = p.clone().applyMatrix4(camera.matrixWorldInverse);
      return e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15] <= 0 ? null : project(p);
    },
    /** Put the camera at a position looking at a point (z up). */
    aim(from: [number, number, number], at: [number, number, number]) {
      camera.position.set(...from);
      camera.up.set(0, 0, 1);
      camera.lookAt(...at);
      camera.updateMatrixWorld();
    },
    frame() {
      before.forEach((f) => f());
      frames.forEach((f) => f());
    },
  };
  return vp;
}

const savedSettings = { snapping: settings.snapping, collision: settings.collision };
beforeEach(() => {
  document.body.innerHTML = '';
  settings.snapping = false;
  settings.collision = false;
});
afterEach(() => {
  settings.snapping = savedSettings.snapping;
  settings.collision = savedSettings.collision;
  viewClicks.onClick = null;
  viewClicks.onMove = null;
});

describe('Size frame with part of the box behind the camera (item 4)', () => {
  function sizeSetup() {
    const vp = fakeViewport();
    const doc = new SceneDocument(new THREE.Group());
    const gizmo = new Gizmo(vp as unknown as Viewport, doc);
    gizmo.setMode('scale');
    const o = doc.add('Cube', box(20, 20, 20)); // -10 .. 10 on every axis
    o.mesh.updateMatrixWorld(true);
    doc.setSelection([o]);
    const frame = vp.element.querySelector('rect.frame') as SVGRectElement;
    const corners = () => [...vp.element.querySelectorAll<SVGElement>('circle.corner')];
    return { vp, frame, corners };
  }
  const attr = (el: SVGElement, name: string) => Number(el.getAttribute(name));

  it('the camera inside the box: the frame is drawn from the corners in front only', () => {
    const { vp, frame } = sizeSetup();
    vp.aim([0, -5, 0], [0, 50, 0]); // the four corners at y = -10 are behind the camera
    vp.frame();
    const front: THREE.Vector2[] = [];
    for (const x of [-10, 10]) for (const z of [-10, 10]) front.push(vp.project(new THREE.Vector3(x, 10, z)));
    const minX = Math.min(...front.map((c) => c.x)), maxX = Math.max(...front.map((c) => c.x));
    const minY = Math.min(...front.map((c) => c.y)), maxY = Math.max(...front.map((c) => c.y));
    expect(attr(frame, 'x')).toBeCloseTo(minX, 1);
    expect(attr(frame, 'y')).toBeCloseTo(minY, 1);
    expect(attr(frame, 'width')).toBeCloseTo(maxX - minX, 1);
    expect(attr(frame, 'height')).toBeCloseTo(maxY - minY, 1);
  });

  it('every corner behind the camera: nothing is drawn and nothing throws', () => {
    const { vp, frame, corners } = sizeSetup();
    vp.aim([0, 50, 0], [0, 100, 0]);
    expect(() => vp.frame()).not.toThrow();
    expect(frame.style.display).toBe('none');
    expect(corners().every((c) => c.style.display === 'none')).toBe(true);
    for (const name of ['x', 'y', 'width', 'height']) expect(frame.getAttribute(name) ?? '').not.toMatch(/NaN|Infinity/);
  });

  it('still works: the box seen from outside gets the frame around all eight corners, and it comes back after the camera has been inside', () => {
    const { vp, frame, corners } = sizeSetup();
    vp.aim([0, 50, 0], [0, 100, 0]);
    vp.frame();
    expect(frame.style.display).toBe('none');
    vp.aim([60, -80, 50], [0, 0, 0]);
    vp.frame();
    const all: THREE.Vector2[] = [];
    for (const x of [-10, 10]) for (const y of [-10, 10]) for (const z of [-10, 10]) all.push(vp.project(new THREE.Vector3(x, y, z)));
    const minX = Math.min(...all.map((c) => c.x)), maxX = Math.max(...all.map((c) => c.x));
    expect(frame.style.display).toBe('');
    expect(corners().every((c) => c.style.display === '')).toBe(true);
    expect(attr(frame, 'x')).toBeCloseTo(minX, 1);
    expect(attr(frame, 'width')).toBeCloseTo(maxX - minX, 1);
  });
});

describe('measurements with a point behind the camera (item 4)', () => {
  function measureSetup() {
    document.body.insertAdjacentHTML('beforeend', '<div id="measure-panel"><button data-action="measure-clear"></button></div>');
    const vp = fakeViewport();
    const doc = new SceneDocument(new THREE.Group());
    new MeasureTool(vp as unknown as Viewport, doc, () => {});
    const svg = () => vp.element.querySelector('svg.measure')!;
    const point = (x: number, y: number, z: number) => ({ local: new THREE.Vector3(x, y, z) });
    return { vp, doc, svg, point };
  }

  it('a distance with one end behind the camera draws no line, dot or number, and does not throw', () => {
    const { vp, doc, svg, point } = measureSetup();
    vp.aim([0, 0, 0], [0, 50, 0]);
    doc.setMeasurements([{ kind: 'distance', points: [point(10, 40, 5), point(5, -40, 2)] }]);
    expect(() => vp.frame()).not.toThrow();
    expect(svg().querySelectorAll('line')).toHaveLength(0);
    // The end in front still gets its dot; the one behind none (it would be drawn mirrored).
    const dots = [...svg().querySelectorAll('circle.point')];
    expect(dots).toHaveLength(1);
    expect(vp.element.querySelectorAll('.m-label')).toHaveLength(0);
  });

  it('an angle and a circle with points behind the camera do not throw', () => {
    const { vp, doc, point } = measureSetup();
    vp.aim([0, 0, 0], [0, 50, 0]);
    doc.setMeasurements([
      { kind: 'angle', points: [point(10, 40, 5), point(0, -40, 0), point(-10, 40, 5)] },
      { kind: 'circle', points: [point(10, 30, 0), point(0, 30, 10), point(-10, 30, 0)] },
    ]);
    expect(() => vp.frame()).not.toThrow();
  });

  it('still works: a distance wholly in front gets its line, two dots and a number', () => {
    const { vp, doc, svg, point } = measureSetup();
    vp.aim([0, -100, 0], [0, 0, 0]);
    doc.setMeasurements([{ kind: 'distance', points: [point(-10, 0, 0), point(20, 0, 0)] }]);
    vp.frame();
    const line = svg().querySelector('line')!;
    const a = vp.project(new THREE.Vector3(-10, 0, 0));
    const b = vp.project(new THREE.Vector3(20, 0, 0));
    expect(Number(line.getAttribute('x1'))).toBe(a.x);
    expect(Number(line.getAttribute('y2'))).toBe(b.y);
    expect(svg().querySelectorAll('circle.point')).toHaveLength(2);
    expect(vp.element.querySelectorAll('.m-label')).toHaveLength(1);
  });
});

describe('picking an edge that lies behind the camera (item 4)', () => {
  function edgeSetup() {
    const vp = fakeViewport();
    vp.aim([0, 0, 0], [0, 50, 0]);
    const picker = new EdgePicker(vp as unknown as Viewport);
    const seg = (a: [number, number, number], b: [number, number, number]) => ({ a, b, n1: [0, 0, 1], n2: [0, 0, 1], t1: [0, 0, 0], t2: [0, 0, 0], convex: true });
    const set = {
      // 0: in front, off to the side. 1: behind the camera, on the line of sight (mirrored onto the middle of the picture).
      segments: [seg([50, 100, 0], [60, 100, 0]), seg([0, -20, 0], [0, -5, 0])],
      chains: [[0], [1]],
    } as unknown as EdgeSet;
    let changes = 0;
    picker.start(set, { onChange: () => changes++ });
    const click = (x: number, y: number) => viewClicks.onClick?.({ clientX: x, clientY: y } as PointerEvent);
    return { vp, picker, click, changes: () => changes };
  }

  it('an edge behind the camera is not picked, although project() would draw it under the cursor', () => {
    const { picker, click, changes } = edgeSetup();
    click(W / 2, H / 2);
    expect(picker.segments).toHaveLength(0);
    expect(changes()).toBe(0);
  });

  it('still works: an edge in front is picked by clicking on it', () => {
    const { vp, picker, click } = edgeSetup();
    const at = vp.project(new THREE.Vector3(55, 100, 0));
    click(at.x, at.y);
    expect(picker.segments).toHaveLength(1);
    expect(picker.segments[0].a).toEqual([50, 100, 0]);
  });
});
