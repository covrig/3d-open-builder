// @vitest-environment happy-dom
import * as fs from 'node:fs';
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { setupKeyboard } from '../src/app/keyboard';
import { extrudeToPlane, type Piece } from '../src/geometry/cut';
import type { CheckItem } from '../src/geometry/meshTools';
import { createPrimitive } from '../src/geometry/primitives';
import { CANCELLED } from '../src/geometry/workerClient';
import { SceneDocument } from '../src/scene/document';
import { otherBoxes, type Gizmo } from '../src/scene/gizmo';
import { packTargets, setupArrange } from '../src/ui/arrange';
import { describeCheck } from '../src/ui/checkTools';
import { replaceTargets } from '../src/ui/combineTool';
import { isPlaneMiss } from '../src/ui/extrudeTool';
import { parseNumber, restrictNumberInputs } from '../src/ui/numberInputs';
import { settings } from '../src/settings';
import { SINGLE_ONLY, setupToolGuard } from '../src/ui/toolGuard';
import { TransformBar } from '../src/ui/transformBar';
import { mirroredCopyStates } from '../src/ui/turnTools';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

describe('parseNumber', () => {
  it('reads a decimal point or a single comma, and refuses everything else', () => {
    expect(parseNumber('1,5')).toBe(1.5);
    expect(parseNumber('-0,25')).toBe(-0.25);
    expect(parseNumber('12.5')).toBe(12.5);
    expect(parseNumber(' 7 ')).toBe(7);
    expect(parseNumber('.5')).toBe(0.5);
    for (const bad of ['', '   ', 'abc', '1,2,3', '1.2.3', '1,2.3', '-', '1e3']) expect(parseNumber(bad)).toBeNaN();
  });
});

describe('number fields', () => {
  restrictNumberInputs();
  const field = (value: string, step?: string) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.setAttribute('data-number', '');
    if (step) input.dataset.step = step;
    input.value = value;
    document.body.append(input);
    return input;
  };
  const press = (input: HTMLInputElement, key: string) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    input.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it('lets digits, one decimal separator and a leading minus through', () => {
    const input = field('');
    input.focus();
    expect(press(input, '5')).toBe(false);
    expect(press(input, ',')).toBe(false);
    expect(press(input, '.')).toBe(false);
    expect(press(input, '-')).toBe(false);
    expect(press(input, 'e')).toBe(true);
    expect(press(input, 'a')).toBe(true);
    expect(press(input, 'Backspace')).toBe(false);
  });

  it('blocks a second separator and a minus that is not first', () => {
    const input = field('1,5');
    input.setSelectionRange(3, 3);
    expect(press(input, '.')).toBe(true);
    expect(press(input, '-')).toBe(true);
    input.setSelectionRange(0, 3); // selected text is replaced, so a separator is fine again
    expect(press(input, '.')).toBe(false);
  });

  it('Arrow Up and Down step the value and fire change', () => {
    const input = field('1,5', '0.5');
    let changes = 0;
    input.addEventListener('change', () => changes++);
    expect(press(input, 'ArrowUp')).toBe(true);
    expect(input.value).toBe('2');
    press(input, 'ArrowDown');
    press(input, 'ArrowDown');
    expect(input.value).toBe('1');
    expect(changes).toBe(3);
    const plain = field('4');
    press(plain, 'ArrowUp');
    expect(plain.value).toBe('5');
  });
});

