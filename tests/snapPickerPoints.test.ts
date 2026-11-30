// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { MeshData } from '../src/geometry/meshData';
import { SceneDocument } from '../src/scene/document';
import type { Viewport } from '../src/scene/viewport';
import { SnapPicker } from '../src/ui/snapPicker';

function box(w: number, d: number, h: number): MeshData {
  const x = w / 2, y = d / 2, z = h / 2;
  const positions = new Float32Array([-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { positions, indices };
}

const W = 800, H = 600;

function setup() {
  const doc = new SceneDocument(new THREE.Group());
  const o = doc.add('Cube', box(20, 20, 20));
  o.mesh.position.set(30, 0, 10);
  o.mesh.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(45, W / H, 1, 5000);
  camera.position.set(60, -80, 160);
  camera.up.set(0, 0, 1);
  camera.lookAt(30, 0, 10);
  camera.updateMatrixWorld();
  const element = document.createElement('div');
  const viewport = {
    element,
    camera,
    width: W,
    height: H,
    invalidate() {},
    onFrame() {},
    project(p: THREE.Vector3) {
      const v = p.clone().project(camera);
      return new THREE.Vector2(((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H);
    },
    rayAt(x: number, y: number) {
      const r = new THREE.Raycaster();
      r.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), camera);
      return r;
    },
    hitsOn(r: THREE.Raycaster) {
      return r.intersectObjects(doc.objects.map((x) => x.mesh), false);
    },
  } as unknown as Viewport;
  const picker = new SnapPicker(viewport, doc);
  const screen = (p: THREE.Vector3) => (viewport as unknown as { project(p: THREE.Vector3): THREE.Vector2 }).project(p);
  return { doc, o, picker, screen };
}

describe('picking extra points (item 15)', () => {
  it('a point from extraPoints stays a world point: it is not read through the object under it', () => {
    const { picker, screen } = setup();
    const extra = new THREE.Vector3(22, 3, 20); // on the cube's top face
    picker.start({ onPick() {}, extraPoints: () => [extra] });
    const s = screen(extra);
    const picked = picker.pick(s.x, s.y);
    expect(picked?.snap).toBe('measure');
    expect(picked!.point.objectId).toBeUndefined();
    const world = picker.world(picked!.point)!;
    expect(world.distanceTo(extra)).toBeLessThan(1e-6);
  });

  it('still works: a normal snap on an object carries that object\'s id', () => {
    const { o, picker, screen } = setup();
    picker.start({ onPick() {} });
    const corner = screen(new THREE.Vector3(40, -10, 20));
    const onCorner = picker.pick(corner.x, corner.y);
    expect(onCorner?.snap).toBe('corner');
    expect(onCorner!.point.objectId).toBe(o.id);
    const face = screen(new THREE.Vector3(30, 0, 20));
    const onFace = picker.pick(face.x, face.y);
    expect(onFace?.snap).toBe('face');
    expect(onFace!.point.objectId).toBe(o.id);
    expect(picker.world(onFace!.point)!.distanceTo(new THREE.Vector3(30, 0, 20))).toBeLessThan(1e-4);
  });

  it('still works: an existing measurement point on an object keeps that object\'s id', () => {
    const { doc, o, picker, screen } = setup();
    doc.setMeasurements([{ kind: 'distance', points: [{ objectId: o.id, local: new THREE.Vector3(2, 3, 10) }, { local: new THREE.Vector3(0, 0, 0) }] }]);
    picker.start({ onPick() {} });
    const s = screen(new THREE.Vector3(32, 3, 20));
    const picked = picker.pick(s.x, s.y);
    expect(picked?.snap).toBe('measure');
    expect(picked!.point.objectId).toBe(o.id);
  });
});
