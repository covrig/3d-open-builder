// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import { scaleObjects } from '../src/scene/resize';
import { TransformBar } from '../src/ui/transformBar';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

describe('Roll/Pitch/Yaw fields for several objects', () => {
  const setup = () => {
    document.body.innerHTML = `<div id="bar">
      <button data-mode="translate"></button><button data-mode="rotate"></button><button data-mode="scale"></button>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <button data-action="unit"></button><button data-action="lock"></button><button data-action="reset-rotation"></button>
    </div>`;
    const doc = new SceneDocument(new THREE.Group());
    const gizmo = { setMode() {}, keepProportions: false } as unknown as Gizmo;
    const bar = new TransformBar(document.querySelector<HTMLElement>('#bar')!, gizmo, doc);
    bar.setMode('rotate');
    const inputs = [...document.querySelectorAll<HTMLInputElement>('#bar input')];
    const type = (i: number, text: string) => {
      inputs[i].value = text;
      inputs[i].dispatchEvent(new Event('change'));
    };
    const values = () => inputs.map((i) => i.value);
    let steps = 0;
    doc.addEventListener('history', () => steps++);
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10));
    a.mesh.position.set(-30, 0, 5);
    b.mesh.position.set(30, 0, 5);
    steps = 0;
    return { doc, bar, type, values, a, b, steps: () => steps };
  };

  it('keeps Roll, Pitch and Yaw apart at Pitch 90, where a decode would mix them', () => {
    const { doc, type, values, a, b, steps } = setup();
    doc.setSelection([a, b]);
    type(1, '90');
    expect(values()).toEqual(['0', '90', '0']);
    type(2, '30');
    expect(values()).toEqual(['0', '90', '30']);
    const q = a.mesh.quaternion.clone();
    const before = steps();
    type(2, '30');
    expect(a.mesh.quaternion.angleTo(q)).toBeLessThan(1e-6);
    expect(steps()).toBe(before);
    expect(values()).toEqual(['0', '90', '30']);
  });

  it('keeps a Pitch past 90 as typed, and typing another value does not flip the turn', () => {
    const { doc, type, values, a, b, steps } = setup();
    doc.setSelection([a, b]);
    type(1, '120');
    expect(values()).toEqual(['0', '120', '0']);
    const qa = a.mesh.quaternion.clone();
    const qb = b.mesh.quaternion.clone();
    const before = steps();
    type(2, '0');
    expect(a.mesh.quaternion.angleTo(qa)).toBeLessThan(1e-6);
    expect(b.mesh.quaternion.angleTo(qb)).toBeLessThan(1e-6);
    expect(steps()).toBe(before);
  });

  it('starts at 0 after a Size edit baked the old turn into the shapes', () => {
    const { doc, bar, type, values, a, b, steps } = setup();
    a.mesh.rotation.z = Math.PI / 4;
    b.mesh.rotation.z = Math.PI / 4;
    doc.setSelection([a, b]);
    scaleObjects(doc, [a, b], new THREE.Vector3(2, 1, 1));
    doc.emit('transform');
    bar.setMode('rotate');
    expect(values()[2]).toBe('0');
    const qa = a.mesh.quaternion.clone();
    const before = steps();
    type(2, '0');
    expect(a.mesh.quaternion.angleTo(qa)).toBeLessThan(1e-6);
    expect(steps()).toBe(before);
  });

  it('follows undo and redo for a hand-picked selection, and a deselect starts at 0', () => {
    const { doc, type, values, a, b } = setup();
    doc.setSelection([a, b]);
    type(2, '90');
    type(2, '45');
    doc.undo();
    expect(values()[2]).toBe('90');
    doc.redo();
    expect(values()[2]).toBe('45');
    doc.setSelection([]);
    doc.setSelection(doc.objects.slice(0, 2));
    expect(values()[2]).toBe('0');
  });

  it('does not keep the shapes of group members alive in its memory of a group', () => {
    const { doc, bar, a, b } = setup();
    doc.group([a, b]);
    doc.select(a, false);
    const bases = (bar as unknown as { groupBases: Map<number, Map<number, Record<string, unknown>>> }).groupBases;
    expect(bases.size).toBeGreaterThan(0);
    for (const members of bases.values()) {
      expect(members.size).toBeGreaterThan(0);
      for (const entry of members.values()) {
        expect(typeof entry.token).toBe('number');
        expect('data' in entry).toBe(false);
      }
    }
  });
});
