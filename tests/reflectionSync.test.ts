import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Reflection } from '../src/scene/reflection';

function setup() {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  root.add(mesh);
  const reflection = new Reflection(scene, root);
  reflection.set(true, 0.3, 60);
  const copyOf = () => (scene.children.find((c) => c !== root) as THREE.Group).children[0] as THREE.Mesh;
  return { mesh, reflection, copyOf };
}

describe('reflection copies (item 14)', () => {
  it('keeps a preview matrix set while matrixAutoUpdate is off, and the copy follows it', () => {
    const { mesh, reflection, copyOf } = setup();
    mesh.position.set(1, 1, 1);
    mesh.matrixAutoUpdate = false;
    const preview = new THREE.Matrix4().makeTranslation(5, 6, 7);
    mesh.matrix.copy(preview);
    reflection.sync();
    expect(mesh.matrix.equals(preview)).toBe(true);
    expect(copyOf().matrix.equals(preview)).toBe(true);
  });

  it('still works: an object with matrixAutoUpdate on gets its matrix updated from its position', () => {
    const { mesh, reflection, copyOf } = setup();
    mesh.position.set(3, 4, 5);
    reflection.sync();
    expect(mesh.matrix.elements[12]).toBe(3);
    expect(copyOf().matrix.equals(mesh.matrix)).toBe(true);
    mesh.position.set(8, 0, 0);
    reflection.sync();
    expect(copyOf().matrix.elements[12]).toBe(8);
  });
});
