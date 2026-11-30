// @vitest-environment happy-dom
import Module, { type ManifoldToplevel } from 'manifold-3d';
import * as THREE from 'three';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrimitive } from '../src/geometry/primitives';
import { SceneDocument } from '../src/scene/document';
import { CheckTools } from '../src/ui/checkTools';
import { isBusy } from '../src/ui/toolLock';

// The check runs in a worker: the test decides when and with what it ends.
const job: { calls: number; resolve: ((r: unknown) => void) | null; reject: ((e: Error) => void) | null } = { calls: 0, resolve: null, reject: null };
vi.mock('../src/geometry/workerClient', async (orig) => ({
  ...(await orig<typeof import('../src/geometry/workerClient')>()),
  cancelAll: () => {},
  runOp: () => {
    job.calls++;
    return new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
  },
}));

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await Module();
  wasm.setup();
});

beforeEach(() => {
  job.calls = 0;
  job.resolve = null;
  document.body.innerHTML = `<button data-action="check"></button><button data-action="orient"></button>
    <dialog id="check-dialog"><form>
      <input id="check-min-wall" /><button data-action="check-again"></button>
      <div id="check-results"></div><button id="check-repair"></button>
      <ol id="repair-log"></ol><button id="repair-undo"></button><button id="check-orient"></button>
      <span id="check-scope"></span>
    </form></dialog>`;
});

const setup = () => {
  const doc = new SceneDocument(new THREE.Group());
  const toast = vi.fn();
  new CheckTools(doc, toast);
  const cube = doc.add('Cube', createPrimitive(wasm, 'cube', 10));
  cube.mesh.position.set(0, 0, 5);
  doc.setSelection([cube]);
  const orient = () => document.querySelector<HTMLElement>('[data-action="orient"]')!.click();
  const finish = async (result: unknown = { items: [], suggestedDown: [1, 0, 0] }) => {
    job.resolve!(result);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { doc, toast, cube, orient, finish };
};

describe('Best print orientation', () => {
  it('still works: an untouched object is turned, in one undo step', async () => {
    const { doc, toast, cube, orient, finish } = setup();
    orient();
    await finish();
    expect(cube.mesh.quaternion.equals(new THREE.Quaternion())).toBe(false);
    expect(doc.worldBox([cube]).min.z).toBeCloseTo(0, 5);
    expect(toast).toHaveBeenCalledWith('Cube 1 turned to the orientation with the fewest overhangs');
    expect(doc.canUndo).toBe(true);
    expect(isBusy()).toBe(false);
  });

  it('still works: "already best" is reported and nothing turns', async () => {
    const { doc, toast, cube, orient, finish } = setup();
    orient();
    await finish({ items: [] });
    expect(toast).toHaveBeenCalledWith('It is already in the best orientation');
    expect(cube.mesh.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(doc.canUndo).toBe(false);
    expect(isBusy()).toBe(false);
  });

  it('an object moved while the check ran gets no stale turn', async () => {
    const { doc, toast, cube, orient, finish } = setup();
    orient();
    cube.mesh.position.x = 50; // moved meanwhile
    await finish();
    expect(cube.mesh.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(doc.canUndo).toBe(false);
    expect(toast).toHaveBeenCalledWith('The objects changed while computing; nothing was applied');
    expect(isBusy()).toBe(false);
  });

  it('an object turned while the check ran gets no stale turn', async () => {
    const { toast, cube, orient, finish } = setup();
    orient();
    cube.mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.5);
    const turned = cube.mesh.quaternion.clone();
    await finish();
    expect(cube.mesh.quaternion.equals(turned)).toBe(true);
    expect(toast).toHaveBeenCalledWith('The objects changed while computing; nothing was applied');
  });

  it('holds the busy lock while checking: a second click is refused', async () => {
    const { toast, orient, finish } = setup();
    orient();
    expect(isBusy()).toBe(true);
    orient();
    expect(job.calls).toBe(1);
    expect(toast).toHaveBeenCalledWith('Still working on the previous operation…');
    await finish({ items: [] });
    expect(isBusy()).toBe(false);
  });

  it('a failed check shows the error and releases the lock', async () => {
    const { toast, doc, orient } = setup();
    orient();
    job.reject!(new Error('The shape is too thin'));
    await new Promise((r) => setTimeout(r, 0));
    expect(toast).toHaveBeenCalledWith('The shape is too thin');
    expect(doc.canUndo).toBe(false);
    expect(isBusy()).toBe(false);
  });
});
