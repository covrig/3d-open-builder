// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { collisionLimit } from '../src/scene/gizmo';

const X = 0, Y = 1;

function box(x0: number, x1: number, y0: number, y1: number, z0 = 0, z1 = 10): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
}

describe('collisionLimit', () => {
  it('stops a single box at the gap to another box', () => {
    // Moving face at x=10, other face at x=50: 40 mm of room
    expect(collisionLimit([box(0, 10, 0, 10)], [box(50, 60, 0, 10)], X, 100)).toBe(40);
    expect(collisionLimit([box(0, 10, 0, 10)], [box(50, 60, 0, 10)], X, 25)).toBe(25);
  });

  it('stops on the way back (negative delta) and keeps the sign', () => {
    // Other box's top face at x=10, moving box's low face at x=50: 40 mm of room
    expect(collisionLimit([box(50, 60, 0, 10)], [box(0, 10, 0, 10)], X, -100)).toBe(-40);
    expect(collisionLimit([box(50, 60, 0, 10)], [box(0, 10, 0, 10)], X, -25)).toBe(-25);
    // An object behind the direction of travel never limits
    expect(collisionLimit([box(50, 60, 0, 10)], [box(0, 10, 0, 10)], X, 100)).toBe(100);
  });

  it('does not limit when nothing is in the way', () => {
    expect(collisionLimit([box(0, 10, 0, 10)], [], X, 30)).toBe(30);
    expect(collisionLimit([box(0, 10, 0, 10)], [], Y, -30)).toBe(-30);
    expect(collisionLimit([], [box(50, 60, 0, 10)], X, 30)).toBe(30);
    // Another object beside the path (no overlap on the other axes) is no obstacle
    expect(collisionLimit([box(0, 10, 0, 10)], [box(50, 60, 20, 30)], X, 100)).toBe(100);
    // Touching on the other axes only is not overlap either
    expect(collisionLimit([box(0, 10, 0, 10)], [box(50, 60, 10, 20)], X, 100)).toBe(100);
  });

  it('ignores a box already overlapping at the start so they can be pulled apart', () => {
    const moving = box(0, 10, 0, 10);
    const overlapping = box(5, 15, 0, 10);
    expect(collisionLimit([moving], [overlapping], X, 20)).toBe(20);
    expect(collisionLimit([moving], [overlapping], X, -20)).toBe(-20);
  });

  it('uses the nearest of several obstacles', () => {
    const others = [box(80, 90, 0, 10), box(50, 60, 0, 10)];
    expect(collisionLimit([box(0, 10, 0, 10)], others, X, 100)).toBe(40);
  });

  it('group: no false stop for an object beside the gap between the members', () => {
    // A at x 0..10 and B at x 100..110, C at x 50..60 but y 20..30 (above both).
    // The group's outer box (x 0..110) would hit C after 10 mm; neither member does.
    const a = box(0, 10, 0, 10), b = box(100, 110, 0, 10);
    const c = box(50, 60, 20, 30);
    expect(collisionLimit([a, b], [c], Y, 30)).toBe(30);
    expect(collisionLimit([a, b], [c], Y, 100)).toBe(100);
    // For comparison: the single outer box does stop after 10 mm
    expect(collisionLimit([box(0, 110, 0, 10)], [c], Y, 30)).toBe(10);
  });

  it('group: an object between the members blocks the member that moves into it', () => {
    // C at x 50..60 lies between A (0..10) and B (100..110), all y 0..10.
    // The outer box contains C at the start, so it would ignore C; A hits C's face at x=50.
    const a = box(0, 10, 0, 10), b = box(100, 110, 0, 10);
    const c = box(50, 60, 0, 10);
    expect(collisionLimit([a, b], [c], X, 100)).toBe(40);
    // Dragging -X, B stops at C's far face x=60 (B's low face is at 100)
    expect(collisionLimit([a, b], [c], X, -100)).toBe(-40);
    // The single outer box ignores C completely (wrong)
    expect(collisionLimit([box(0, 110, 0, 10)], [c], X, 100)).toBe(100);
  });
});
