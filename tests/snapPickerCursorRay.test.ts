// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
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

/** Like the real viewport, rayAt returns ONE shared raycaster that every call moves. */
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
  const shared = new THREE.Raycaster();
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
      shared.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), camera);
      return shared;
    },
    hitsOn(r: THREE.Raycaster) {
      return r.intersectObjects(doc.objects.map((x) => x.mesh), false);
    },
  } as unknown as Viewport;
  const picker = new SnapPicker(viewport, doc);
  const screen = (p: THREE.Vector3) => (viewport as unknown as { project(p: THREE.Vector3): THREE.Vector2 }).project(p);
  const rayDirAt = (x: number, y: number) => {
    const r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), camera);
    return r.ray.direction.clone();
  };
  return { picker, screen, rayDirAt };
}

describe('near-miss snapping uses the cursor ray (item 1)', () => {
  it('the edge snap of a pick just outside the outline is made from the cursor ray, not a sampled one', () => {
    const { picker, screen, rayDirAt } = setup();
    picker.start({ onPick() {} });
    // A point a fifth along the top left edge (a silhouette edge from this camera), 3 px outside the outline.
    const a = screen(new THREE.Vector3(20, -10, 20)), b = screen(new THREE.Vector3(20, 10, 20));
    const edgeAt = a.clone().lerp(b, 0.2);
    const along = b.clone().sub(a).normalize();
    const side = new THREE.Vector2(-along.y, along.x);
    const misses = (c: THREE.Vector2) => picker['viewport'].hitsOn(picker['viewport'].rayAt(c.x, c.y)).length === 0;
    let cursor = edgeAt.clone().add(side.clone().multiplyScalar(3));
    if (!misses(cursor)) cursor = edgeAt.clone().add(side.clone().multiplyScalar(-3));
    expect(misses(cursor)).toBe(true); // the cursor ray itself misses: only the sampled rays around it hit
    const want = rayDirAt(cursor.x, cursor.y);

    const seen: THREE.Vector3[] = [];
    const real = (picker as unknown as { pickFrom: (...a: unknown[]) => unknown }).pickFrom.bind(picker);
    vi.spyOn(picker as unknown as { pickFrom: (...a: unknown[]) => unknown }, 'pickFrom').mockImplementation((...args) => {
      seen.push((args[1] as THREE.Raycaster).ray.direction.clone());
      return real(...args);
    });
    const picked = picker.pick(cursor.x, cursor.y);

    expect(seen.length).toBeGreaterThan(0);
    for (const d of seen) expect(d.distanceTo(want)).toBeLessThan(1e-9);
    // And the point found is the edge point nearest the cursor: it projects within a pixel of the edge's nearest point to the cursor.
    expect(picked?.snap).toBe('edge');
    const world = picker.world(picked!.point)!;
    const s = screen(world);
    const t = Math.min(1, Math.max(0, cursor.clone().sub(a).dot(along) / b.clone().sub(a).length()));
    const nearest = a.clone().add(along.clone().multiplyScalar(t * b.clone().sub(a).length()));
    expect(s.distanceTo(nearest)).toBeLessThan(1.5);
  });

  it('still works: a pick on the surface passes the cursor ray and snaps as before', () => {
    const { picker, screen, rayDirAt } = setup();
    picker.start({ onPick() {} });
    const corner = screen(new THREE.Vector3(40, -10, 20));
    const seen: THREE.Vector3[] = [];
    const real = (picker as unknown as { pickFrom: (...a: unknown[]) => unknown }).pickFrom.bind(picker);
    vi.spyOn(picker as unknown as { pickFrom: (...a: unknown[]) => unknown }, 'pickFrom').mockImplementation((...args) => {
      seen.push((args[1] as THREE.Raycaster).ray.direction.clone());
      return real(...args);
    });
    const onCorner = picker.pick(corner.x, corner.y);
    expect(onCorner?.snap).toBe('corner');
    expect(seen).toHaveLength(1);
    expect(seen[0].distanceTo(rayDirAt(corner.x, corner.y))).toBeLessThan(1e-9);
    const face = screen(new THREE.Vector3(30, 0, 20));
    expect(picker.pick(face.x, face.y)?.snap).toBe('face');
    // Empty space: nothing found.
    expect(picker.pick(5, 5)).toBeNull();
  });
});
