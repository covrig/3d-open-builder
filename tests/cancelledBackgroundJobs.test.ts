// @vitest-environment happy-dom
import * as THREE from 'three';
import type { ManifoldToplevel } from 'manifold-3d';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MeshData } from '../src/geometry/meshData';
import { cancelAll, resetWorkerClientForTests, setWorkerFactory, type WorkerLike } from '../src/geometry/workerClient';
import { SceneDocument, type SceneObject } from '../src/scene/document';
import { setupDetailsPanel } from '../src/ui/detailsPanel';
import { beginTool, endTool, stopActiveTool } from '../src/ui/toolLock';

class FakeWorker implements WorkerLike {
  posted: { id: number; op: string; args: unknown }[] = [];
  terminated = false;
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;
  postMessage(m: unknown): void {
    this.posted.push(m as { id: number; op: string; args: unknown });
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

let workers: FakeWorker[] = [];
/** Every job of this op posted so far, over all workers */
const posts = (op: string) => workers.flatMap((w) => w.posted).filter((m) => m.op === op);
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** A box with more triangles than the panel and the edge lines build themselves (the same 12 triangles, repeated). */
function bigMesh(): MeshData {
  const positions = new Float32Array([
    0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0,
    0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10,
  ]);
  const one = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const repeats = 4300; // 51 600 triangles: just over the 50 000 the edge lines and the volume are worked out in the worker for
  const indices = new Uint32Array(one.length * repeats);
  for (let i = 0; i < repeats; i++) indices.set(one, i * one.length);
  return { positions, indices };
}

// Building the scene object for a mesh this big takes a few seconds, so all the tests share one.
let doc: SceneDocument;
let big: SceneObject;
beforeAll(() => {
  doc = new SceneDocument(new THREE.Group());
  big = doc.add('Big', bigMesh());
}, 120_000); // a slow machine (CI) needs far more than vitest's 10 s hook limit

beforeEach(() => {
  workers = [];
  setWorkerFactory(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  document.body.innerHTML = `
    <span id="details-scope"></span><span id="detail-size"></span><span id="detail-tris"></span>
    <span id="detail-volume"></span><span id="detail-filament-solid"></span><span id="detail-filament-typical"></span>`;
});
afterEach(() => {
  doc.setView({ edges: false });
  stopActiveTool();
  resetWorkerClientForTests();
  setWorkerFactory(null);
});

describe('Details volume after a tool closes', () => {
  const setup = () => ({ panel: setupDetailsPanel({ doc, wasm: {} as ManifoldToplevel }) });
  const volumeText = () => document.querySelector('#detail-volume')!.textContent;

  it('asks again after a tool ends and shows the volume, not "Working out…"', async () => {
    const { panel } = setup();
    panel.updateDetails();
    expect(posts('volume')).toHaveLength(1);
    expect(volumeText()).toBe('Working out…');
    beginTool('probe', () => endTool('probe'));
    endTool('probe'); // cancels every job, the quiet volume one too
    await flush();
    expect(posts('volume')).toHaveLength(2);
    const w = workers[workers.length - 1];
    w.reply({ id: posts('volume')[1].id, result: 2000 });
    await flush();
    expect(volumeText()).toBe(`${(2000 / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} cm³`);
  });

  it('does not ask again while a tool is open, only once it has ended', async () => {
    const { panel } = setup();
    panel.updateDetails();
    beginTool('probe', () => endTool('probe'));
    cancelAll(); // something cancels while the tool is open
    await flush();
    expect(posts('volume')).toHaveLength(1);
    expect(volumeText()).toBe('Working out…');
    endTool('probe');
    await flush();
    expect(posts('volume')).toHaveLength(2);
  });

  it('asks again once per cancel, not in a loop', async () => {
    const { panel } = setup();
    panel.updateDetails();
    cancelAll();
    await flush();
    expect(posts('volume')).toHaveLength(2);
    await flush();
    expect(posts('volume')).toHaveLength(2);
  });

  it('does not ask again after an ordinary failure', async () => {
    const { panel } = setup();
    panel.updateDetails();
    workers[0].reply({ id: posts('volume')[0].id, error: 'Not manifold' });
    await flush();
    expect(posts('volume')).toHaveLength(1);
  });
});

describe('edge lines after a tool closes', () => {
  const setup = () => {
    doc.setView({ edges: true });
    return { doc, obj: big };
  };

  it('asks again after a tool ends', async () => {
    const { obj } = setup();
    expect(posts('edgeLines')).toHaveLength(1);
    beginTool('probe', () => endTool('probe'));
    endTool('probe');
    await flush();
    expect(posts('edgeLines')).toHaveLength(2);
    expect(obj.mesh.userData.edgesPending).toBeTruthy();
    const w = workers[workers.length - 1];
    w.reply({ id: posts('edgeLines')[1].id, result: new Float32Array([0, 0, 0, 1, 0, 0]) });
    await flush();
    expect(obj.mesh.userData.edges).toBeTruthy();
  });

  it('waits while a tool is open, then asks', async () => {
    setup();
    beginTool('probe', () => endTool('probe'));
    cancelAll();
    await flush();
    expect(posts('edgeLines')).toHaveLength(1);
    endTool('probe');
    await flush();
    expect(posts('edgeLines')).toHaveLength(2);
  });

  it('does not ask again when Edges was switched off meanwhile', async () => {
    const { doc } = setup();
    doc.setView({ edges: false });
    cancelAll();
    await flush();
    expect(posts('edgeLines')).toHaveLength(1);
  });
});
