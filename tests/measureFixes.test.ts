// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { SceneDocument, type Measurement } from '../src/scene/document';
import { settings } from '../src/settings';
import type { Viewport } from '../src/scene/viewport';
import { MeasureTool } from '../src/ui/measureTool';
import { DistanceEditor } from '../src/ui/measureEdit';

function box(h = 1) {
  const positions = new Float32Array([-h, -h, -h, h, -h, -h, h, h, -h, -h, h, -h, -h, -h, h, h, -h, h, h, h, h, -h, h, h]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { positions, indices };
}

function makeTool() {
  document.body.innerHTML = '<div id="measure-panel"><button data-action="measure-clear"></button></div>';
  const element = document.createElement('div');
  document.body.append(element);
  const camera = new THREE.PerspectiveCamera(45, 4 / 3, 1, 5000);
  const vp = {
    element, scene: new THREE.Scene(), camera, width: 800, height: 600,
    beforeFrame: () => {}, onFrame: () => {}, invalidate() {}, hitsOn: () => [],
    palette: { dark: true }, renderer: { domElement: document.createElement('canvas') },
    orbit: { touches: { ONE: 0, TWO: 2 } },
    project: () => new THREE.Vector2(), projectChecked: () => new THREE.Vector2(),
  };
  const doc = new SceneDocument(new THREE.Group());
  const tool = new MeasureTool(vp as unknown as Viewport, doc, () => {});
  const place = (p: { objectId: number; local: THREE.Vector3 }) => (tool as any).place(p);
  const pending = () => (tool as any).pending as unknown[];
  return { doc, tool, place, pending };
}

const at = (objectId: number, x: number, y: number, z = 0) => ({ objectId, local: new THREE.Vector3(x, y, z) });

describe('A5: circle measuring after the object of a pending point is gone', () => {
  it('deleted object: the next point starts a fresh set, nothing throws', () => {
    const { doc, tool, place, pending } = makeTool();
    const a = doc.add('A', box());
    const b = doc.add('B', box());
    tool.setKind('circle');
    place(at(a.id, 1, 0, 0));
    place(at(a.id, 0, 1, 0));
    doc.transact(() => doc.remove([a]));
    expect(() => place(at(b.id, -1, 0, 0))).not.toThrow();
    expect(pending()).toHaveLength(1);
    // and the tool still works afterwards
    place(at(b.id, 0, -1, 0));
    place(at(b.id, 0, 1, 0));
    expect(doc.measurements).toHaveLength(1);
    expect(pending()).toHaveLength(0);
  });

  it('the pending points of a deleted object are dropped when the document changes', () => {
    const { doc, tool, place, pending } = makeTool();
    const a = doc.add('A', box());
    const b = doc.add('B', box());
    tool.setKind('circle');
    place(at(a.id, 1, 0, 0));
    place(at(b.id, 0, 1, 0));
    doc.transact(() => doc.remove([a]));
    expect(pending()).toHaveLength(1);
  });

  it('undo of the object creation: no throw, pending holds just the new point', () => {
    const { doc, tool, place, pending } = makeTool();
    const b = doc.add('B', box());
    const a = doc.transact(() => doc.add('A', box()));
    tool.setKind('circle');
    place(at(a.id, 1, 0, 0));
    place(at(a.id, 0, 1, 0));
    doc.undo();
    expect(doc.objects.some((o) => o.id === a.id)).toBe(false);
    expect(() => place(at(b.id, -1, 0, 0))).not.toThrow();
    expect(pending()).toHaveLength(1);
  });

  it('still works: three points on live objects make the circle; distance and angle unchanged', () => {
    const { doc, tool, place, pending } = makeTool();
    const a = doc.add('A', box());
    tool.setKind('circle');
    place(at(a.id, 1, 0, 0));
    place(at(a.id, 0, 1, 0));
    expect(pending()).toHaveLength(2);
    place(at(a.id, -1, 0, 0));
    expect(doc.measurements).toHaveLength(1);
    expect(doc.measurements[0].kind).toBe('circle');
    expect(doc.measurements[0].points).toHaveLength(3);
    tool.setKind('distance');
    place(at(a.id, 1, 0, 0));
    expect(pending()).toHaveLength(1);
    place(at(a.id, -1, 0, 0));
    expect(doc.measurements).toHaveLength(2);
    expect(doc.measurements[1].kind).toBe('distance');
    tool.setKind('angle');
    place(at(a.id, 1, 0, 0));
    place(at(a.id, 0, 0, 0));
    expect(pending()).toHaveLength(2);
    place(at(a.id, 0, 1, 0));
    expect(doc.measurements).toHaveLength(3);
    expect(doc.measurements[2].kind).toBe('angle');
  });
});

describe('B3: Enter on an unchanged measured value changes nothing', () => {
  const unit0 = settings.unit;
  afterEach(() => {
    settings.unit = unit0;
  });

  function setup(unit: 'mm' | 'in') {
    settings.unit = unit;
    document.body.innerHTML = '';
    const host = document.createElement('div');
    document.body.append(host);
    const doc = new SceneDocument(new THREE.Group());
    const o = doc.add('A', box(5)); // 10 mm wide
    const m: Measurement = { kind: 'distance', points: [at(o.id, -5, 0, 0), at(o.id, 5, 0, 0)] };
    doc.setMeasurements([m]);
    const world = (p: { objectId?: number; local: THREE.Vector3 }) => {
      o.mesh.updateMatrixWorld(true);
      return o.mesh.localToWorld(p.local.clone());
    };
    const editor = new DistanceEditor(host, doc, world, () => {});
    editor.open(m, { left: 0, top: 0, width: 0, height: 0 } as DOMRect);
    const input = host.querySelector('input')!;
    const enter = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    const width = () => {
      const bb = doc.worldBox([o]);
      return bb.max.x - bb.min.x;
    };
    return { doc, editor, input, enter, width };
  }

  for (const unit of ['in', 'mm'] as const) {
    it(`unit ${unit}: Enter without editing: no resize, no undo step`, () => {
      const { doc, editor, enter, width } = setup(unit);
      const version = doc.historyVersion;
      const undoable = doc.canUndo;
      enter();
      expect(width()).toBeCloseTo(10, 9);
      expect(doc.historyVersion).toBe(version);
      expect(doc.canUndo).toBe(undoable);
      expect(editor.active).toBe(false);
    });
  }

  it('still works: a typed different value resizes; the last digit counts as an edit', () => {
    const { doc, input, enter, width } = setup('in');
    input.value = '1';
    enter();
    expect(width()).toBeCloseTo(25.4, 6);
    expect(doc.canUndo).toBe(true);
  });

  it('still works: a value that only differs in the last digit applies', () => {
    const { doc, input, enter, width } = setup('mm');
    expect(input.value).toBe('10');
    const version = doc.historyVersion;
    input.value = '10.001';
    enter();
    expect(width()).toBeCloseTo(10.001, 6);
    expect(doc.historyVersion).not.toBe(version);
  });
});
