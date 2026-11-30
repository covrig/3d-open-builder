// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Piece } from '../src/geometry/cut';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument, type MeasurePoint, type Measurement } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import { replaceTargets, visibleGroup } from '../src/ui/combineTool';
import { planMeasureEdit } from '../src/ui/measureEdit';
import { TransformBar } from '../src/ui/transformBar';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

/** Three cubes: A and B form a group (B is hidden in most tests), L is loose. */
function scene() {
  const doc = new SceneDocument(new THREE.Group());
  const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
  const b = doc.add('B', createPrimitive(wasm, 'cube', 10));
  const l = doc.add('L', createPrimitive(wasm, 'cube', 10));
  a.mesh.position.set(-30, 0, 5);
  b.mesh.position.set(30, 0, 5);
  l.mesh.position.set(0, 80, 5);
  doc.group([a, b]);
  return { doc, a, b, l };
}

// A part hidden with its eye button is outside the drawing (docs/tool-rules.md, "Groups").
describe('a hidden part of a group stays out of the selection', () => {
  it('clicking a visible part selects the visible parts only', () => {
    const { doc, a, b } = scene();
    doc.setHidden([b], true);
    doc.select(a, false);
    expect(doc.selection).toEqual([a]);
  });

  it('with nothing hidden the whole group is selected, as before', () => {
    const { doc, a, b } = scene();
    doc.select(a, false);
    expect(doc.selection).toEqual([a, b]);
  });

  it('a hidden object alone, or a group with every part hidden, is never selected', () => {
    const { doc, a, b, l } = scene();
    doc.setHidden([l, a, b], true);
    doc.setSelection([l]);
    expect(doc.selection).toHaveLength(0);
    doc.setSelection([a, b]);
    expect(doc.selection).toHaveLength(0);
  });

  it('hiding a selected loose object deselects it', () => {
    const { doc, l } = scene();
    doc.setSelection([l]);
    doc.setHidden([l], true);
    expect(doc.selection).toHaveLength(0);
  });

  it('hiding one part of a selected group takes just that part out of the selection', () => {
    const { doc, a, b } = scene();
    doc.select(a, false);
    doc.setHidden([b], true);
    expect(doc.selection).toEqual([a]);
  });

  it('Ctrl+click adds and removes the visible parts of the group', () => {
    const { doc, a, b, l } = scene();
    doc.setHidden([b], true);
    doc.setSelection([l]);
    doc.select(a, true);
    expect(doc.selection).toEqual([l, a]);
    doc.select(a, true);
    expect(doc.selection).toEqual([l]);
  });

  it('the hidden part stays where it is when the visible part is moved with the transform bar, also after undo', () => {
    document.body.innerHTML = `<div id="bar">
      <button data-mode="translate"></button><button data-mode="rotate"></button><button data-mode="scale"></button>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <button data-action="unit"></button><button data-action="lock"></button><button data-action="reset-rotation"></button>
    </div>`;
    const { doc, a, b } = scene();
    new TransformBar(document.querySelector<HTMLElement>('#bar')!, { setMode() {}, keepProportions: false } as unknown as Gizmo, doc);
    const x = document.querySelector<HTMLInputElement>('#bar input')!;
    doc.setHidden([b], true);
    doc.select(a, false);
    expect(x.value).toBe('-30'); // the visible part alone, not the middle of the group
    x.value = '-20';
    x.dispatchEvent(new Event('change'));
    expect(a.mesh.position.x).toBeCloseTo(-20, 5);
    expect(b.mesh.position.x).toBeCloseTo(30, 5);
    doc.undo();
    const hidden = doc.objects.find((o) => o.hidden)!;
    expect(hidden.mesh.position.x).toBeCloseTo(30, 5);
    expect(doc.objects.find((o) => !o.hidden && o.groupId !== undefined)!.mesh.position.x).toBeCloseTo(-30, 5);
  });
});

describe('Intersect puts the visible parts of a group in a role', () => {
  it('leaves a hidden part out, and always keeps the clicked object', () => {
    const { doc, a, b } = scene();
    expect(visibleGroup(doc, a)).toEqual([a, b]);
    doc.setHidden([b], true);
    expect(visibleGroup(doc, a)).toEqual([a]);
    expect(visibleGroup(doc, b)).toEqual([a, b]); // clicking a hidden object itself is not filtered away
  });
});

describe('Subtract and Intersect keep the group selected', () => {
  it('the parts the tool did not touch stay selected, a hidden part does not', () => {
    const { doc, a, b, l } = scene();
    const c = doc.add('C', createPrimitive(wasm, 'cube', 10));
    doc.group([a, b, c]);
    doc.setHidden([c], true);
    const piece = (x: number): Piece => ({ mesh: createPrimitive(wasm, 'cube', 5), center: [x, 0, 2.5] });
    const { split } = replaceTargets(doc, [a, b], [l], [[piece(-30), piece(-20)], null]);
    expect(split).toBe(1);
    expect(doc.objects).not.toContain(l);
    expect(doc.selection).toContain(a);
    expect(doc.selection).toContain(b); // not touched by the cutter, still selected
    expect(doc.selection).toHaveLength(3); // a, its extra piece and b
    expect(doc.selection).not.toContain(c);
  });
});

describe('typing a measured distance leaves a hidden part of the group alone', () => {
  it('moves only the visible parts of the second object\'s group', () => {
    const { doc, a, b, l } = scene();
    doc.setHidden([b], true);
    const point = (o: { id: number }): MeasurePoint => ({ objectId: o.id, local: new THREE.Vector3() });
    const world = (p: MeasurePoint) => doc.objects.find((o) => o.id === p.objectId)!.mesh.position.clone().add(p.local);
    const m: Measurement = { kind: 'distance', points: [point(l), point(a)] };
    const edit = planMeasureEdit(doc, m, world, 100, false);
    expect(edit.kind).toBe('move');
    if (edit.kind === 'move') expect(edit.objs).toEqual([a]);
  });
});
