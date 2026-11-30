// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { settings, updateSettings } from '../src/settings';
import { CrossSection } from '../src/ui/crossSection';
import { SplitTool } from '../src/ui/splitTool';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

beforeEach(() => {
  updateSettings({ unit: 'mm' });
  document.body.innerHTML = `
    <div id="split-bar" hidden>
      <div class="segmented"><button data-split-axis="0">X</button><button data-split-axis="1">Y</button><button data-split-axis="2">Z</button></div>
      <label><input type="range" id="split-range" /><input type="text" data-number id="split-value" /><span class="unit">mm</span></label>
      <label><input type="text" data-number id="split-tilt-a" value="0" /><input type="text" data-number id="split-tilt-b" value="0" /><span class="unit">°</span></label>
      <div class="segmented"><button data-split-keep="both">Both</button><button data-split-keep="positive">Top</button><button data-split-keep="negative">Bottom</button></div>
      <button data-split="apply">Apply</button><button data-split="cancel">Cancel</button>
    </div>
    <div id="section-bar" hidden>
      <div class="segmented"><button data-section-axis="0">X</button><button data-section-axis="1">Y</button><button data-section-axis="2">Z</button></div>
      <label><input type="range" id="section-range" /><input type="text" data-number id="section-value" /><span class="unit">mm</span></label>
      <button data-section="flip">Flip</button><button data-section="close">Close</button>
    </div>`;
});
afterEach(() => updateSettings({ unit: 'mm' }));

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

/** A 40 mm cube standing on the plate: the plane can go from 0 to 40 mm along Z. */
const scene = () => {
  const doc = new SceneDocument(new THREE.Group());
  const cube = doc.add('Cube', createPrimitive(wasm, 'cube', 40));
  cube.mesh.position.set(0, 0, 20);
  return { doc, cube };
};

const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const type = (input: HTMLInputElement, text: string) => {
  input.value = text;
  input.dispatchEvent(new Event('change'));
};

describe('Split follows a unit change while it is open', () => {
  const open = () => {
    const { doc, cube } = scene();
    doc.setSelection([cube]);
    const tool = new SplitTool(viewport(), doc, { enabled: true } as unknown as Gizmo, (async () => {}) as never, () => {});
    tool.start();
    const offset = () => (tool as unknown as { offset: number }).offset;
    return { tool, offset };
  };

  it('still works in mm: field, range and label are in mm, a typed value moves the plane', () => {
    const { tool, offset } = open();
    expect(q<HTMLInputElement>('#split-value').value).toBe('20');
    expect(q<HTMLInputElement>('#split-range').max).toBe('40');
    expect(q('#split-bar .unit').textContent).toBe('mm');
    type(q('#split-value'), '25');
    expect(offset()).toBe(25);
    tool.stop();
  });

  it('after mm to cm the field, range and label show cm and a typed 2 is 20 mm', () => {
    const { tool, offset } = open();
    updateSettings({ unit: 'cm' });
    expect(q<HTMLInputElement>('#split-value').value).toBe('2');
    expect(q<HTMLInputElement>('#split-range').max).toBe('4');
    expect(q<HTMLInputElement>('#split-range').min).toBe('0');
    expect(q<HTMLInputElement>('#split-range').value).toBe('2');
    expect(Number(q<HTMLInputElement>('#split-range').step)).toBeCloseTo(0.01, 6); // 40 mm / 400 = 0.1 mm
    expect(q('#split-bar .unit').textContent).toBe('cm');
    type(q('#split-value'), '3');
    expect(offset()).toBe(30);
    type(q('#split-value'), '2');
    expect(offset()).toBe(20);
    tool.stop();
  });

  it('the offset itself is not moved by the unit change', () => {
    const { tool, offset } = open();
    type(q('#split-value'), '12');
    updateSettings({ unit: 'in' });
    expect(offset()).toBe(12);
    expect(q<HTMLInputElement>('#split-value').value).toBe(String(Math.round((12 / 25.4) * 100) / 100));
    expect(q('#split-bar .unit').textContent).toBe('in');
    tool.stop();
  });

  it('stops listening when the tool closes', () => {
    const { tool } = open();
    updateSettings({ unit: 'cm' });
    tool.stop();
    updateSettings({ unit: 'in' });
    expect(q('#split-bar .unit').textContent).toBe('cm'); // untouched while closed
  });

  it('opening again after a unit change starts in the unit then in force', () => {
    const { tool } = open();
    tool.stop();
    updateSettings({ unit: 'cm' });
    tool.start();
    expect(q<HTMLInputElement>('#split-value').value).toBe('2');
    expect(q('#split-bar .unit').textContent).toBe('cm');
    tool.stop();
  });
});

describe('Cross-section follows a unit change while it is open', () => {
  const open = () => {
    const { doc } = scene();
    const section = new CrossSection(viewport(), doc, { enabled: true } as unknown as Gizmo);
    section.open();
    return { section };
  };

  it('still works in mm: field, range and label are in mm, a typed value moves the plane', () => {
    const { section } = open();
    expect(q<HTMLInputElement>('#section-value').value).toBe('20');
    expect(q<HTMLInputElement>('#section-range').max).toBe('40');
    expect(q('#section-bar .unit').textContent).toBe('mm');
    type(q('#section-value'), '25');
    expect(Math.abs(section.plane.constant)).toBe(25);
    section.close();
  });

  it('after mm to cm the field, range and label show cm and a typed 2 is 20 mm', () => {
    const { section } = open();
    updateSettings({ unit: 'cm' });
    expect(q<HTMLInputElement>('#section-value').value).toBe('2');
    expect(q<HTMLInputElement>('#section-range').max).toBe('4');
    expect(q<HTMLInputElement>('#section-range').min).toBe('0');
    expect(q<HTMLInputElement>('#section-range').value).toBe('2');
    expect(Number(q<HTMLInputElement>('#section-range').step)).toBeCloseTo(0.01, 6);
    expect(q('#section-bar .unit').textContent).toBe('cm');
    type(q('#section-value'), '3');
    expect(Math.abs(section.plane.constant)).toBe(30);
    type(q('#section-value'), '2');
    expect(Math.abs(section.plane.constant)).toBe(20);
    section.close();
  });

  it('stops listening when the section closes', () => {
    const { section } = open();
    updateSettings({ unit: 'cm' });
    section.close();
    updateSettings({ unit: 'in' });
    expect(q('#section-bar .unit').textContent).toBe('cm');
    expect(settings.unit).toBe('in');
  });
});
