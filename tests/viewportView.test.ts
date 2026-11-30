// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Viewport, scaledJpeg } from '../src/scene/viewport';

/**
 * A Viewport without WebGL: the real class's methods on an object that has only the parts they touch
 * (the constructor needs a GL context, which happy-dom lacks).
 */
function stubViewport(extra: Record<string, unknown> = {}) {
  const camera = new THREE.PerspectiveCamera(40, 800 / 600, 1, 20000);
  const renderer = { setSize: vi.fn(), setPixelRatio: vi.fn(), getPixelRatio: vi.fn(() => 1), domElement: {} };
  const composer = { setSize: vi.fn(), setPixelRatio: vi.fn() };
  const vp = Object.create(Viewport.prototype) as Record<string, any>;
  Object.assign(vp, {
    camera,
    renderer,
    composer,
    element: { clientWidth: 800, clientHeight: 600 },
    orbit: { target: new THREE.Vector3(), update() {} },
    cameraRun: 0,
    renderLevel: 0,
    shadowDirty: false,
    palette: { background: 0xeef1f5 },
    invalidate: vi.fn(),
    ...extra,
  });
  return { vp, camera, renderer, composer };
}

const setDpr = (value: number) => Object.defineProperty(window, 'devicePixelRatio', { value, configurable: true, writable: true });

describe('pixel ratio follows the browser zoom and the monitor (item 2)', () => {
  let saved: number;
  beforeEach(() => (saved = window.devicePixelRatio));
  afterEach(() => setDpr(saved));

  it('resize() applies a changed devicePixelRatio to the renderer and the composer', () => {
    const { vp, renderer, composer } = stubViewport();
    setDpr(1.5);
    vp.resize();
    expect(renderer.setPixelRatio).toHaveBeenCalledWith(1.5);
    expect(composer.setPixelRatio).toHaveBeenCalledWith(1.5);
  });

  it('is capped at 2, and keeps the smoother-turning scale of the current level', () => {
    const { vp, renderer, composer } = stubViewport({ renderLevel: 2 });
    setDpr(3);
    vp.resize();
    expect(renderer.setPixelRatio).toHaveBeenCalledWith(2);
    expect(composer.setPixelRatio).toHaveBeenCalledWith(1); // 2 * 0.5
  });

  it('a media query change re-reads the ratio and arms the next query', () => {
    const { vp, renderer, composer } = stubViewport({ renderLevel: 1 });
    const queries: { query: string; fire: () => void; removed: boolean }[] = [];
    const saveMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => {
      const q = { query, removed: false, fire: () => {} };
      queries.push(q);
      let listener: () => void = () => {};
      q.fire = () => listener();
      return {
        addEventListener: (_: string, l: () => void) => (listener = l),
        removeEventListener: () => (q.removed = true),
      };
    }) as unknown as typeof window.matchMedia;
    try {
      setDpr(1);
      vp.watchPixelRatio();
      expect(queries.map((q) => q.query)).toEqual(['(resolution: 1dppx)']);
      setDpr(2); // browser zoom or another monitor
      queries[0].fire();
      expect(renderer.setPixelRatio).toHaveBeenCalledWith(2);
      expect(composer.setPixelRatio).toHaveBeenCalledWith(1.5); // 2 * 0.75
      expect(vp.invalidate).toHaveBeenCalled();
      expect(queries.map((q) => q.query)).toEqual(['(resolution: 1dppx)', '(resolution: 2dppx)']);
    } finally {
      window.matchMedia = saveMatchMedia;
    }
  });

  it('still works: an unchanged ratio leaves the renderer and the composer alone (a plain resize)', () => {
    const { vp, renderer, composer } = stubViewport();
    setDpr(1);
    vp.resize();
    expect(renderer.setPixelRatio).not.toHaveBeenCalled();
    expect(composer.setPixelRatio).not.toHaveBeenCalled();
    expect(renderer.setSize).toHaveBeenCalledWith(800, 600);
    expect(composer.setSize).toHaveBeenCalledWith(800, 600);
    expect(vp.camera.aspect).toBeCloseTo(800 / 600);
  });
});

describe('fit looks at the horizontal field of view too (item 3)', () => {
  const box = new THREE.Box3(new THREE.Vector3(-20, -20, -20), new THREE.Vector3(20, 20, 20));
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
  const distanceAt = (aspect: number) => {
    const { vp, camera } = stubViewport();
    camera.aspect = aspect;
    camera.position.set(0, -100, 0);
    vp.fit(box);
    return camera.position.length();
  };

  it('a tall (phone) view is backed off until the sphere fits the width', () => {
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(20)) * 0.46);
    expect(distanceAt(0.46)).toBeCloseTo((radius / Math.sin(half)) * 1.9, 6);
    // ... and the bounding sphere really is inside the horizontal view
    expect(radius / distanceAt(0.46)).toBeLessThan(Math.sin(half));
  });

  it('still works: a landscape view is unchanged (set by the vertical field of view)', () => {
    expect(distanceAt(1.6)).toBeCloseTo((radius / Math.sin(THREE.MathUtils.degToRad(20))) * 1.9, 6);
    expect(distanceAt(1)).toBeCloseTo((radius / Math.sin(THREE.MathUtils.degToRad(20))) * 1.9, 6);
  });
});

