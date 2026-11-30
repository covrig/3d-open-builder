// @vitest-environment happy-dom
// Shortcuts on layouts whose keys are not Latin letters (Cyrillic, Greek): the physical key (e.code) is used then.
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/geometry/workerClient', () => ({ cancelAll: vi.fn() }));

import { setupKeyboard } from '../src/app/keyboard';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import { settings } from '../src/settings';
import { stopActiveTool } from '../src/ui/toolLock';

const doc = new SceneDocument(new THREE.Group());
const gizmo = { dragging: false } as unknown as Gizmo;
const undo = vi.fn();
const copy = vi.fn();
const paste = vi.fn();
const saveNow = vi.fn();
const duplicate = vi.fn();
const split = vi.fn();
const savedShortcuts = settings.shortcuts;

beforeAll(() => {
  document.body.innerHTML = `
    <button data-action="repeat" disabled></button>
    <button data-action="duplicate"></button>
    <button data-action="split"></button>`;
  document.querySelector('[data-action="duplicate"]')!.addEventListener('click', duplicate);
  document.querySelector('[data-action="split"]')!.addEventListener('click', split);
  setupKeyboard({
    doc,
    gizmo,
    featureBar: { active: false, applyWhenReady() {} },
    splitTool: { active: false, applyIfOpen() {} },
    crossSection: { active: false, close: () => false },
    overhangs: { active: false, close: () => false },
    actions: { copy, undo, redo() {}, cut() {}, paste, delete() {} },
    toast() {},
    saveNow,
    fitView() {},
    homeView() {},
  } as unknown as Parameters<typeof setupKeyboard>[0]);
});

beforeEach(() => {
  settings.shortcuts = true;
  for (const f of [undo, copy, paste, saveNow, duplicate, split]) f.mockClear();
});
afterEach(() => {
  while (stopActiveTool());
  settings.shortcuts = savedShortcuts;
});

const press = (key: string, code: string, ctrl = false) =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: ctrl, bubbles: true, cancelable: true }));

describe('shortcuts on a non-Latin layout', () => {
  it('Ctrl+Z with key "я" on the Z key undoes', () => {
    press('я', 'KeyZ', true);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+C, Ctrl+V and Ctrl+S work on Cyrillic keys (с, м, ы)', () => {
    press('с', 'KeyC', true);
    press('м', 'KeyV', true);
    press('ы', 'KeyS', true);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(paste).toHaveBeenCalledTimes(1);
    expect(saveNow).toHaveBeenCalledTimes(1);
  });

  it('single-key shortcuts follow the physical key (в on D duplicates, ы on S splits), Greek too', () => {
    press('в', 'KeyD');
    expect(duplicate).toHaveBeenCalledTimes(1);
    press('σ', 'KeyS');
    expect(split).toHaveBeenCalledTimes(1);
  });
});

describe('Latin keys are unchanged', () => {
  it('Ctrl+Z with key "z" undoes, and the upper case Z too', () => {
    press('z', 'KeyZ', true);
    press('Z', 'KeyZ', true);
    expect(undo).toHaveBeenCalledTimes(2);
  });

  it('a Latin key wins over the key cap position: Dvorak "q" on the X key is Q, not X', () => {
    press('q', 'KeyX', true);
    expect(undo).not.toHaveBeenCalled();
    press('d', 'KeyE'); // Dvorak: the key cap says d
    expect(duplicate).toHaveBeenCalledTimes(1);
    press('k', 'KeyD'); // the D position with a "k" cap: not duplicate
    expect(duplicate).toHaveBeenCalledTimes(1);
  });

  it('punctuation on a letter position (Dvorak ";" on the Z key) is not turned into that letter', () => {
    press(';', 'KeyZ', true);
    expect(undo).not.toHaveBeenCalled();
    press(',', 'KeyW');
    expect(duplicate).not.toHaveBeenCalled();
  });

  it('a key with no letter at all (arrows) is read as before', () => {
    press('ArrowRight', 'ArrowRight');
    expect(undo).not.toHaveBeenCalled();
  });
});
