import type { CrossSection, Manifold, ManifoldToplevel, Mat4 } from 'manifold-3d';
import type { Piece } from './cut';
import { toPiece, withCleanup } from './features';
import { flatFaceRegion } from './faceRegion';
import { bakeMesh, manifoldToMeshData, meshDataToManifold, type PlacedMesh } from './meshData';
import { shellsOf } from './meshCheck';
import type { V3 } from './edges';

export type TexturePattern = 'pyramids' | 'diamonds' | 'cones' | 'dots' | 'hexagons' | 'ribs' | 'waves' | 'scales' | 'dimples' | 'stipple';
export type TextureFaces = 'one' | 'outer';

export interface SurfaceTextureOptions {
  pattern: TexturePattern;
  /** Distance between the middles of neighbouring features, mm */
  cell: number;
  /** Space between neighbouring features at the base, mm */
  gap: number;
  /** How far the features stand out of the face (raised) or go into it (cut in), mm */
  depth: number;
  mode: 'raised' | 'cut';
  /** Turn of the pattern on the face, degrees */
  angle: number;
  /** Space left free along the edges of the face, mm */
  margin: number;
  faces: TextureFaces;
  /** The clicked point on the face and the face's outward direction (world) */
  point: V3;
  normal: V3;
}

/** What a printer can still make: the narrowest feature at its base or tip, the narrowest gap, the shallowest relief. */
export const TEXTURE_LIMITS = { minFeature: 0.8, minTip: 0.4, minGap: 0.4, minDepth: 0.3, maxDepth: 5, minWall: 0.8, maxTriangles: 200_000, maxTiles: 6000 };

/** The features start this far inside the object (raised) or stand out of it (cut in), so they join the surface with no coplanar faces. */
const OVERLAP = 0.2;
/** A face smaller than this many cells in area is left alone when several faces are textured. */
const MIN_FACE_CELLS = 4;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface Face {
  /** Outward direction and a point in the middle of the face */
  normal: V3;
  centre: V3;
  triangles: number[];
  area: number;
  /** A real flat face (its border has corners). Not flat: a coplanar patch whose border runs smoothly into neighbours, like the top of a softened cube or one facet of a cylinder. */
  flat: boolean;
}

/** Face frame: Z along the outward direction, X level on upright faces. */
function frameOf(normal: V3, origin: V3): { x: V3; y: V3; matrix: Mat4 } {
  const x = Math.abs(normal[2]) > 0.9 ? unit(sub([1, 0, 0], scaled(normal, normal[0]))) : unit(cross([0, 0, 1], normal));
  const y = cross(normal, x);
  return { x, y, matrix: [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, normal[0], normal[1], normal[2], 0, origin[0], origin[1], origin[2], 1] };
}
const scaled = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];

type WorldMesh = { positions: Float32Array; indices: Uint32Array };

/** The coplanar patch of faces that triangle `t` belongs to: its triangles, outward direction, area and a point well inside it. */
function faceOfTriangle(world: WorldMesh, t: number): Face {
  const P = world.positions, I = world.indices;
  const pt = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const triNormal = (u: number): { n: V3; area: number } => {
    const a = pt(I[u * 3]), b = pt(I[u * 3 + 1]), c = pt(I[u * 3 + 2]);
    const n = cross(sub(b, a), sub(c, a));
    const l = Math.hypot(n[0], n[1], n[2]);
    return { n: l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 1], area: l / 2 };
  };
  const region = flatFaceRegion(world, t);
  let area = 0, best = t, bestArea = -1;
  for (const r of region.triangles) {
    const a = triNormal(r).area;
    area += a;
    if (a > bestArea) { bestArea = a; best = r; }
  }
  const corners = [0, 1, 2].map((k) => pt(I[best * 3 + k]));
  // The middle of the biggest triangle: always on the face, even when the face is an L or has a hole in the middle.
  const inner: V3 = [0, 1, 2].map((k) => (corners[0][k] + corners[1][k] + corners[2][k]) / 3) as V3;
  return { normal: triNormal(best).n, centre: inner, triangles: [...region.triangles], area, flat: region.flat };
}

/** How wide a face is across its narrower direction (bounding box in the face's own plane), mm. A facet of a round surface is only a few mm wide. */
function narrow(world: WorldMesh, face: Face): number {
  const frame = frameOf(face.normal, face.centre);
  const P = world.positions, I = world.indices;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const t of face.triangles) {
    for (let k = 0; k < 3; k++) {
      const i = I[t * 3 + k] * 3;
      const w: V3 = [P[i] - face.centre[0], P[i + 1] - face.centre[1], P[i + 2] - face.centre[2]];
      const x = dot(w, frame.x), y = dot(w, frame.y);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  return Math.min(x1 - x0, y1 - y0);
}

/** The face that has this point on it (and faces this way). */
function faceAt(world: WorldMesh, point: V3, normal: V3): Face | undefined {
  const P = world.positions, I = world.indices;
  const pt = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const want = unit(normal);
  for (let t = 0; t < I.length / 3; t++) {
    const a = pt(I[t * 3]), b = pt(I[t * 3 + 1]), c = pt(I[t * 3 + 2]);
    const n = unit(cross(sub(b, a), sub(c, a)));
    if (dot(n, want) < 0.999 || Math.abs(dot(sub(point, a), n)) > 0.05) continue;
    // Is the point inside the triangle (in its plane)?
    const v0 = sub(c, a), v1 = sub(b, a), v2 = sub(point, a);
    const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1);
    const den = d00 * d11 - d01 * d01;
    if (Math.abs(den) < 1e-12) continue;
    const u = (d11 * d20 - d01 * d21) / den, v = (d00 * d21 - d01 * d20) / den;
    if (u < -1e-3 || v < -1e-3 || u + v > 1 + 1e-3) continue;
    return faceOfTriangle(world, t);
  }
  return undefined;
}

