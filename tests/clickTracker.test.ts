// A click in the 3D view: pressed and released within 4 px, by one pointer, and not part of a pinch.
import { describe, expect, it } from 'vitest';
import { ClickTracker } from '../src/ui/clickTracker';

let nextId = 1;
const ptr = (type: 'mouse' | 'touch', first = true) => ({ pointerId: nextId++, pointerType: type, isPrimary: first });
type P = ReturnType<typeof ptr>;
const at = (p: P, x: number, y: number, button = 0) => ({ ...p, clientX: x, clientY: y, button });

describe('ClickTracker', () => {
  it('a press and release in the same place is a click', () => {
    const t = new ClickTracker();
    const m = ptr('mouse');
    t.down(at(m, 100, 100));
    expect(t.up(at(m, 100, 100))).toBe(true);
  });

  it('4 px away is still a click, 5 px is a drag', () => {
    const t = new ClickTracker();
    const m = ptr('mouse');
    t.down(at(m, 100, 100));
    expect(t.up(at(m, 104, 100))).toBe(true);
    t.down(at(m, 100, 100));
    expect(t.up(at(m, 105, 100))).toBe(false);
  });

  it('only the main button clicks', () => {
    const t = new ClickTracker();
    const m = ptr('mouse');
    t.down(at(m, 10, 10, 2));
    expect(t.up(at(m, 10, 10, 2))).toBe(false);
  });

  it('a release with no press on the view is not a click (no stale press from before)', () => {
    const t = new ClickTracker();
    const m = ptr('mouse');
    t.down(at(m, 10, 10));
    expect(t.up(at(m, 10, 10))).toBe(true);
    expect(t.up(at(m, 10, 10))).toBe(false);
  });

  it('a pinch is not a click: finger B pressed and lifted without moving, then A lifted', () => {
    const t = new ClickTracker();
    const a = ptr('touch', true), b = ptr('touch', false);
    t.down(at(a, 100, 100));
    t.down(at(b, 300, 300));
    expect(t.up(at(b, 301, 300))).toBe(false); // B held still: not a click
    expect(t.up(at(a, 100, 100))).toBe(false); // nor is A, though it did not move
  });

  it('A lifted first in a pinch is not a click either, and a later single tap works again', () => {
    const t = new ClickTracker();
    const a = ptr('touch', true), b = ptr('touch', false);
    t.down(at(a, 100, 100));
    t.down(at(b, 300, 300));
    expect(t.up(at(a, 100, 100))).toBe(false);
    expect(t.up(at(b, 300, 300))).toBe(false);
    const c = ptr('touch', true);
    t.down(at(c, 50, 50));
    expect(t.up(at(c, 50, 50))).toBe(true);
  });

  it('a single finger tap is a click, a single finger drag is not', () => {
    const t = new ClickTracker();
    const a = ptr('touch');
    t.down(at(a, 20, 20));
    expect(t.up(at(a, 21, 20))).toBe(true);
    t.down(at(a, 20, 20));
    expect(t.up(at(a, 60, 20))).toBe(false);
  });

  it('a cancelled touch leaves nothing behind: the next tap is a click', () => {
    const t = new ClickTracker();
    const a = ptr('touch', true), b = ptr('touch', false);
    t.down(at(a, 100, 100));
    t.down(at(b, 200, 200));
    t.cancel(at(a, 100, 100));
    t.cancel(at(b, 200, 200));
    const c = ptr('touch');
    t.down(at(c, 5, 5));
    expect(t.up(at(c, 5, 5))).toBe(true);
  });

  it('a touch that never got its up or cancel does not spoil later taps (a new first finger starts afresh)', () => {
    const t = new ClickTracker();
    t.down(at(ptr('touch', true), 1, 1)); // lost
    const c = ptr('touch', true);
    t.down(at(c, 5, 5));
    expect(t.up(at(c, 5, 5))).toBe(true);
  });

  it('a mouse click is not affected by touches elsewhere', () => {
    const t = new ClickTracker();
    const a = ptr('touch', true), b = ptr('touch', false), m = ptr('mouse');
    t.down(at(a, 100, 100));
    t.down(at(b, 200, 200));
    t.down(at(m, 10, 10));
    expect(t.up(at(m, 10, 10))).toBe(true);
  });
});
