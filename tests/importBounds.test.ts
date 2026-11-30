// @vitest-environment happy-dom
// Importing a file as separate pieces: the bounds of all pieces together must not need one argument per piece.
import { describe, expect, it } from 'vitest';
import { combinedBounds } from '../src/app/fileActions';

describe('combinedBounds', () => {
  it('handles 200,000 pieces (Math.min(...all) overflows the call stack there)', () => {
    const n = 200_000;
    const boxes = Array.from({ length: n }, (_, i) => ({
      min: [i, -i, 5] as [number, number, number],
      max: [i + 1, -i + 1, 6 + (i === 777 ? 100 : 0)] as [number, number, number],
    }));
    expect(() => Math.min(...boxes.map((b) => b.min[0]))).toThrow(RangeError); // the old way
    const { min, max } = combinedBounds(boxes);
    expect(min).toEqual([0, -(n - 1), 5]);
    expect(max).toEqual([n, 1, 106]);
  });

  it('still works: a few boxes give the overall minimum and maximum', () => {
    const { min, max } = combinedBounds([
      { min: [0, 0, 0], max: [1, 1, 1] },
      { min: [-2, 3, 0.5], max: [0.5, 4, 9] },
    ]);
    expect(min).toEqual([-2, 0, 0]);
    expect(max).toEqual([1, 4, 9]);
  });
});