/** Is the direction out of this face free of the object (an outer face, not a hollow's wall)? */
function facesOut(solid: Manifold, face: { centre: V3; normal: V3 }, reach: number): boolean {
  const from: V3 = [face.centre[0] + face.normal[0] * 1e-3, face.centre[1] + face.normal[1] * 1e-3, face.centre[2] + face.normal[2] * 1e-3];
  const to: V3 = [from[0] + face.normal[0] * reach, from[1] + face.normal[1] * reach, from[2] + face.normal[2] * reach];
  return solid.rayCast(from, to).length === 0;
}

/** How thick the material is straight in from a point on a face (Infinity when the ray leaves nothing behind it). */
function wallBehind(solid: Manifold, face: { centre: V3; normal: V3 }, reach: number): number {
  const into: V3 = [-face.normal[0], -face.normal[1], -face.normal[2]];
  const from: V3 = [face.centre[0] + into[0] * 1e-3, face.centre[1] + into[1] * 1e-3, face.centre[2] + into[2] * 1e-3];
  const to: V3 = [from[0] + into[0] * reach, from[1] + into[1] * reach, from[2] + into[2] * reach];
  const hits = solid.rayCast(from, to).map((h) => Math.hypot(h.position[0] - from[0], h.position[1] - from[1], h.position[2] - from[2]));
  return hits.length === 0 ? Infinity : Math.min(...hits) + 1e-3;
}

type Keep = <M extends { delete(): void }>(m: M) => M;
/** A spot for a feature: its centre in the face plane and, for patterns with several sizes, which size. */
type Spot = [number, number, number?];

/** Patterns whose rows are staggered by half a step (the others sit in plain columns). */
const STAGGERED: ReadonlySet<TexturePattern> = new Set<TexturePattern>(['dots', 'hexagons', 'cones', 'dimples', 'diamonds', 'scales']);
/** Patterns that are one long bar per cell, running the whole length of the face. */
const isBar = (p: TexturePattern) => p === 'ribs' || p === 'waves';
/** The patterns added after the first four. On a round wall they never come closer than the cell (the column count is rounded down). */
const isNewer = (p: TexturePattern) => p !== 'pyramids' && p !== 'dots' && p !== 'ribs' && p !== 'hexagons';

/** Diamonds are taller than wide by this much. */
const DIAMOND_RATIO = 1.6;
/** Diagonals of the rhombus that tiles the plane edge to edge with its sides `cell` apart (a staggered lattice, centres at (i w, j h) and ((i + 1/2) w, (j + 1/2) h)). */
function diamondDims(cell: number): { w: number; h: number } {
  const q = Math.sqrt(1 + DIAMOND_RATIO * DIAMOND_RATIO);
  return { w: (cell * q) / DIAMOND_RATIO, h: cell * q };
}

/** Distance between the middles of neighbouring features along a row, and the distance between rows. */
const pitchX = (o: SurfaceTextureOptions) => (o.pattern === 'diamonds' ? diamondDims(o.cell).w : o.cell);
function rowPitchOf(o: SurfaceTextureOptions): number {
  switch (o.pattern) {
    case 'dots': case 'hexagons': case 'cones': case 'dimples': return o.cell * (Math.sqrt(3) / 2);
    case 'diamonds': return diamondDims(o.cell).h / 2;
    case 'scales': return (o.cell - o.gap) / 2 + o.gap;
    default: return o.cell;
  }
}

/**
 * The wave: a sine of wavelength 3 cells and amplitude a quarter cell, and the width of the ribbon that follows it.
 * The ribbon is made narrower than the cell minus the gap where the line is slanted, so the space between neighbouring
 * waves (measured square to them) is at least the gap everywhere. If that leaves it too thin, the amplitude is reduced.
 */
function waveDims(o: SurfaceTextureOptions): { amp: number; lambda: number; width: number } {
  const b = o.cell - o.gap;
  const lambda = 3 * o.cell;
  const N = 240;
  for (let step = 0; step <= 8; step++) {
    const amp = (o.cell / 4) * (1 - step / 8);
    let width = b;
    if (amp > 0) {
      let nearest = Infinity;
      const xs = (y: number) => amp * Math.sin((2 * Math.PI * y) / lambda);
      for (let i = 0; i < N; i++) {
        const y = (i * lambda) / N, x = xs(y);
        for (let j = 0; j < 3 * N; j++) {
          const y2 = -lambda + (j * lambda) / N;
          nearest = Math.min(nearest, Math.hypot(o.cell + xs(y2) - x, y2 - y));
        }
      }
      width = Math.min(b, nearest - o.gap);
    }
    if (width >= Math.min(b, TEXTURE_LIMITS.minFeature) - 1e-9) return { amp, lambda, width };
  }
  return { amp: 0, lambda, width: b };
}

/** Scales: each is a half ring (a "U") of outer radius b / 2; the rows lie `gap` clear of each other, each row between the scales of the next. */
function scaleDims(o: SurfaceTextureOptions): { outer: number; ridge: number } {
  const b = o.cell - o.gap;
  return { outer: b / 2, ridge: Math.min(b / 2, Math.max(TEXTURE_LIMITS.minFeature, b / 4)) };
}

