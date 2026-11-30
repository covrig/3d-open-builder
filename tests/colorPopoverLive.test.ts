// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { ColorPickerOptions } from '../src/ui/colorPicker';
import { ColorPopover } from '../src/ui/colorPopover';

// The in-app picker is replaced so the test can drive its onInput directly.
const picker: { opts: ColorPickerOptions | null } = { opts: null };
vi.mock('../src/ui/colorPicker', () => ({
  openColorPicker: (opts: ColorPickerOptions) => {
    picker.opts = opts;
  },
  closeColorPicker: () => {},
}));

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

beforeEach(() => {
  picker.opts = null;
  document.body.innerHTML = `<div id="color-popover" hidden>
    <div class="swatches"></div>
    <button id="custom-color-open"><span class="swatch-dot"></span></button>
    <button data-action="eyedropper"></button>
    <button data-action="reset-color"></button>
  </div><button id="anchor"></button>`;
});

const setup = () => {
  const doc = new SceneDocument(new THREE.Group());
  const popover = new ColorPopover(doc, () => {});
  const anchor = document.querySelector<HTMLElement>('#anchor')!;
  const swatch = (color: string) => document.querySelector<HTMLButtonElement>(`.swatches [data-color="${color}"]`)!.click();
  const live = (id: number) => doc.objects.find((o) => o.id === id)!;
  return { doc, popover, anchor, swatch, live };
};

describe('ColorPopover keeps working after undo, redo and delete', () => {
  it('still works: a swatch recolours every target in one undo step', () => {
    const { doc, popover, anchor, swatch } = setup();
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10), '#111111');
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10), '#222222');
    doc.setSelection([a, b]);
    popover.open(anchor, a);
    swatch('#e5484d');
    expect(a.color).toBe('#e5484d');
    expect(b.color).toBe('#e5484d');
    doc.undo();
    expect(doc.objects.map((o) => o.color)).toEqual(['#111111', '#222222']);
    expect(doc.canUndo).toBe(false); // exactly one step
  });

  /** An object whose adding is an undo step, so that undo removes it and redo rebuilds it. */
  const addedStep = (doc: SceneDocument, color = '#111111') => {
    let obj!: ReturnType<SceneDocument['add']>;
    doc.transact(() => {
      obj = doc.add('A', createPrimitive(wasm, 'cube', 10), color);
    });
    return obj;
  };

  it('a swatch click after undo recolours the live object (the old one is dead)', () => {
    const { doc, popover, anchor, swatch, live } = setup();
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10), '#111111');
    doc.transact(() => doc.setColor([a], '#333333'));
    popover.open(anchor, a);
    doc.undo(); // every object is rebuilt: `a` is dead now
    expect(live(a.id)).not.toBe(a);
    swatch('#e5484d');
    expect(live(a.id).color).toBe('#e5484d');
  });

  it('when undo removed the target, a swatch click adds no undo step and keeps the redo list', () => {
    const { doc, popover, anchor, swatch } = setup();
    const a = addedStep(doc);
    popover.open(anchor, a);
    doc.undo(); // the object is gone
    expect(doc.objects).toHaveLength(0);
    expect(doc.canRedo).toBe(true);
    swatch('#e5484d');
    expect(doc.canRedo).toBe(true);
    expect(doc.canUndo).toBe(false);
  });

  it('after redo the swatch recolours the live object', () => {
    const { doc, popover, anchor, swatch, live } = setup();
    const a = addedStep(doc);
    popover.open(anchor, a);
    doc.undo();
    doc.redo();
    expect(live(a.id)).not.toBe(a);
    swatch('#e5484d');
    expect(live(a.id).color).toBe('#e5484d');
    expect(doc.canUndo).toBe(true);
    doc.undo();
    expect(live(a.id).color).toBe('#111111'); // the colour step is undone, the object stays
  });

  it('a deleted target does nothing', () => {
    const { doc, popover, anchor, swatch } = setup();
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10), '#111111');
    popover.open(anchor, a);
    doc.remove([a]);
    const steps = doc.canUndo;
    swatch('#e5484d');
    expect(doc.canUndo).toBe(steps);
    expect(doc.objects).toHaveLength(0);
  });

  it('Reset to default: nothing when the target is gone; the live object after redo', () => {
    const { doc, popover, anchor, live } = setup();
    const a = addedStep(doc);
    doc.transact(() => doc.setColor([a], '#333333'));
    popover.open(anchor, a);
    doc.undo();
    doc.undo(); // the object is gone
    expect(doc.objects).toHaveLength(0);
    const reset = () => document.querySelector<HTMLButtonElement>('[data-action="reset-color"]')!.click();
    reset();
    expect(doc.canRedo).toBe(true);
    expect(doc.canUndo).toBe(false);
    doc.redo();
    doc.redo();
    expect(live(a.id).color).toBe('#333333');
    reset();
    expect(live(a.id).color).toBe(live(a.id).defaultColor);
  });

  it('custom colour: input is ignored once the target is gone; after redo it recolours the live object', () => {
    const { doc, popover, anchor, live } = setup();
    const a = addedStep(doc);
    popover.open(anchor, a);
    document.querySelector<HTMLButtonElement>('#custom-color-open')!.click();
    expect(picker.opts).not.toBeNull();
    doc.undo();
    picker.opts!.onInput!('#123456');
    expect(doc.canRedo).toBe(true);
    expect(doc.canUndo).toBe(false);
    doc.redo();
    picker.opts!.onInput!('#123456');
    expect(live(a.id).color).toBe('#123456');
    expect(doc.canUndo).toBe(true);
  });

  it('still works: custom colour is one undo step for the whole session', () => {
    const { doc, popover, anchor } = setup();
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10), '#111111');
    popover.open(anchor, a);
    document.querySelector<HTMLButtonElement>('#custom-color-open')!.click();
    picker.opts!.onInput!('#aa0000');
    picker.opts!.onInput!('#bb0000');
    expect(a.color).toBe('#bb0000');
    doc.undo();
    expect(doc.objects[0].color).toBe('#111111');
    expect(doc.canUndo).toBe(false);
  });

  it('still works: the eyedropper copies the colour of the clicked object', () => {
    const { doc, popover, anchor } = setup();
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10), '#111111');
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10), '#abcdef');
    popover.open(anchor, a);
    document.querySelector<HTMLButtonElement>('[data-action="eyedropper"]')!.click();
    expect(popover.pickingFor).toBeTruthy();
    popover.finishPick(b);
    expect(a.color).toBe('#abcdef');
    expect(popover.pickingFor).toBeNull();
  });

  it('the eyedropper picks for the live object after undo, and does nothing when the target is gone', () => {
    const { doc, popover, anchor, live } = setup();
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10), '#abcdef');
    const a = addedStep(doc);
    popover.open(anchor, a);
    const pick = () => document.querySelector<HTMLButtonElement>('[data-action="eyedropper"]')!.click();
    pick();
    doc.undo(); // a is gone
    popover.finishPick(live(b.id));
    expect(doc.canRedo).toBe(true);
    expect(doc.canUndo).toBe(false);
    doc.redo();
    popover.open(anchor, live(a.id));
    pick();
    doc.undo();
    doc.redo(); // a is rebuilt
    popover.finishPick(live(b.id));
    expect(live(a.id).color).toBe('#abcdef');
  });
});