describe('typed sizes in the transform bar', () => {
  const setup = () => {
    document.body.innerHTML = `<div id="bar">
      <button data-mode="translate"></button><button data-mode="rotate"></button><button data-mode="scale"></button>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <label class="field"><span class="field-label"></span><input data-number /></label>
      <button data-action="unit"></button><button data-action="lock"></button><button data-action="reset-rotation"></button>
    </div>`;
    settings.ui.keepProportions = false; // one side at a time
    const doc = new SceneDocument(new THREE.Group());
    const gizmo = { setMode() {}, keepProportions: false } as unknown as Gizmo;
    const bar = new TransformBar(document.querySelector<HTMLElement>('#bar')!, gizmo, doc);
    const inputs = [...document.querySelectorAll<HTMLInputElement>('#bar input')];
    const type = (i: number, text: string) => {
      inputs[i].value = text;
      inputs[i].dispatchEvent(new Event('change'));
    };
    return { doc, bar, inputs, type };
  };

  it('an emptied or non-numeric field keeps the old value instead of moving to 0', () => {
    const { doc, inputs, type } = setup();
    const cube = doc.add('Cube', createPrimitive(wasm, 'cube'));
    cube.mesh.position.set(10, 20, 30);
    doc.setSelection([cube]);
    doc.emit('transform');
    expect(inputs[0].value).toBe('10');
    type(0, '');
    expect(cube.mesh.position.x).toBe(10);
    expect(inputs[0].value).toBe('10');
    type(1, 'abc');
    expect(cube.mesh.position.y).toBe(20);
    expect(inputs[1].value).toBe('20');
    type(2, '12,5');
    expect(cube.mesh.position.z).toBe(12.5);
  });

  it('a size typed for a cube on the plate keeps its bottom on the plate', () => {
    const { doc, bar, type } = setup();
    const cube = doc.add('Cube', createPrimitive(wasm, 'cube', 40));
    cube.mesh.position.set(0, 0, 20);
    doc.setSelection([cube]);
    bar.setMode('scale');
    type(2, '80');
    const box = doc.worldBox([cube]);
    expect(box.min.z).toBeCloseTo(0, 3);
    expect(box.max.z).toBeCloseTo(80, 3);
  });

  it('a size typed for two objects stretches the turned one along the world axis', () => {
    const { doc, bar, type } = setup();
    const a = doc.add('A', createPrimitive(wasm, 'cube', { width: 10, depth: 20, height: 30 }));
    const b = doc.add('B', createPrimitive(wasm, 'cube', { width: 10, depth: 20, height: 30 }));
    a.mesh.position.set(-30, 0, 15);
    b.mesh.position.set(30, 0, 15);
    b.mesh.rotation.z = Math.PI / 4; // not a quarter turn, so the mesh is changed
    doc.setSelection([a, b]);
    bar.setMode('scale');
    const before = doc.worldBox([b]).getSize(new THREE.Vector3());
    const selection = doc.worldBox([a, b]).getSize(new THREE.Vector3());
    type(0, String(selection.x * 2));
    const after = doc.worldBox([b]).getSize(new THREE.Vector3());
    expect(after.x).toBeCloseTo(before.x * 2, 2);
    expect(after.y).toBeCloseTo(before.y, 2);
    expect(after.z).toBeCloseTo(before.z, 2);
    expect(b.mesh.quaternion.w).toBeCloseTo(1, 6); // turn baked into the mesh
    expect(doc.worldBox([a]).getSize(new THREE.Vector3()).y).toBeCloseTo(20, 2);
  });
});