/** Stipple: three sizes of dot, as a share of b. */
const STIPPLE_SIZES = [0.6, 0.8, 1];
const stippleDiameter = (o: SurfaceTextureOptions, cls: number) => {
  const b = o.cell - o.gap;
  return Math.min(b, Math.max(STIPPLE_SIZES[cls] * b, TEXTURE_LIMITS.minFeature));
};
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * The dot of the grid place (i, j): its size class and how far it sits off the middle of its place. It stays inside the
 * square of side b round the middle, and neighbouring squares are a gap apart, so no two dots can touch. The seed comes only
 * from the options (cell and gap) and the place, so the same options always give the same dots.
 */
function stippleDot(o: SurfaceTextureOptions, i: number, j: number): { dx: number; dy: number; cls: number } {
  const seed = Math.imul(Math.round(o.cell * 1000), 0x9e3779b1) ^ Math.imul(Math.round(o.gap * 1000), 0x85ebca6b) ^ Math.imul(i, 0xc2b2ae35) ^ Math.imul(j, 0x27d4eb2f);
  const rnd = mulberry32(seed);
  rnd();
  const cls = Math.min(2, Math.floor(rnd() * 3));
  const room = (o.cell - o.gap - stippleDiameter(o, cls)) / 2;
  return { cls, dx: (rnd() * 2 - 1) * room, dy: (rnd() * 2 - 1) * room };
}

/** A round post on z = 0 (radius `baseR` there), starting `overlap` below it and narrowing at 45 degrees up to the tip (never thinner than minTip). */
function post(wasm: ManifoldToplevel, keep: Keep, baseR: number, o: SurfaceTextureOptions, overlap: number, segments: number, turn = 0): Manifold {
  const R = baseR + overlap;
  const k = Math.max(TEXTURE_LIMITS.minTip / 2, baseR - o.depth) / R;
  let disc = keep(wasm.CrossSection.circle(R, segments));
  if (turn) disc = keep(disc.rotate(turn));
  return keep(keep(wasm.Manifold.extrude(disc, o.depth + overlap, 0, 0, [k, k])).translate(0, 0, -overlap));
}

/** A post carried along a path: the hull of each neighbouring pair, joined. Its flanks stay at 45 degrees all along. */
function sweep(wasm: ManifoldToplevel, keep: Keep, path: [number, number][], p: Manifold): Manifold {
  const posts = path.map(([x, y]) => keep(p.translate(x, y, 0)));
  const parts: Manifold[] = [];
  for (let i = 0; i + 1 < posts.length; i++) parts.push(keep(wasm.Manifold.hull([posts[i], posts[i + 1]])));
  return keep(wasm.Manifold.union(parts));
}

/** The bowl of a dimple as a profile (radius, height): a wall at 45 degrees from the rim blended into a round floor, so no part is steeper. */
function dimpleProfile(a: number, depth: number, overlap: number): [number, number][] {
  const t = Math.tan(Math.PI / 8);
  let wall = 0, rho = a, hc = depth;
  if (depth > t * a) {
    wall = (depth - t * a) / (1 - t);
    rho = a - wall;
    hc = t * rho;
  }
  const Rs = (rho * rho + hc * hc) / (2 * hc);
  const zc = depth - Rs;
  const pts: [number, number][] = [[0, -overlap]];
  if (wall > 0) pts.push([a + overlap, -overlap], [a, 0], [rho, wall]);
  else pts.push([Math.sqrt(Math.max(0, Rs * Rs - (-overlap - zc) ** 2)), -overlap], [a, 0]);
  const psi0 = Math.asin(Math.min(1, rho / Rs));
  const steps = 6;
  for (let s = 1; s <= steps; s++) {
    const psi = psi0 * (1 - s / steps);
    pts.push([Rs * Math.sin(psi), zc + Rs * Math.cos(psi)]);
  }
  return pts;
}

/** Triangles of a tile above the surface: what it adds once the part below, inside the object, has been merged away. */
const above = (keep: Keep, tile: Manifold) => keep(tile.trimByPlane([0, 0, 1], 0)).numTri();

/** The turn of the pattern, and the turn upside down of a cut-in feature, applied to a tile. */
function orientTile(keep: Keep, o: SurfaceTextureOptions, m: Manifold): Manifold {
  const upright = o.mode === 'cut' ? keep(m.rotate([180, 0, 0])) : m;
  return o.angle % 360 === 0 ? upright : keep(upright.rotate(0, 0, o.angle));
}

