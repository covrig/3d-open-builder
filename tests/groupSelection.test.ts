// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { duplicateRow, removeRow } from '../src/app/clipboard';
import type { Piece } from '../src/geometry/cut';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument, type MeasurePoint, type Measurement, type SceneObject } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import { replaceTargets, visibleGroup } from '../src/ui/combineTool';
import { planMeasureEdit } from '../src/ui/measureEdit';
import { regroupSides } from '../src/ui/splitTool';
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
  it('leaves a hidden part out; a hidden object alone is just itself', () => {
    const { doc, a, b } = scene();
    expect(visibleGroup(doc, a)).toEqual([a, b]);
    expect(visibleGroup(doc, b)).toEqual([a, b]);
    doc.setHidden([b], true);
    expect(visibleGroup(doc, a)).toEqual([a]);
    expect(visibleGroup(doc, b)).toEqual([b]);
  });
});

// The Duplicate and Delete buttons of an Objects-list row.
describe('row buttons act on the visible parts of the row\'s group', () => {
  const paste = (doc: SceneDocument) => (states: Parameters<SceneDocument['addCopies']>[0], offset: number) => {
    const copies = doc.addCopies(states);
    for (const c of copies) c.mesh.position.x += offset;
    doc.setSelection(copies);
  };

  it('Delete on a visible part leaves the hidden part', () => {
    const { doc, a, b } = scene();
    doc.setHidden([b], true);
    removeRow(doc, a);
    expect(doc.objects).not.toContain(a);
    expect(doc.objects).toContain(b);
  });

  it('Delete on the hidden part removes only that part', () => {
    const { doc, a, b } = scene();
    doc.setHidden([b], true);
    removeRow(doc, b);
    expect(doc.objects).toContain(a);
    expect(doc.objects).not.toContain(b);
  });

  it('Duplicate on a visible part adds one copy, no hidden copy', () => {
    const { doc, a, b } = scene();
    doc.setHidden([b], true);
    const before = doc.objects.length;
    duplicateRow(doc, a, paste(doc));
    expect(doc.objects).toHaveLength(before + 1);
    expect(doc.objects.filter((o) => o.hidden)).toEqual([b]);
  });

  it('with nothing hidden both buttons act on the whole group', () => {
    const { doc, a, b } = scene();
    const before = doc.objects.length;
    duplicateRow(doc, a, paste(doc));
    expect(doc.objects).toHaveLength(before + 2);
    const copies = doc.objects.slice(before);
    expect(copies[0].groupId).toBeDefined();
    expect(copies[0].groupId).toBe(copies[1].groupId);
    expect(copies[0].groupId).not.toBe(a.groupId);
    removeRow(doc, a);
    expect(doc.objects).not.toContain(a);
    expect(doc.objects).not.toContain(b);
  });
});

describe('Split regroups each side', () => {
  const sides = () => ({ positive: new Map<string, SceneObject[]>(), negative: new Map<string, SceneObject[]>() });

  it('an untouched part stays grouped with its hidden partner', () => {
    const { doc, a, b: h, l: x } = scene();
    doc.setHidden([h], true);
    const id = a.groupId;
    const bySide = sides();
    bySide.positive.set(`g${id}`, [a]); // A lies wholly on one side
    bySide.positive.set(`o${x.id}`, [x]);
    bySide.negative.set(`o${x.id}`, [x]);
    regroupSides(doc, bySide, [a, x]);
    expect(a.groupId).toBe(id);
    expect(h.groupId).toBe(id);
  });

  it('a group that falls apart across the plane ends with no one-member groups', () => {
    const { doc, a, b } = scene();
    const key = `g${a.groupId}`;
    const bySide = sides();
    bySide.positive.set(key, [a]);
    bySide.negative.set(key, [b]);
    regroupSides(doc, bySide, [a, b]);
    expect(a.groupId).toBeUndefined();
    expect(b.groupId).toBeUndefined();
  });

  it('keeping one side leaves the remaining part ungrouped', () => {
    const { doc, a, b } = scene();
    doc.remove([b]);
    const bySide = sides();
    bySide.positive.set(`g${a.groupId}`, [a]);
    regroupSides(doc, bySide, [a, b]);
    expect(a.groupId).toBeUndefined();
  });

  it('parts on the same side form a group together', () => {
    const { doc, a, b } = scene();
    const bySide = sides();
    bySide.positive.set(`g${a.groupId}`, [a, b]);
    regroupSides(doc, bySide, [a, b]);
    expect(a.groupId).toBeDefined();
    expect(a.groupId).toBe(b.groupId);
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

  it('refuses while a measured object is hidden, whichever point it is', () => {
    const { doc, a, b } = scene();
    doc.setHidden([b], true);
    const point = (o: { id: number }): MeasurePoint => ({ objectId: o.id, local: new THREE.Vector3() });
    const world = (p: MeasurePoint) => doc.objects.find((o) => o.id === p.objectId)!.mesh.position.clone().add(p.local);
    for (const points of [[point(a), point(b)], [point(b), point(a)]]) {
      const edit = planMeasureEdit(doc, { kind: 'distance', points }, world, 100, false);
      expect(edit.kind).toBe('refuse');
    }
  });
});