describe('typed turns in the transform bar', () => {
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
    const reset = document.querySelector<HTMLButtonElement>('[data-action="reset-rotation"]')!;
    const type = (i: number, text: string) => {
      inputs[i].value = text;
      inputs[i].dispatchEvent(new Event('change'));
    };
    let steps = 0;
    doc.addEventListener('history', () => steps++);
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10));
    const c = doc.add('C', createPrimitive(wasm, 'cube', 10));
    a.mesh.position.set(-30, 0, 5);
    b.mesh.position.set(30, 0, 5);
    c.mesh.position.set(0, 80, 5);
    steps = 0;
    return { doc, inputs, reset, type, a, b, c, steps: () => steps };
  };

  it('several objects turn together about their centre, and the field keeps the turn', () => {
    const { doc, inputs, type, a, b } = setup();
    doc.setSelection([a, b]);
    expect(inputs.every((i) => !i.disabled)).toBe(true);
    expect(inputs.map((i) => i.value)).toEqual(['0', '0', '0']);
    type(2, '90');
    expect(a.mesh.rotation.z).toBeCloseTo(Math.PI / 2, 6);
    expect(b.mesh.rotation.z).toBeCloseTo(Math.PI / 2, 6);
    expect(a.mesh.position.x).toBeCloseTo(0, 5);
    expect(a.mesh.position.y).toBeCloseTo(-30, 5);
    expect(b.mesh.position.x).toBeCloseTo(0, 5);
    expect(b.mesh.position.y).toBeCloseTo(30, 5);
    expect(doc.worldBox([a, b]).getCenter(new THREE.Vector3()).z).toBeCloseTo(5, 5);
    expect(inputs[2].value).toBe('90');
  });

  it('a second number is the total turn since the selection, not another turn on top', () => {
    const { inputs, type, a, b, doc } = setup();
    doc.setSelection([a, b]);
    type(2, '90');
    type(2, '45');
    expect(a.mesh.rotation.z).toBeCloseTo(Math.PI / 4, 6);
    expect(a.mesh.position.x).toBeCloseTo(-30 * Math.SQRT1_2, 4);
    expect(a.mesh.position.y).toBeCloseTo(-30 * Math.SQRT1_2, 4);
    expect(inputs[2].value).toBe('45');
  });

  it('typing what is shown, or something that is not a number, changes nothing and adds no undo step', () => {
    const { doc, type, a, b, steps } = setup();
    doc.setSelection([a, b]);
    type(2, '90');
    expect(steps()).toBe(1);
    type(2, '90');
    type(2, '');
    type(2, 'abc');
    expect(steps()).toBe(1);
    expect(a.mesh.rotation.z).toBeCloseTo(Math.PI / 2, 6);
  });

  it('a turn made somewhere else (a ring drag) shows in the fields', () => {
    const { doc, inputs, a, b } = setup();
    doc.setSelection([a, b]);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(30));
    for (const o of [a, b]) {
      o.mesh.quaternion.premultiply(q);
      o.mesh.position.applyQuaternion(q);
    }
    doc.emit('transform');
    expect(inputs[2].value).toBe('30');
    expect(inputs[0].value).toBe('0');
  });

  it('a group turns like any several objects', () => {
    const { doc, inputs, type, a, b } = setup();
    doc.group([a, b]);
    doc.select(a, false);
    expect(doc.selection).toHaveLength(2);
    type(2, '90');
    expect(b.mesh.position.y).toBeCloseTo(30, 5);
    expect(inputs[2].value).toBe('90');
  });

  it('selecting again starts the fields at 0', () => {
    const { doc, inputs, type, a, b, c } = setup();
    doc.setSelection([a, b]);
    type(2, '90');
    doc.setSelection([c]);
    doc.setSelection([a, b]);
    expect(inputs[2].value).toBe('0');
  });

  it('one object still takes its own absolute angle, and Reset works only for one object', () => {
    const { doc, inputs, reset, type, a, b } = setup();
    doc.setSelection([a]);
    expect(reset.disabled).toBe(false);
    type(2, '45');
    type(2, '45');
    expect(a.mesh.rotation.z).toBeCloseTo(Math.PI / 4, 6);
    expect(inputs[2].value).toBe('45');
    doc.setSelection([a, b]);
    expect(reset.disabled).toBe(true);
  });

  it('one undo step takes a typed turn of several objects back', () => {
    const { doc, type, a, b } = setup();
    doc.setSelection([a, b]);
    type(2, '90');
    doc.undo();
    const [ra, rb] = doc.objects;
    expect(ra.mesh.position.x).toBeCloseTo(-30, 5);
    expect(ra.mesh.position.y).toBeCloseTo(0, 5);
    expect(ra.mesh.rotation.z).toBeCloseTo(0, 6);
    expect(rb.mesh.position.x).toBeCloseTo(30, 5);
    expect(rb.mesh.rotation.z).toBeCloseTo(0, 6);
  });

  describe('a group remembers its turn', () => {
    it('after it is deselected and selected again', () => {
      const { doc, inputs, type, a, b } = setup();
      doc.group([a, b]);
      doc.select(a, false);
      type(2, '90');
      doc.setSelection([]);
      doc.select(b, false);
      expect(inputs[2].value).toBe('90');
      type(2, '45');
      expect(a.mesh.rotation.z).toBeCloseTo(Math.PI / 4, 6);
      expect(inputs[2].value).toBe('45');
    });

    it('but a selection that is not a group starts at 0 again', () => {
      const { doc, inputs, type, a, b } = setup();
      doc.setSelection([a, b]);
      type(2, '90');
      doc.setSelection([]);
      doc.setSelection([a, b]);
      expect(inputs[2].value).toBe('0');
    });

    it('two groups each keep their own turn', () => {
      const { doc, inputs, type, a, b, c } = setup();
      const d = doc.add('D', createPrimitive(wasm, 'cube', 10));
      d.mesh.position.set(0, 120, 5);
      doc.group([a, b]);
      doc.group([c, d]);
      doc.select(a, false);
      type(2, '90');
      doc.select(c, false);
      expect(inputs[2].value).toBe('0');
      type(2, '30');
      doc.select(a, false);
      expect(inputs[2].value).toBe('90');
      doc.select(c, false);
      expect(inputs[2].value).toBe('30');
    });

    it('starts at 0 again when one member was turned on its own', () => {
      const { doc, inputs, type, a, b } = setup();
      doc.group([a, b]);
      doc.select(a, false);
      type(2, '90');
      doc.setSelection([]);
      a.mesh.rotation.x += 0.5;
      doc.select(a, false);
      expect(inputs[2].value).toBe('0');
    });

    it('starts at 0 again when a member got a new shape', () => {
      const { doc, inputs, type, a, b } = setup();
      doc.group([a, b]);
      doc.select(a, false);
      type(2, '90');
      doc.setSelection([]);
      doc.setData(a, createPrimitive(wasm, 'cube', 12));
      doc.select(a, false);
      expect(inputs[2].value).toBe('0');
    });

    it('follows undo', () => {
      const { doc, inputs, type, a, b } = setup();
      doc.group([a, b]);
      doc.select(a, false);
      type(2, '90');
      expect(inputs[2].value).toBe('90');
      doc.undo();
      expect(inputs[2].value).toBe('0');
      doc.redo();
      expect(inputs[2].value).toBe('90');
    });
  });
});