describe('projectChecked (item 4)', () => {
  /** The camera is inside a box, in the middle, looking along +y. */
  function inside() {
    const { vp, camera } = stubViewport();
    camera.position.set(0, 0, 0);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 100, 0);
    camera.updateMatrixWorld();
    return vp;
  }

  it('a point behind the camera gives null, even where project() would draw it mirrored', () => {
    const vp = inside();
    const behind = new THREE.Vector3(5, -40, 2);
    expect(vp.projectChecked(behind)).toBeNull();
    expect(vp.projectChecked(new THREE.Vector3(0, 0, 0))).toBeNull(); // on the camera itself
    // (project() has no such check: it returns a spot inside the picture)
    const mirrored = vp.project(behind);
    expect(mirrored.x).toBeGreaterThan(0);
    expect(mirrored.x).toBeLessThan(800);
  });

  it('a point in front gives exactly the value project() gives', () => {
    const vp = inside();
    for (const p of [new THREE.Vector3(5, 50, 2), new THREE.Vector3(-30, 10, -4), new THREE.Vector3(0, 1000, 0)]) {
      const checked = vp.projectChecked(p);
      expect(checked).not.toBeNull();
      expect(checked.x).toBe(vp.project(p).x);
      expect(checked.y).toBe(vp.project(p).y);
    }
  });

  it('works for a camera that is not at the origin or looking along y', () => {
    const { vp, camera } = stubViewport();
    camera.position.set(100, 100, 100);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    expect(vp.projectChecked(new THREE.Vector3(0, 0, 0))).not.toBeNull();
    expect(vp.projectChecked(new THREE.Vector3(200, 200, 200))).toBeNull();
  });
});

describe('scaledJpeg (item 5)', () => {
  function fakeCanvases() {
    const calls: unknown[][] = [];
    const out = { width: 0, height: 0, toDataURL: vi.fn(() => 'data:image/jpeg;base64,AAAA') };
    const ctx = {
      fillStyle: '',
      fillRect: (...a: unknown[]) => calls.push(['fillRect', ctx.fillStyle, ...a]),
      drawImage: (...a: unknown[]) => calls.push(['drawImage', ...a.slice(1)]),
    };
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas' ? Object.assign(out, { getContext: () => ctx }) : create(tag)) as typeof document.createElement);
    return { out, calls };
  }
  afterEach(() => vi.restoreAllMocks());

  it('fills the background first, draws the picture scaled to the width with its aspect, and exports a JPEG', () => {
    const { out, calls } = fakeCanvases();
    const source = { width: 1600, height: 900 } as HTMLCanvasElement;
    const url = scaledJpeg(source, 320, '#eef1f5');
    expect(url).toBe('data:image/jpeg;base64,AAAA');
    expect([out.width, out.height]).toEqual([320, 180]);
    expect(calls).toEqual([['fillRect', '#eef1f5', 0, 0, 320, 180], ['drawImage', 0, 0, 320, 180]]);
    expect(out.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.7);
  });

  it('does not enlarge a picture that is already smaller than the width', () => {
    const { out } = fakeCanvases();
    scaledJpeg({ width: 200, height: 100 } as HTMLCanvasElement, 320, '#000000');
    expect([out.width, out.height]).toEqual([200, 100]);
  });

  it('gives undefined for an empty canvas', () => {
    fakeCanvases();
    expect(scaledJpeg({ width: 0, height: 0 } as HTMLCanvasElement, 320, '#000000')).toBeUndefined();
  });
});

describe('Viewport.capture (item 5)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function withCanvas() {
    const out = { width: 0, height: 0, toDataURL: vi.fn(() => 'data:image/jpeg;base64,BBBB') };
    const ctx = { fillStyle: '', fillRect() {}, drawImage() {} };
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas' ? Object.assign(out, { getContext: () => ctx }) : create(tag)) as typeof document.createElement);
    return out;
  }

  it('asks for a frame and resolves with the picture when the frame has been drawn', async () => {
    withCanvas();
    const { vp, renderer } = stubViewport();
    renderer.domElement = { width: 800, height: 600 };
    const result = vp.capture(320);
    expect(vp.invalidate).toHaveBeenCalledTimes(1);
    vp.serveCapture(); // what the frame callback does right after composer.render()
    await expect(result).resolves.toBe('data:image/jpeg;base64,BBBB');
    vp.serveCapture(); // nothing is waiting any more: no effect, no error
  });

  it('concurrent calls share one request and one result', async () => {
    withCanvas();
    const { vp, renderer } = stubViewport();
    renderer.domElement = { width: 800, height: 600 };
    const a = vp.capture(320);
    const b = vp.capture(160);
    expect(b).toBe(a);
    expect(vp.invalidate).toHaveBeenCalledTimes(1);
    vp.serveCapture();
    expect(await a).toBe(await b);
  });

  it('resolves undefined after about 500 ms when no frame runs (hidden page), then accepts a new request', async () => {
    const { vp } = stubViewport();
    const result = vp.capture(320);
    await vi.advanceTimersByTimeAsync(499);
    let settled = false;
    result.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await expect(result).resolves.toBeUndefined();
    vp.capture(320);
    expect(vp.invalidate).toHaveBeenCalledTimes(2);
  });

  it('never rejects: anything that throws gives undefined', async () => {
    const { vp, renderer } = stubViewport();
    Object.defineProperty(renderer, 'domElement', { get: () => { throw new Error('lost context'); } });
    const result = vp.capture(320);
    vp.serveCapture();
    await expect(result).resolves.toBeUndefined();
  });
});