/** One feature, standing on z = 0 (base), reaching up `depth`, wider at the bottom (it starts OVERLAP below z = 0) and narrowing at 45 degrees. Stipple also gives its three sizes in `variants`. */
function tileOf(wasm: ManifoldToplevel, keep: Keep, o: SurfaceTextureOptions, length: number, overlap = OVERLAP): { tile: Manifold; triangles: number; variants?: Manifold[] } {
  const { Manifold, CrossSection } = wasm;
  const b = o.cell - o.gap;
  const height = o.depth + overlap;
  let bottom = b + 2 * overlap;
  let top = Math.max(TEXTURE_LIMITS.minTip, b - 2 * o.depth);
  let shape: CrossSection;
  let triangles: number;
  switch (o.pattern) {
    case 'pyramids':
      shape = keep(CrossSection.square([bottom, bottom], true));
      triangles = 12;
      break;
    case 'diamonds': {
      // A rhombus whose sides are all b / 2 from its middle, so it narrows at 45 degrees on every side.
      const { w, h } = diamondDims(o.cell);
      const f = bottom / o.cell;
      shape = keep(new CrossSection([[[(f * w) / 2, 0], [0, (f * h) / 2], [(-f * w) / 2, 0], [0, (-f * h) / 2]]], 'NonZero'));
      triangles = 12;
      break;
    }
    case 'cones': {
      // The 45 degree cone from a base of 2 * depth + minTip to a tip of minTip; a wider cell leaves room round it.
      const base = Math.min(b, 2 * o.depth + TEXTURE_LIMITS.minTip);
      bottom = base + 2 * overlap;
      top = TEXTURE_LIMITS.minTip;
      shape = keep(CrossSection.circle(bottom / 2, 16));
      triangles = 16 * 2 + 14 * 2;
      break;
    }
    case 'dots':
      shape = keep(CrossSection.circle(bottom / 2, 16));
      triangles = 16 * 2 + 14 * 2;
      break;
    case 'hexagons':
      // Flat sides facing the neighbours: b is the distance across the flats.
      shape = keep(keep(CrossSection.circle(bottom / Math.sqrt(3), 6)).rotate(30));
      triangles = 20;
      break;
    case 'ribs':
      shape = keep(CrossSection.square([bottom, length], true));
      triangles = 12;
      break;
    case 'waves': {
      // A bar along the face (like a rib) whose middle line is a sine: the swept post, cut off square at the ends.
      const { amp, lambda, width } = waveDims(o);
      const R = width / 2 + overlap;
      const half = length / 2 + R;
      const n = Math.max(2, Math.ceil((2 * half) / (lambda / 12)));
      const path: [number, number][] = [];
      for (let i = 0; i <= n; i++) {
        const y = -half + (2 * half * i) / n;
        path.push([amp * Math.sin((2 * Math.PI * y) / lambda), y]);
      }
      const bar = sweep(wasm, keep, path, post(wasm, keep, width / 2, o, overlap, 12));
      const box = keep(Manifold.cube([2 * (amp + R) + 2, length, 2 * height + 2], true));
      const tile = keep(bar.intersect(box));
      return { tile, triangles: above(keep, tile) };
    }
    case 'scales': {
      // A half ring (a U) swept from a post along the arc, with round tapered ends that stop at the middle line of the ring
      // (so no end is a square wall); its middle is the middle of its box.
      const { outer, ridge } = scaleDims(o);
      const mid = outer - ridge / 2;
      const end = Math.min(0.6, Math.asin(Math.min(1, ridge / 2 / mid)));
      const path: [number, number][] = [];
      const n = 10;
      for (let i = 0; i <= n; i++) {
        const phi = Math.PI + end + ((Math.PI - 2 * end) * i) / n;
        path.push([mid * Math.cos(phi), mid * Math.sin(phi)]);
      }
      let tile = keep(sweep(wasm, keep, path, post(wasm, keep, ridge / 2, o, overlap, 10, 18)).translate(0, outer / 2, 0));
      // A cut-in tile is turned over by the caller; mirror it first so the scales still stand as U's.
      if (o.mode === 'cut') tile = keep(tile.mirror([0, 1, 0]));
      return { tile, triangles: above(keep, tile) };
    }
    case 'dimples': {
      const bowl = keep(new CrossSection([dimpleProfile(b / 2, o.depth, overlap)], 'NonZero'));
      const tile = keep(Manifold.revolve(bowl, 16));
      return { tile, triangles: above(keep, tile) };
    }
    case 'stipple': {
      const variants = STIPPLE_SIZES.map((_, cls) => post(wasm, keep, stippleDiameter(o, cls) / 2, o, overlap, 16));
      return { tile: variants[2], triangles: 16 * 2 + 14 * 2, variants };
    }
  }
  const k = top / bottom;
  // (Always a pair: Manifold's extrude takes a lone number wrongly, giving a different taper.)
  const scale: [number, number] = o.pattern === 'ribs' ? [k, 1] : [k, k];
  return { tile: keep(keep(Manifold.extrude(shape, height, 0, 0, scale)).translate(0, 0, -overlap)), triangles };
}

/** How many candidate positions `layout` may go through for one face before it gives up (far beyond any face that fits the tile limit). */
const MAX_LAYOUT_CANDIDATES = 20_000_000;
/** Counts the feature centres `layout` has built (kept ones only), so a test can see an over-limit face stops early. */
export const layoutStats = { built: 0 };

/**
 * Centres of the features over a rectangle (|x| <= half[0], |y| <= half[1], before the pattern's turn).
 * `place` turns a centre into the spot to keep, or nothing to skip it. The walk stops as soon as more
 * than `max` spots are kept (or the candidate limit is reached), with `over` set: the caller refuses then.
 */
function layout(o: SurfaceTextureOptions, half: [number, number], place: (x: number, y: number, cls?: number) => Spot | undefined, max: number): { spots: Spot[]; over: boolean } {
  const s = o.cell;
  const out: Spot[] = [];
  let candidates = 0;
  let over = false;
  /** True when the walk must stop. */
  const add = (x: number, y: number, cls?: number): boolean => {
    if (++candidates > MAX_LAYOUT_CANDIDATES) return (over = true);
    const spot = place(x, y, cls);
    if (!spot) return false;
    out.push(spot);
    layoutStats.built++;
    return (over = out.length > max);
  };
  if (isBar(o.pattern)) {
    for (let x = -Math.floor(half[0] / s) * s; x <= half[0] + 1e-9; x += s) if (add(x, 0)) break;
    return { spots: out, over };
  }
  if (o.pattern === 'pyramids') {
    for (let i = -Math.floor(half[0] / s); i * s <= half[0]; i++) for (let j = -Math.floor(half[1] / s); j * s <= half[1]; j++) if (add(i * s, j * s)) return { spots: out, over };
    return { spots: out, over };
  }
  if (o.pattern === 'stipple') {
    for (let i = -Math.floor(half[0] / s); i * s <= half[0]; i++) {
      for (let j = -Math.floor(half[1] / s); j * s <= half[1]; j++) {
        const d = stippleDot(o, i, j);
        if (add(i * s + d.dx, j * s + d.dy, d.cls)) return { spots: out, over };
      }
    }
    return { spots: out, over };
  }
  // Staggered rows (hexagonal packing for dots, hexagons, cones and dimples): every other row shifted by half a step.
  const sx = pitchX(o);
  const rowH = o.pattern === 'diamonds' || o.pattern === 'scales' ? rowPitchOf(o) : (s * Math.sqrt(3)) / 2;
  for (let j = -Math.floor(half[1] / rowH); j * rowH <= half[1]; j++) {
    const shift = Math.abs(j) % 2 === 1 ? sx / 2 : 0;
    for (let i = -Math.floor(half[0] / sx) - 1; i * sx + shift <= half[0]; i++) {
      const x = i * sx + shift;
      if (x >= -half[0] && add(x, j * rowH)) return { spots: out, over };
    }
  }
  return { spots: out, over };
}