describe('hidden objects', () => {
  const three = () => {
    const doc = new SceneDocument(new THREE.Group());
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10));
    const c = doc.add('C', createPrimitive(wasm, 'cube', 10));
    a.mesh.position.set(0, 0, 5);
    b.mesh.position.set(100, 0, 5);
    c.mesh.position.set(200, 0, 5);
    return { doc, a, b, c };
  };

  it('are not snapped to or bumped into while dragging', () => {
    const { doc, a, b } = three();
    expect(otherBoxes(doc, [a.mesh])).toHaveLength(2);
    doc.setHidden([b], true);
    const boxes = otherBoxes(doc, [a.mesh]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].min.x).toBeCloseTo(195, 3);
  });

  it('are left out of Pack when nothing is selected', () => {
    const { doc, a, b, c } = three();
    doc.setHidden([b], true);
    doc.setSelection([]);
    expect(packTargets(doc)).toEqual([a, c]);
    document.body.innerHTML = '<button data-action="pack"></button>';
    setupArrange(doc, () => {});
    document.querySelector<HTMLElement>('[data-action="pack"]')!.click();
    expect(b.mesh.position.x).toBe(100); // the hidden object did not move
    expect(a.mesh.position.x).not.toBe(0);
  });
});

describe('Mirror with "Keep the original"', () => {
  it('the copy of a bolt keeps no thread info', () => {
    const doc = new SceneDocument(new THREE.Group());
    const bolt = doc.add('Bolt', createPrimitive(wasm, 'cube', 10));
    bolt.thread = { kind: 'bolt', size: 'M6', length: 20, clearance: 0, origin: [0, 0, 0] };
    const mirrored = createPrimitive(wasm, 'cube', 12);
    const [state] = mirroredCopyStates(doc, [{ obj: bolt, mesh: mirrored, position: new THREE.Vector3(1, 2, 3) }]);
    expect(state.thread).toBeUndefined();
    expect(state.data).toBe(mirrored);
    expect(state.position).toEqual([1, 2, 3]);
    expect(bolt.thread).toBeDefined(); // the original keeps it
  });
});

