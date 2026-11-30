import { describe, expect, it } from 'vitest';
import { edgeKeyFor } from '../src/geometry/cut';

describe('edgeKeyFor', () => {
  it('the old numeric key stops being exact above 2^21 vertices (why the helper exists)', () => {
    const old = (u: number, v: number) => u * 4294967296 + v;
    expect(old(2 ** 22, 0)).toBe(old(2 ** 22, 1));
  });

  it('stays a plain number, distinct per directed edge, for ordinary and 2^21-vertex meshes', () => {
    for (const count of [10, 100_000, 2 ** 21]) {
      const key = edgeKeyFor(count);
      const last = count - 1;
      expect(typeof key(3, 4)).toBe('number');
      expect(key(3, 4)).toBe(3 * 4294967296 + 4);
      const keys = new Set([key(0, 1), key(1, 0), key(last, last - 1), key(last - 1, last), key(last, 0), key(0, last)]);
      expect(keys.size).toBe(6);
    }
  });

  it('is exact above 2^21 vertices too', () => {
    const count = 2 ** 25;
    const key = edgeKeyFor(count);
    const last = count - 1;
    const pairs: [number, number][] = [[last, 0], [last, 1], [last - 1, 1], [1, last], [0, last], [2 ** 22, 0], [2 ** 22, 1], [2 ** 22 + 1, 0]];
    const keys = new Set(pairs.map(([u, v]) => key(u, v)));
    expect(keys.size).toBe(pairs.length);
    expect(key(5, 6)).toBe(key(5, 6));
    expect(key(5, 6)).not.toBe(key(6, 5));
  });
});
