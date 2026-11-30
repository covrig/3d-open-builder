// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { MeshData } from '../src/geometry/meshData';
import { SceneDocument, type Measurement, type SceneObject } from '../src/scene/document';
import { scaleObjects } from '../src/scene/resize';

/** A box w x d x h centred on the origin (12 triangles). */
function box(w: number, d: number, h: number): MeshData {
  const x = w / 2, y = d / 2, z = h / 2;
  const positions = new Float32Array([-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { positions, indices };
}

function setup(turnDeg: number) {
  const doc = new SceneDocument(new THREE.Group());
  const o = doc.add('Box', box(10, 20, 30));
  o.mesh.position.set(5, 7, 15);
  o.mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(turnDeg));
  o.mesh.updateMatrixWorld(true);
  const m: Measurement = {
    kind: 'distance',
    points: [
      { objectId: o.id, local: new THREE.Vector3(5, 10, 15) },
      { objectId: o.id, local: new THREE.Vector3(-5, -10, -15) },
    ],
  };
  doc.setMeasurements([m]);
  return { doc, o, m };
}

const world = (o: SceneObject, p: { local: THREE.Vector3 }) => {
  o.mesh.updateMatrixWorld(true);
  return o.mesh.localToWorld(p.local.clone());
};

describe('measurement points after a baked stretch (item 13)', () => {
  it('a turned object stretched per axis keeps its measurement points where the stretch puts them', () => {
    const { doc, o } = setup(30);
    const before = doc.measurements[0].points.map((p) => world(o, p));
    const box3 = doc.worldBox([o]);
    const anchor = new THREE.Vector3((box3.min.x + box3.max.x) / 2, (box3.min.y + box3.max.y) / 2, box3.min.z);
    const f = new THREE.Vector3(2, 1, 1);
    const dataBefore = o.data;
    scaleObjects(doc, [o], f);
    expect(o.data).not.toBe(dataBefore); // the mesh really was baked
    const after = doc.measurements[0].points.map((p) => world(o, p));
    before.forEach((w, i) => {
      const want = w.clone().sub(anchor).multiply(f).add(anchor);
      expect(after[i].x).toBeCloseTo(want.x, 3);
      expect(after[i].y).toBeCloseTo(want.y, 3);
      expect(after[i].z).toBeCloseTo(want.z, 3);
    });
  });

  it('points of other objects and ground points are left alone, and the old list is not changed in place', () => {
    const { doc, o } = setup(30);
    const other = doc.add('Other', box(5, 5, 5));
    const ground = new THREE.Vector3(1, 2, 3);
    const otherLocal = new THREE.Vector3(1, 1, 1);
    const old = doc.measurements[0];
    const oldFirst = old.points[0].local.clone();
    doc.setMeasurements([...doc.measurements, { kind: 'distance', points: [{ local: ground }, { objectId: other.id, local: otherLocal }] }]);
    scaleObjects(doc, [o], new THREE.Vector3(2, 1, 1));
    const m2 = doc.measurements[1];
    expect(m2.points[0].local.toArray()).toEqual(ground.toArray());
    expect(m2.points[1].local.toArray()).toEqual(otherLocal.toArray());
    expect(old.points[0].local.toArray()).toEqual(oldFirst.toArray()); // a snapshot taken before still holds the old points
  });

  it('is part of the same undo step: undo gives back the old shape and the old points', () => {
    const { doc, o } = setup(30);
    const before = doc.measurements[0].points.map((p) => p.local.toArray());
    doc.transact(() => scaleObjects(doc, [o], new THREE.Vector3(2, 1, 1)));
    expect(doc.measurements[0].points.map((p) => p.local.toArray())).not.toEqual(before);
    doc.undo();
    expect(doc.measurements[0].points.map((p) => p.local.toArray())).toEqual(before);
    expect(doc.canUndo).toBe(false);
  });

  it('still works: no mesh change (axis-aligned turn, or the same factor everywhere) keeps the points untouched', () => {
    for (const [turn, f] of [[90, new THREE.Vector3(2, 1, 1)], [30, new THREE.Vector3(2, 2, 2)]] as const) {
      const { doc, o, m } = setup(turn);
      const data = o.data;
      scaleObjects(doc, [o], f);
      expect(o.data).toBe(data);
      expect(doc.measurements[0]).toBe(m);
    }
  });
});