describe('check messages in the chosen unit', () => {
  const thin: CheckItem = {
    id: 'thickness', label: 'Wall thickness', status: 'warn', fixable: false, detail: 'mm text',
    values: { minWall: 0.8, thinnest: 0.5, thinPercent: '12', halfPercent: '0' },
  };
  const orient: CheckItem = {
    id: 'orientation', label: 'Print orientation', status: 'warn', fixable: false, detail: 'mm text',
    values: { overhang: 100, overhangNow: 645.16, contact: 645.16, contactNow: 10 },
  };

  it('rebuilds thickness sentences from millimetres', () => {
    expect(describeCheck(thin, 'mm')).toBe('About 12% of the surface is thinner than 0.8 mm (thinnest 0.5 mm): it prints, but with fewer lines and less strength.');
    expect(describeCheck(thin, 'in')).toContain('thinner than 0.031 in (thinnest 0.02 in)');
    expect(describeCheck({ ...thin, status: 'fail', values: { minWall: 0.8, halfPercent: '3' } }, 'cm')).toBe(
      'About 3% of the surface is thinner than 0.04 cm: such thin parts may not print at all.');
  });

  it('rebuilds orientation sentences with squared units', () => {
    expect(describeCheck(orient, 'mm')).toBe('Turning it would cut overhangs from 645 mm² to 100 mm² (fewer supports) and rest it on 645 mm² instead of 10 mm² (sticks and stands better).');
    expect(describeCheck(orient, 'in')).toContain('cut overhangs from 1 in² to 0.16 in²');
    expect(describeCheck({ ...orient, status: 'pass', values: { overhangNow: 645.16 } }, 'in')).toBe('Current orientation is good (1 in² of overhang).');
  });

  it('keeps the original text for items without numbers', () => {
    expect(describeCheck({ id: 'normals', label: 'Normals', status: 'pass', fixable: false, detail: 'All faces point outward.' }, 'in')).toBe('All faces point outward.');
  });
});

describe('Subtract and Intersect keep the pieces of a cut part in its group', () => {
  const piece = (size: number, x: number): Piece => ({ mesh: createPrimitive(wasm, 'cube', size), center: [x, 0, size / 2] });

  it('puts every extra piece in the target\'s group and selects the whole group', () => {
    const doc = new SceneDocument(new THREE.Group());
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10));
    const c = doc.add('C', createPrimitive(wasm, 'cube', 10));
    doc.group([a, b]);
    const gid = a.groupId;
    expect(gid).toBeDefined();
    const { emptied, split } = replaceTargets(doc, [a, b], [c], [[piece(4, -10), piece(3, 10)], null]);
    expect(split).toBe(1);
    expect(emptied).toEqual([]);
    expect(doc.objects).not.toContain(c);
    const extra = doc.objects.find((o) => o !== a && o !== b)!;
    expect(doc.objects).toHaveLength(3);
    expect(a.groupId).toBe(gid);
    expect(extra.groupId).toBe(gid);
    expect(b.groupId).toBe(gid);
    expect(a.name).toMatch(/^Object \d+$/);
    expect(a.mesh.position.x).toBeCloseTo(-10, 6);
    expect(extra.mesh.position.x).toBeCloseTo(10, 6);
    expect(new Set(doc.selection)).toEqual(new Set([a, extra, b]));
  });

  it('leaves the extra piece of an object without a group loose', () => {
    const doc = new SceneDocument(new THREE.Group());
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
    const c = doc.add('C', createPrimitive(wasm, 'cube', 10));
    replaceTargets(doc, [a], [c], [[piece(4, -10), piece(3, 10)]]);
    expect(doc.objects.map((o) => o.groupId)).toEqual([undefined, undefined]);
  });
});