/** The face's outline in its own plane (every triangle added together), as a cross-section. */
function outlineOf(wasm: ManifoldToplevel, world: WorldMesh, face: Face, frame: { x: V3; y: V3 }, origin: V3): CrossSection {
  const P = world.positions, I = world.indices;
  const polygons: [number, number][][] = [];
  for (const t of face.triangles) {
    const pts = [0, 1, 2].map((k) => {
      const w: V3 = [P[I[t * 3 + k] * 3] - origin[0], P[I[t * 3 + k] * 3 + 1] - origin[1], P[I[t * 3 + k] * 3 + 2] - origin[2]];
      return [dot(w, frame.x), dot(w, frame.y)] as [number, number];
    });
    const area = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1]);
    if (Math.abs(area) < 1e-12) continue;
    polygons.push(area > 0 ? pts : [pts[0], pts[2], pts[1]]);
  }
  return new wasm.CrossSection(polygons, 'NonZero');
}

// --- Round walls (cylinders and tubes) ----------------------------------------------

/** A complete, closed cylinder wall: the axis, the circle, and how far along the axis it runs. */
interface Wall {
  /** Axis direction (unit) and two unit vectors across it, with u x w = axis */
  axis: V3;
  u: V3;
  w: V3;
  /** The point of the axis at axial position 0 (a position is the dot product with the axis) */
  origin: V3;
  radius: number;
  vMin: number;
  vMax: number;
  triangles: number[];
  area: number;
  /** A point exactly on the wall and the outward direction there (for the checks that look out of or into it) */
  sample: { centre: V3; normal: V3 };
}

