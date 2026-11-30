// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/geometry/workerClient', () => ({ cancelAll: vi.fn() }));

import { setupKeyboard } from '../src/app/keyboard';
import type { MeshData } from '../src/geometry/meshData';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import { settings } from '../src/settings';
import { beginTool, endTool, isToolOpen, stopActiveTool } from '../src/ui/toolLock';

function box(w: number, d: number, h: number): MeshData {
  const x = w / 2, y = d / 2, z = h / 2;
  const positions = new Float32Array([-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { positions, indices };
}

const doc = new SceneDocument(new THREE.Group());
const toast = vi.fn();
const gizmo = { dragging: false } as unknown as Gizmo;
const insertCube = vi.fn();
const savedSettings = { snapping: settings.snapping, shortcuts: settings.shortcuts };

beforeAll(() => {
  document.body.innerHTML = `
    <button data-action="repeat" disabled></button>
    <button data-insert="cube"></button>
    <div id="color-popover" hidden></div>
    <div id="color-picker" hidden></div>`;
  document.querySelector('[data-insert="cube"]')!.addEventListener('click', insertCube);
  setupKeyboard({
    doc,
    gizmo,
    featureBar: { active: false, applyWhenReady() {} },
    splitTool: { active: false, applyIfOpen() {} },
    crossSection: { active: false, close: () => false },
    overhangs: { active: false, close: () => false },
    actions: { copy() {}, undo: () => doc.undo(), redo: () => doc.redo(), cut() {}, paste() {}, delete() {} },
    toast,
    saveNow() {},
    fitView() {},
    homeView() {},
  } as unknown as Parameters<typeof setupKeyboard>[0]);
});

let clock = 10_000;
beforeEach(() => {
  clock += 10_000; // each test starts well over a second after the last nudge
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  settings.snapping = true;
  settings.shortcuts = true;
  doc.clear();
  const o = doc.add('Cube', box(10, 10, 10));
  doc.setSelection([o]);
  toast.mockClear();
  insertCube.mockClear();
});

afterEach(() => {
  while (stopActiveTool());
  for (const id of ['color-popover', 'color-picker']) document.getElementById(id)!.hidden = true;
});

afterEach(() => {
  vi.restoreAllMocks();
  settings.snapping = savedSettings.snapping;
  settings.shortcuts = savedSettings.shortcuts;
});

const press = (key: string) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  return e;
};
const x = () => doc.objects[0].mesh.position.x;

describe('arrow nudging and the undo history (item 19)', () => {
  it('nudge, undo, nudge within a second: the second nudge clears the redo list', () => {
    press('ArrowRight');
    expect(x()).toBe(1);
    doc.undo();
    expect(x()).toBe(0);
    expect(doc.canRedo).toBe(true);
    press('ArrowRight');
    expect(x()).toBe(1);
    expect(doc.canRedo).toBe(false);
    doc.undo();
    expect(x()).toBe(0);
    expect(doc.canUndo).toBe(false); // the next undo does not undo more than the nudge
  });

  it('still works: presses more than a second apart are separate undo steps', () => {
    press('ArrowRight');
    clock += 1500;
    press('ArrowRight');
    expect(x()).toBe(2);
    doc.undo();
    expect(x()).toBe(1);
    expect(doc.canUndo).toBe(true);
  });

  it('still works: a burst of arrow presses is a single undo step', () => {
    for (let i = 0; i < 5; i++) press('ArrowRight');
    expect(x()).toBe(5);
    doc.undo();
    expect(x()).toBe(0);
    expect(doc.canUndo).toBe(false);
  });
});

describe('Esc with a colour popover or picker open (item 22a)', () => {
  const stop = vi.fn();
  it('closes only the popover or picker: the open tool and the selection stay', () => {
    for (const id of ['color-popover', 'color-picker']) {
      stop.mockClear();
      beginTool('add-cube', () => {
        stop();
        endTool('add-cube');
      });
      document.getElementById(id)!.hidden = false;
      press('Escape');
      expect(stop).not.toHaveBeenCalled();
      expect(isToolOpen()).toBe(true);
      expect(doc.selection.length).toBe(1);
      document.getElementById(id)!.hidden = true;
      press('Escape');
      expect(stop).toHaveBeenCalledTimes(1);
      expect(isToolOpen()).toBe(false);
    }
  });

  it('still works: with both closed, Esc closes the tool, and the next one clears the selection', () => {
    beginTool('add-cube', () => endTool('add-cube'));
    press('Escape');
    expect(isToolOpen()).toBe(false);
    expect(doc.selection.length).toBe(1);
    press('Escape');
    expect(doc.selection.length).toBe(0);
  });
});

describe('shortcuts while a light tool is open (item 22b)', () => {
  it('a light tool does not stop the single-key shortcuts: 1 opens the Add cube tool and closes the measuring tool', () => {
    const stop = vi.fn(() => endTool('measure'));
    beginTool('measure', stop, false);
    insertCube.mockImplementation(() => beginTool('add-cube', () => endTool('add-cube')));
    press('1');
    expect(insertCube).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1); // starting the tool closed the measuring tool
    expect(isToolOpen()).toBe(true);
    insertCube.mockReset();
  });

  it('arrow keys still nudge the selection while measuring', () => {
    beginTool('measure', () => endTool('measure'), false);
    press('ArrowRight');
    expect(x()).toBe(1);
  });

  it('still works: with an exclusive tool open the shortcut is refused, and so are the arrow keys', () => {
    beginTool('edit', () => endTool('edit'), true);
    press('1');
    expect(insertCube).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(1);
    press('ArrowRight');
    expect(x()).toBe(0);
  });
});

describe('Esc while a Move handle is being dragged (item 12)', () => {
  it('the app-wide Esc handler leaves the selection alone while the gizmo is dragging', () => {
    (gizmo as { dragging: boolean }).dragging = true;
    press('Escape');
    (gizmo as { dragging: boolean }).dragging = false;
    expect(doc.selection.length).toBe(1);
  });
});