describe('the dimmed single-object tools', () => {
  it('the CSS rule lists every tool of SINGLE_ONLY', () => {
    const css = fs.readFileSync('src/style.css', 'utf8');
    const rule = /body\.many-selected :is\(([^)]*)\)\s*\{/.exec(css);
    expect(rule).not.toBeNull();
    for (const selector of SINGLE_ONLY.split(', ')) expect(rule![1]).toContain(selector);
  });
});

describe('Extrude down: which failure means "the plane misses the object"', () => {
  const thrown = (height: number | { point: [number, number, number]; normal: [number, number, number] }): unknown => {
    const doc = new SceneDocument(new THREE.Group());
    const cube = doc.add('Cube', createPrimitive(wasm, 'cube', 10));
    cube.mesh.position.set(0, 0, 5);
    try {
      extrudeToPlane(wasm, doc.placed(cube), height);
    } catch (e) {
      return e;
    }
    throw new Error('extrudeToPlane did not throw');
  };

  it('is the message extrudeToPlane throws for a plane above the object', () => {
    expect(isPlaneMiss(thrown(50))).toBe(true);
  });

  it('is not any other failure', () => {
    expect(isPlaneMiss(thrown(0))).toBe(false); // plane at the plate
    expect(isPlaneMiss(thrown({ point: [0, 0, 5], normal: [1, 0, 0.05] }))).toBe(false); // tilted too far
    expect(isPlaneMiss(new Error(CANCELLED))).toBe(false);
    expect(isPlaneMiss(new Error('Extrude failed (NotManifold)'))).toBe(false);
    expect(isPlaneMiss('Move the plane so it cuts through the object')).toBe(false);
  });
});

describe('the Repeat command and the tool guard', () => {
  it('a tool key the guard refuses does not replace the Repeat command', () => {
    document.body.innerHTML = '<button data-action="repeat" disabled></button>'
      + '<button data-action="duplicate">Duplicate</button><button data-modify="chamfer">Bevel</button>';
    const doc = new SceneDocument(new THREE.Group());
    const a = doc.add('A', createPrimitive(wasm, 'cube', 10));
    const b = doc.add('B', createPrimitive(wasm, 'cube', 10));
    const toasts: string[] = [];
    setupToolGuard((m) => toasts.push(m), doc);
    const idle = { active: false, close: () => false };
    setupKeyboard({
      doc, gizmo: { dragging: false }, featureBar: idle, splitTool: idle, crossSection: idle, overhangs: idle,
      actions: {}, toast: (m: string) => toasts.push(m), saveNow: () => {}, fitView: () => {}, homeView: () => {},
    } as unknown as Parameters<typeof setupKeyboard>[0]);
    const repeat = document.querySelector<HTMLButtonElement>('[data-action="repeat"]')!;
    const press = (key: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    doc.setSelection([a, b]);
    press('b'); // Bevel with two objects selected: refused
    expect(toasts.at(-1)).toContain('one object at a time');
    expect(repeat.disabled).toBe(true);
    press('d');
    expect(repeat.dataset.tipTitle).toBe('Repeat: Duplicate');
    press('b');
    expect(repeat.dataset.tipTitle).toBe('Repeat: Duplicate'); // still Duplicate
  });
});