/** Triangle normals and which triangles share each edge, worked out once per mesh. */
interface MeshInfo { normals: Float64Array; edgeTris: Map<number, number[]> }
const infoCache = new WeakMap<WorldMesh, MeshInfo>();
function infoOf(world: WorldMesh): MeshInfo {
  let info = infoCache.get(world);
  if (info) return info;
  const P = world.positions, I = world.indices;
  const T = I.length / 3;
  const normals = new Float64Array(T * 3);
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < T; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const n = cross([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    normals[t * 3] = n[0] / l; normals[t * 3 + 1] = n[1] / l; normals[t * 3 + 2] = n[2] / l;
    for (let k = 0; k < 3; k++) {
      const u = I[t * 3 + k], v = I[t * 3 + ((k + 1) % 3)];
      const key = u < v ? u * 67108864 + v : v * 67108864 + u;
      const list = edgeTris.get(key);
      if (list) list.push(t);
      else edgeTris.set(key, [t]);
    }
  }
  info = { normals, edgeTris };
  infoCache.set(world, info);
  return info;
}

/** How far a wall's triangle normals may stray from square to the axis, how far its points may lie off the circle, and how much its area may differ from the ring's perimeter times its length. */
const WALL_NORMAL_TOL = 0.02;
const WALL_RADIUS_TOL = 0.01;
const WALL_AREA_TOL = 0.005;
const MIN_WALL_TRIANGLES = 12;

/**
 * The complete cylinder wall that triangle `t` belongs to, or undefined. The axis
 * is one of the triangle's edges (a facet of a cylinder has an edge along it);
 * the wall is every triangle reachable from it whose normal is square to that
 * axis (the end caps and the fillets of a softened cylinder are not), and it
 * counts only when all its points lie on one circle and it closes all the way
 * round with no openings: its area is the ring's perimeter times its length.
 */
function cylinderWallAt(world: WorldMesh, t: number): Wall | undefined {
  const P = world.positions, I = world.indices;
  const { normals, edgeTris } = infoOf(world);
  const pt = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const normalOf = (tri: number): V3 => [normals[tri * 3], normals[tri * 3 + 1], normals[tri * 3 + 2]];
  // Where this facet meets the next one lies along the axis: the line the two planes share. (The triangle's own edges
  // may all run slantwise when the wall was cut up irregularly by an earlier operation, so they come second.)
  const axes: V3[] = [];
  for (let e = 0; e < 3; e++) {
    const u = I[t * 3 + e], v = I[t * 3 + ((e + 1) % 3)];
    for (const nb of edgeTris.get(u < v ? u * 67108864 + v : v * 67108864 + u) ?? []) {
      if (nb === t) continue;
      const c = cross(normalOf(t), normalOf(nb));
      if (Math.hypot(c[0], c[1], c[2]) > 1e-4) axes.push(unit(c));
    }
  }
  for (let e = 0; e < 3; e++) axes.push(unit(sub(pt(I[t * 3 + ((e + 1) % 3)]), pt(I[t * 3 + e]))));
  for (const axis of axes) {
    const square = (tri: number) => Math.abs(normals[tri * 3] * axis[0] + normals[tri * 3 + 1] * axis[1] + normals[tri * 3 + 2] * axis[2]) < WALL_NORMAL_TOL;
    if (!square(t)) continue;
    const seen = new Set([t]);
    const queue = [t];
    while (queue.length) {
      const c = queue.pop()!;
      for (let k = 0; k < 3; k++) {
        const u = I[c * 3 + k], v = I[c * 3 + ((k + 1) % 3)];
        for (const nb of edgeTris.get(u < v ? u * 67108864 + v : v * 67108864 + u) ?? []) {
          if (seen.has(nb) || !square(nb)) continue;
          seen.add(nb);
          queue.push(nb);
        }
      }
    }
    if (seen.size < MIN_WALL_TRIANGLES) continue;
    const wall = fitWall(world, [...seen], axis);
    if (wall) return wall;
  }
  return undefined;
}

function fitWall(world: WorldMesh, triangles: number[], axis: V3): Wall | undefined {
  const P = world.positions, I = world.indices;
  const helper: V3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = unit(cross(helper, axis));
  const w = cross(axis, u);
  const ids = new Set<number>();
  for (const t of triangles) for (let k = 0; k < 3; k++) ids.add(I[t * 3 + k]);
  const pts = [...ids].map((i) => {
    const p: V3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    return { x: dot(p, u), y: dot(p, w), z: dot(p, axis) };
  });
  // The circle through the points (least squares on x^2 + y^2 = A x + B y + C).
  let sxx = 0, sxy = 0, sx = 0, syy = 0, sy = 0, n = 0, rx = 0, ry = 0, r1 = 0;
  for (const p of pts) {
    const q = p.x * p.x + p.y * p.y;
    sxx += p.x * p.x; sxy += p.x * p.y; sx += p.x; syy += p.y * p.y; sy += p.y; n++;
    rx += q * p.x; ry += q * p.y; r1 += q;
  }
  const det3 = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const D = det3(M);
  if (Math.abs(D) < 1e-9) return undefined;
  const rhs = [rx, ry, r1];
  const solve = (k: number) => det3(M.map((row, i) => row.map((v, j) => (j === k ? rhs[i] : v)))) / D;
  const a = solve(0) / 2, b = solve(1) / 2, c = solve(2);
  const radius = Math.sqrt(c + a * a + b * b);
  if (!(radius > 0) || pts.some((p) => Math.abs(Math.hypot(p.x - a, p.y - b) - radius) > WALL_RADIUS_TOL * radius + 1e-4)) return undefined;
  const vMin = Math.min(...pts.map((p) => p.z)), vMax = Math.max(...pts.map((p) => p.z));
  const length = vMax - vMin;
  if (!(length > 1e-3)) return undefined;
  // The ring of points at one end: it must run all the way round, and its perimeter times the length is the wall's area.
  const ring = pts.filter((p) => Math.abs(p.z - vMin) < 1e-3).map((p) => Math.atan2(p.y - b, p.x - a)).sort((m, k) => m - k);
  if (ring.length < 5) return undefined;
  let perimeter = 0, widest = 0;
  for (let i = 0; i < ring.length; i++) {
    const next = i + 1 < ring.length ? ring[i + 1] : ring[0] + 2 * Math.PI;
    widest = Math.max(widest, next - ring[i]);
    perimeter += 2 * radius * Math.sin((next - ring[i]) / 2);
  }
  if (widest > 1.2) return undefined; // only part of the way round
  let area = 0;
  for (const t of triangles) {
    const A = [0, 1, 2].map((k) => [P[I[t * 3 + k] * 3], P[I[t * 3 + k] * 3 + 1], P[I[t * 3 + k] * 3 + 2]] as V3);
    const cr = cross(sub(A[1], A[0]), sub(A[2], A[0]));
    area += Math.hypot(cr[0], cr[1], cr[2]) / 2;
  }
  if (Math.abs(area - perimeter * length) > WALL_AREA_TOL * perimeter * length) return undefined; // openings, or a step in its length
  // Facing out, away from the axis (the bore of a tube faces in).
  const t0 = triangles[0];
  const here: V3 = [0, 1, 2].map((k) => ([0, 1, 2].reduce((s, j) => s + P[I[t0 * 3 + j] * 3 + k], 0)) / 3) as V3;
  const nrm = infoOf(world).normals;
  const n0: V3 = [nrm[t0 * 3], nrm[t0 * 3 + 1], nrm[t0 * 3 + 2]];
  if ((dot(here, u) - a) * dot(n0, u) + (dot(here, w) - b) * dot(n0, w) <= 0) return undefined;
  return { axis, u, w, origin: [a * u[0] + b * w[0], a * u[1] + b * w[1], a * u[2] + b * w[2]], radius, vMin, vMax, triangles, area, sample: { centre: here, normal: n0 } };
}

/** A point exactly on the wall and the outward direction there. */
function wallMiddle(wall: Wall): { centre: V3; normal: V3 } {
  return wall.sample;
}

/** The features over a whole wall, stood on it round the circle (the cell is adjusted so the pattern closes). */
function wallFeatures(
  wasm: ManifoldToplevel,
  keep: <M extends { delete(): void }>(m: M) => M,
  o: SurfaceTextureOptions,
  wall: Wall,
  count: (tiles: number, triangles: number) => void,
): Manifold[] {
  const b = o.cell - o.gap;
  const r = wall.radius;
  // (The newer patterns round the column count down, so the features are never closer than the cell.)
  const columns = isNewer(o.pattern) ? Math.floor((2 * Math.PI * r) / pitchX(o)) : Math.round((2 * Math.PI * r) / o.cell);
  if (columns < 4) throw new Error('The cylinder is too thin for this pattern. Use a smaller cell.');
  const along = rowPitchOf(o);
  const bars = isBar(o.pattern);
  // How far a feature reaches along the axis from its middle, and how wide it is across it.
  const reachY = o.pattern === 'diamonds' ? ((diamondDims(o.cell).h / 2) * b) / o.cell : o.pattern === 'scales' ? b / 4 : b / 2;
  const across = o.pattern === 'diamonds' ? (diamondDims(o.cell).w * b) / o.cell : o.pattern === 'waves' ? b + waveDims(o).amp * 2 : b;
  const half = (wall.vMax - wall.vMin) / 2 - o.margin - (bars ? 0 : reachY);
  const band = wall.vMax - wall.vMin - 2 * o.margin;
  if (half < 0 || (bars && band < o.cell)) throw new Error('The margin leaves no room on this wall. Use a smaller margin.');
  const mid = (wall.vMin + wall.vMax) / 2;
  const reachRows = Math.floor(half / along);
  const rows = bars ? [0] : Array.from({ length: 2 * reachRows + 1 }, (_, i) => i - reachRows);
  // Along a curve the flat base of a feature lifts off the surface by about b^2 / 8r at its corners: start it deeper in.
  const overlap = Math.max(OVERLAP, (across * across) / (8 * r) + 0.1);
  const { tile, triangles: perTile, variants } = tileOf(wasm, keep, o, band, overlap);
  const total = rows.length * columns;
  count(total, total * perTile);
  if (total > TEXTURE_LIMITS.maxTiles || total * perTile > TEXTURE_LIMITS.maxTriangles) {
    throw new Error(`This pattern would have ${total.toLocaleString()} features: use a larger cell, or texture one face.`);
  }
  const orientedAll = (variants ?? [tile]).map((m) => orientTile(keep, o, m));
  const copies: Manifold[] = [];
  const step = (2 * Math.PI) / columns;
  for (const j of rows) {
    const shift = STAGGERED.has(o.pattern) && Math.abs(j) % 2 === 1 ? step / 2 : 0;
    for (let i = 0; i < columns; i++) {
      const dot = o.pattern === 'stipple' ? stippleDot(o, i, j) : undefined;
      const theta = i * step + shift + (dot ? dot.dx / r : 0);
      const c = Math.cos(theta), s = Math.sin(theta);
      const nrm: V3 = [0, 1, 2].map((k) => c * wall.u[k] + s * wall.w[k]) as V3;
      const tan: V3 = [0, 1, 2].map((k) => -s * wall.u[k] + c * wall.w[k]) as V3;
      const v = mid + j * along + (dot ? dot.dy : 0);
      const at: V3 = [0, 1, 2].map((k) => wall.origin[k] + r * nrm[k] + v * wall.axis[k]) as V3;
      const oriented = orientedAll[dot ? dot.cls : orientedAll.length - 1];
      copies.push(keep(oriented.transform([tan[0], tan[1], tan[2], 0, wall.axis[0], wall.axis[1], wall.axis[2], 0, nrm[0], nrm[1], nrm[2], 0, at[0], at[1], at[2], 1])));
    }
  }
  return copies;
}

function check(o: SurfaceTextureOptions): void {
  const L = TEXTURE_LIMITS;
  const b = o.cell - o.gap;
  if (![o.cell, o.gap, o.depth, o.angle, o.margin].every(Number.isFinite)) throw new Error('Enter a number in every box');
  if (o.depth < L.minDepth) throw new Error(`The height or depth is too small to print: use at least ${L.minDepth} mm.`);
  if (o.depth > L.maxDepth) throw new Error(`The height or depth is too large for a texture: use at most ${L.maxDepth} mm.`);
  if (o.gap < L.minGap) throw new Error(`The gap is too small to print: use at least ${L.minGap} mm.`);
  if (b < L.minFeature) throw new Error(`The features are too small to print: the cell minus the gap must be at least ${L.minFeature} mm.`);
  if (o.margin < 0) throw new Error('The margin cannot be negative.');
  if (o.pattern === 'dimples') {
    // A bowl no steeper than 45 degrees anywhere (a 45 degree wall and a round floor) can be at most this deep.
    const deepest = b / 2 - (TEXTURE_LIMITS.minTip / 2) * (1 - Math.tan(Math.PI / 8));
    if (o.depth > deepest) throw new Error(`The dimples are too small for this height: at most ${Math.floor(deepest * 100) / 100} mm with this cell and gap. Use a larger cell, or a smaller height.`);
  }
}

/**
 * A texture you can feel: a pattern of small raised bumps or cut-in dents over a
 * flat face (or all the outer faces, or all the sides). Every feature narrows at
 * 45 degrees, so none overhangs more than a printer can bridge, and the pattern
 * stays a margin away from the face's edges. A complete cylinder wall is wrapped; other curved faces are left as they are.
 */
export function surfaceTexture(wasm: ManifoldToplevel, item: PlacedMesh, o: SurfaceTextureOptions): Piece & { tiles: number; faces: number } {
  check(o);
  const { Manifold } = wasm;
  const world = bakeMesh(item);
  return withCleanup((keep) => {
    const solid = keep(meshDataToManifold(wasm, item.mesh, item.matrix));
    const box = solid.boundingBox();
    const reach = 2 * Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) + 1;
    const minArea = MIN_FACE_CELLS * o.cell * o.cell;
    // A flat face (or a flat patch of a rounded object), or the complete wall of a cylinder or tube.
    const surfaces: ({ face: Face } | { wall: Wall })[] = [];
    if (o.faces === 'one') {
      const f = faceAt(world, o.point, o.normal);
      if (!f) throw new Error('Click a face of the object.');
      if (f.flat || narrow(world, f) >= 3 * o.cell) {
        surfaces.push({ face: f });
      } else {
        // Too narrow to be a face of its own: a facet of a round surface. A complete cylinder wall can be wrapped; nothing else here.
        const wall = cylinderWallAt(world, f.triangles[0]);
        if (!wall) throw new Error('This face is too narrow for the pattern, and it is not part of a complete round wall (the outside of a cylinder or tube, with no openings). Use a smaller cell.');
        surfaces.push({ wall });
      }
    } else {
      const seen = new Set<number>();
      for (let t = 0; t < world.indices.length / 3; t++) {
        if (seen.has(t)) continue;
        const f = faceOfTriangle(world, t);
        for (const r of f.triangles) seen.add(r);
        if (f.flat || narrow(world, f) >= 3 * o.cell) {
          if (f.area >= minArea && f.normal[2] > -0.95 && facesOut(solid, f, reach)) surfaces.push({ face: f });
          continue;
        }
        const wall = cylinderWallAt(world, t);
        if (!wall) continue;
        for (const r of wall.triangles) seen.add(r);
        if (wall.area >= minArea && facesOut(solid, wallMiddle(wall), reach)) surfaces.push({ wall });
      }
      if (surfaces.length === 0) throw new Error('There are no faces big enough for this pattern.');
    }
    const pieces: Manifold[] = [];
    let tiles = 0, triangles = 0;
    for (const surface of surfaces) {
      if ('wall' in surface) {
        const wall = surface.wall;
        if (o.mode === 'cut') {
          const thick = wallBehind(solid, wallMiddle(wall), reach);
          if (thick < o.depth + TEXTURE_LIMITS.minWall) {
            if (o.faces === 'one') throw new Error(`The wall is ${Math.round(thick * 100) / 100} mm thick: too thin for dents ${o.depth} mm deep. Use a smaller depth.`);
            continue;
          }
        }
        const copies = wallFeatures(wasm, keep, o, wall, (n, tr) => { tiles += n; triangles += tr; });
        pieces.push(keep(Manifold.compose(copies)));
        continue;
      }
      const face = surface.face;
      if (o.mode === 'cut') {
        const wall = wallBehind(solid, face, reach);
        if (wall < o.depth + TEXTURE_LIMITS.minWall) {
          if (o.faces === 'one') throw new Error(`The wall behind this face is ${Math.round(wall * 100) / 100} mm thick: too thin for dents ${o.depth} mm deep. Use a smaller depth.`);
          continue;
        }
      }
      const frame = frameOf(face.normal, face.centre);
      const outline = keep(outlineOf(wasm, world, face, frame, face.centre));
      const inset = o.margin > 0 ? keep(outline.offset(-o.margin, 'Miter', 2)) : outline;
      if (inset.isEmpty()) {
        if (o.faces === 'one') throw new Error('The margin leaves no room on this face. Use a smaller margin.');
        continue;
      }
      const r = inset.bounds();
      const centre: [number, number] = [(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2];
      const reachHalf = Math.hypot(r.max[0] - r.min[0], r.max[1] - r.min[1]) / 2 + o.cell;
      const { tile, triangles: perTile, variants } = tileOf(wasm, keep, o, 2 * reachHalf);
      // Feature centres over a square that holds the face at any turn, kept where they land near the face's box.
      const a = (o.angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
      // Spots are kept as they are found, and the walk stops once there are more than the limits allow.
      const room = Math.min(TEXTURE_LIMITS.maxTiles - tiles, perTile > 0 ? Math.floor((TEXTURE_LIMITS.maxTriangles - triangles) / perTile) : Infinity);
      const { spots, over } = layout(o, [reachHalf, reachHalf], (x, y, cls) => {
        const px = x * ca - y * sa + centre[0], py = x * sa + y * ca + centre[1];
        if (!isBar(o.pattern) && !(px >= r.min[0] - o.cell && px <= r.max[0] + o.cell && py >= r.min[1] - o.cell && py <= r.max[1] + o.cell)) return undefined;
        return [px, py, cls] as Spot;
      }, room);
      tiles += spots.length;
      triangles += spots.length * perTile;
      if (over || tiles > TEXTURE_LIMITS.maxTiles || triangles > TEXTURE_LIMITS.maxTriangles) {
        // The walk stopped early when `over`, so the count so far is not the real one: don't show it.
        throw new Error(over
          ? 'This pattern would have too many features: use a larger cell, or texture one face.'
          : `This pattern would have ${tiles.toLocaleString()} features: use a larger cell, or texture one face.`);
      }
      // A cut-in feature is the raised one turned upside down; every feature turns with the pattern (ribs are one long bar each).
      const orientedAll = (variants ?? [tile]).map((m) => orientTile(keep, o, m));
      const copies = spots.map(([x, y, cls]) => keep(orientedAll[cls ?? 0].translate(x, y, 0)));
      if (copies.length === 0) continue;
      const all = keep(Manifold.compose(copies));
      const span = o.depth + OVERLAP + 1;
      const prism = keep(keep(Manifold.extrude(inset, 2 * span)).translate(0, 0, -span));
      const clipped = keep(all.intersect(prism));
      if (clipped.isEmpty()) continue;
      pieces.push(keep(clipped.transform(frame.matrix)));
    }
    if (pieces.length === 0) throw new Error('The pattern does not fit on the face. Use a smaller cell or margin.');
    const merged = keep(Manifold.compose(pieces));
    const result = keep(o.mode === 'raised' ? solid.add(merged) : solid.subtract(merged));
    const before = shellsOf(manifoldToMeshData(solid)).length;
    if (shellsOf(manifoldToMeshData(result)).length !== before || result.genus() !== solid.genus()) {
      throw new Error('The cut-in texture goes through a thin wall. Use a smaller depth.');
    }
    return { ...toPiece(result), tiles, faces: pieces.length };
  });
}
