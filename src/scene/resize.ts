import * as THREE from 'three';
import { bakeMesh, type MeshData } from '../geometry/meshData';
import { recenter } from '../geometry/meshOps';
import type { SceneDocument, SceneObject } from './document';

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

/** What places an object: its shape and its position, turn and size. */
export interface Placement {
  data: MeshData;
  position: V3;
  quaternion: Q4;
  scale: V3;
}

const EPS = 1e-6;
const nearZeroOrOne = (v: number) => Math.abs(v) < EPS || Math.abs(Math.abs(v) - 1) < EPS;

/** True when the turn only swaps or flips the world axes (multiples of 90 degrees). */
export function isAxisAligned(quaternion: ArrayLike<number> | THREE.Quaternion): boolean {
  const q = quaternion instanceof THREE.Quaternion ? quaternion : new THREE.Quaternion(quaternion[0], quaternion[1], quaternion[2], quaternion[3]);
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
  for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) if (!nearZeroOrOne(m[i])) return false;
  return true;
}

/**
 * Stretch an object by factors along the WORLD axes, about a world point.
 * An object lined up with the axes (or a stretch that is the same everywhere)
 * only changes its position and size numbers. A turned object is stretched
 * along the world axes by changing its mesh: the shape is baked, centred
 * again, and the turn and size go back to neutral.
 */
export function stretchWorld(state: Placement, f: V3, anchor: V3): Placement {
  const position: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) position[k] = anchor[k] + (state.position[k] - anchor[k]) * f[k];
  const uniform = f[0] === f[1] && f[1] === f[2];
  if (uniform) {
    return { data: state.data, position, quaternion: [...state.quaternion], scale: state.scale.map((s) => s * f[0]) as V3 };
  }
  if (isAxisAligned(state.quaternion)) {
    const rot = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(...state.quaternion)).elements;
    const scale: V3 = [...state.scale];
    for (let a = 0; a < 3; a++) {
      // The object's own axis (column) that runs along world axis a.
      const k = [0, 1, 2].find((c) => Math.abs(rot[c * 4 + a]) > 0.5)!;
      scale[k] *= f[a];
    }
    return { data: state.data, position, quaternion: [...state.quaternion], scale };
  }
  const rs = new THREE.Matrix4()
    .makeRotationFromQuaternion(new THREE.Quaternion(...state.quaternion))
    .multiply(new THREE.Matrix4().makeScale(...state.scale));
  const stretched = new THREE.Matrix4().makeScale(...f).multiply(rs);
  const { mesh, center } = recenter(bakeMesh({ mesh: state.data, matrix: stretched.elements }));
  return {
    data: mesh,
    position: [position[0] + center[0], position[1] + center[1], position[2] + center[2]],
    quaternion: [0, 0, 0, 1],
    scale: [1, 1, 1],
  };
}

/** The matrix that stretches world points by f about the anchor (for previews). */
export function stretchMatrix(f: V3, anchor: V3): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(anchor[0], anchor[1], anchor[2])
    .multiply(new THREE.Matrix4().makeScale(f[0], f[1], f[2]))
    .multiply(new THREE.Matrix4().makeTranslation(-anchor[0], -anchor[1], -anchor[2]));
}

/**
 * After a stretch replaced an object's mesh (see stretchWorld), measurement points on it (kept in the
 * object's own coordinates) would jump: give each one the spot where the stretch puts its old world
 * position (the old position stretched by f about the anchor), in the new coordinates of the object.
 */
export function remapMeasurements(
  doc: Pick<SceneDocument, 'measurements' | 'setMeasurements'>,
  obj: SceneObject,
  before: Placement,
  after: Placement,
  f: V3,
  anchor: V3,
): void {
  if (!doc.measurements.some((m) => m.points.some((p) => p.objectId === obj.id))) return;
  const matrix = (p: Placement) => new THREE.Matrix4().compose(new THREE.Vector3(...p.position), new THREE.Quaternion(...p.quaternion), new THREE.Vector3(...p.scale));
  const oldWorld = matrix(before);
  const toLocal = matrix(after).invert();
  const stretch = stretchMatrix(f, anchor);
  doc.setMeasurements(doc.measurements.map((m) => (m.points.some((p) => p.objectId === obj.id)
    ? { ...m, points: m.points.map((p) => (p.objectId === obj.id ? { ...p, local: p.local.clone().applyMatrix4(oldWorld).applyMatrix4(stretch).applyMatrix4(toLocal) } : p)) }
    : m)));
}

/**
 * Stretch objects by per-axis factors along the world axes. The bottom of the
 * selection stays where it is and the middle of its footprint stays put.
 * A turned object gets its mesh changed (see stretchWorld). Used by the size
 * fields and by typing a measured distance.
 */
export function scaleObjects(doc: Pick<SceneDocument, 'worldBox' | 'setData' | 'measurements' | 'setMeasurements'>, objs: SceneObject[], f: THREE.Vector3): void {
  const box = doc.worldBox(objs);
  const anchor: V3 = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.min.z];
  for (const o of objs) {
    const m = o.mesh;
    const before: Placement = { data: o.data, position: m.position.toArray(), quaternion: m.quaternion.toArray() as Q4, scale: m.scale.toArray() };
    const r = stretchWorld(before, [f.x, f.y, f.z], anchor);
    if (r.data !== o.data) {
      doc.setData(o, r.data);
      remapMeasurements(doc, o, before, r, [f.x, f.y, f.z], anchor);
    }
    m.position.set(...r.position);
    m.quaternion.set(...r.quaternion);
    m.scale.set(...r.scale);
  }
}
