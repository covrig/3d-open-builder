// @vitest-environment happy-dom
// File actions: restoreSaved puts the old drawing back when it fails half way; file drops outside the 3D view.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { toSaved, type Autosave } from '../src/app/autosave';
import { setupFileActions, type FileActions } from '../src/app/fileActions';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import type { Viewport } from '../src/scene/viewport';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

const OLD_EXTRAS = { reference: { dataUrl: 'data:image/png;base64,OLD' } };
const NEW_EXTRAS = { reference: { dataUrl: 'data:image/png;base64,NEW' } };

let doc: SceneDocument;
let sceneName: string;
let toast: Mock<(message: string) => void>;
let restoreExtras: ReturnType<typeof vi.fn>;
let actions: FileActions;

beforeEach(() => {
  document.body.innerHTML = `
    <div id="sidebar"></div>
    <div id="viewport"></div><div id="drop-hint" hidden></div>
    <dialog id="export-dialog"></dialog><button id="export-go"></button><input id="export-name">
    <dialog id="import-dialog"></dialog><input id="file-input" type="file"><input id="project-input" type="file">`;
  doc = new SceneDocument(new THREE.Group());
  doc.add('Cube', createPrimitive(wasm, 'cube'));
  doc.add('Sphere', createPrimitive(wasm, 'sphere'));
  sceneName = 'mine';
  toast = vi.fn();
  restoreExtras = vi.fn();
  const autosave = { extras: new Map([['reference', () => OLD_EXTRAS.reference]]), markDirty: () => {} } as unknown as Autosave;
  actions = setupFileActions({
    doc,
    viewport: { fit: () => {} } as unknown as Viewport,
    toast,
    autosave,
    stopTools: () => {},
    resetExtras: () => {},
    restoreExtras: restoreExtras as unknown as (e: Record<string, unknown>) => void,
    solidState: () => 0,
    getSceneName: () => sceneName,
    setSceneName: (n) => (sceneName = n),
  });
});

function otherScene() {
  const other = new SceneDocument(new THREE.Group());
  other.add('Torus', createPrimitive(wasm, 'torus'));
  return toSaved(other.exportState(), 'other', NEW_EXTRAS);
}
const names = () => doc.objects.map((o) => o.name);

describe('restoreSaved', () => {
  it('still opens a good record, name and extras included', async () => {
    await actions.restoreSaved(otherScene());
    expect(names()).toEqual(['Torus 1']);
    expect(sceneName).toBe('other');
    expect(restoreExtras).toHaveBeenCalledWith(NEW_EXTRAS);
  });

  it('a bad record does not wipe the scene (checked before anything is cleared)', async () => {
    const loadState = vi.spyOn(doc, 'loadState');
    await expect(actions.restoreSaved({ ...otherScene(), version: 9 } as never)).rejects.toThrow(/damaged/);
    expect(loadState).not.toHaveBeenCalled();
    expect(names()).toEqual(['Cube 1', 'Sphere 1']);
    expect(sceneName).toBe('mine');
  });

  it('puts the old drawing back when loading it fails part way, and rethrows', async () => {
    vi.spyOn(doc, 'loadState').mockImplementationOnce(() => {
      doc.clear(); // what a real load does first
      throw new Error('boom');
    });
    await expect(actions.restoreSaved(otherScene())).rejects.toThrow('boom');
    expect(names()).toEqual(['Cube 1', 'Sphere 1']);
    expect(sceneName).toBe('mine');
    expect(restoreExtras).toHaveBeenLastCalledWith(OLD_EXTRAS);
  });

  it('puts the old drawing back when restoring the extras fails, and rethrows', async () => {
    restoreExtras.mockImplementationOnce(() => {
      throw new Error('extras boom');
    });
    await expect(actions.restoreSaved(otherScene())).rejects.toThrow('extras boom');
    expect(names()).toEqual(['Cube 1', 'Sphere 1']);
    expect(sceneName).toBe('mine');
    expect(restoreExtras).toHaveBeenCalledTimes(2);
    expect(restoreExtras).toHaveBeenLastCalledWith(OLD_EXTRAS);
  });
});

describe('dropping files', () => {
  function drop(el: Element, files: File[] | null, type = 'drop') {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { files: files ?? [], types: files ? ['Files'] : ['text/plain'] } });
    el.dispatchEvent(e);
    return e;
  }
  const txt = () => new File(['x'], 'notes.txt');

  it('a file dropped outside the 3D view does not make the browser open it', () => {
    expect(drop(document.querySelector('#sidebar')!, [txt()]).defaultPrevented).toBe(true);
    expect(drop(document.body, [txt()]).defaultPrevented).toBe(true);
    expect(drop(document.querySelector('#sidebar')!, [txt()], 'dragover').defaultPrevented).toBe(true);
  });

  it('dragging text around (no files) is left alone', () => {
    expect(drop(document.querySelector('#sidebar')!, null).defaultPrevented).toBe(false);
    expect(drop(document.querySelector('#sidebar')!, null, 'dragover').defaultPrevented).toBe(false);
  });

  it('a drop in the 3D view is still handled, exactly once', () => {
    const e = drop(document.querySelector('#viewport')!, [txt()]);
    expect(e.defaultPrevented).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatch(/File not supported: notes\.txt/);
  });
});
