// @vitest-environment happy-dom
// Global error dialog (ResizeObserver noise) and the reference picture (decode failures, bad stored data).
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { installErrorHandlers } from '../src/app/errors';
import { SceneDocument } from '../src/scene/document';
import { ReferenceImage } from '../src/ui/referenceImage';
import type { Viewport } from '../src/scene/viewport';
import type { FeatureBar } from '../src/ui/featureBar';

describe('global error handler', () => {
  let dialog: HTMLDialogElement;
  const showModal = vi.fn();

  beforeAll(() => {
    document.body.innerHTML = '<dialog id="error-dialog"><p id="error-text"></p></dialog>';
    dialog = document.querySelector<HTMLDialogElement>('#error-dialog')!;
    dialog.showModal = showModal;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    installErrorHandlers({ restoreLastSave: async () => true });
  });
  beforeEach(() => {
    showModal.mockClear();
    dialog.dispatchEvent(new Event('close')); // the dialog counts as closed again
  });

  it('ignores the harmless ResizeObserver loop errors', () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }));
    expect(showModal).not.toHaveBeenCalled();
  });

  it('still opens the dialog for a real error', () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new Error('boom') }));
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#error-text')!.textContent).toBe('boom');
  });

  it('still opens the dialog for an unhandled rejection', () => {
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected') }));
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#error-text')!.textContent).toBe('rejected');
  });
});

describe('reference picture', () => {
  const realImage = globalThis.Image;
  let imageOk = true;
  let toast: Mock<(msg: string) => void>;
  let ref: ReferenceImage;

  class FakeImage {
    width = 100;
    height = 50;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_v: string) {
      setTimeout(() => (imageOk ? this.onload?.() : this.onerror?.()), 0);
    }
  }

  beforeEach(() => {
    document.body.innerHTML = `
      <button data-action="reference"></button><input id="reference-input" type="file">
      <div id="reference-panel" hidden>
        <input id="ref-opacity"><input id="ref-x"><input id="ref-y"><input id="ref-angle"><span id="ref-scale"></span>
        <button data-action="ref-calibrate"></button><button data-action="ref-straighten"></button><button data-action="ref-remove"></button>
      </div>`;
    imageOk = true;
    (globalThis as any).Image = FakeImage;
    toast = vi.fn();
    const viewport = { scene: new THREE.Scene(), onFrame: () => {}, invalidate: () => {}, element: document.body } as unknown as Viewport;
    const bar = { close: () => {} } as unknown as FeatureBar;
    ref = new ReferenceImage(viewport, new SceneDocument(new THREE.Group()), bar, toast, () => {});
  });
  afterEach(() => {
    (globalThis as any).Image = realImage;
  });

  const good = (extra: Record<string, unknown> = {}) => ({
    dataUrl: 'data:image/png;base64,AAAA', width: 100, height: 50, h: [1, 0, 0, 0, 1, 0, 0, 0, 1], opacity: 0.6, ...extra,
  });
  const tick = () => new Promise((r) => setTimeout(r, 200));

  it('a picture that cannot be decoded on load shows a message instead of an unhandled rejection', async () => {
    imageOk = false;
    const input = document.querySelector<HTMLInputElement>('#reference-input')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'p.png', { type: 'image/png' })] });
    input.dispatchEvent(new Event('change'));
    await tick();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatch(/Could not read that picture/);
    expect(ref.serialize()).toBeNull();
  });

  it('a stored picture that cannot be decoded shows a message instead of an unhandled rejection', async () => {
    imageOk = false;
    ref.restore(good());
    await tick();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatch(/Could not read that picture/);
  });

  it('still adds a good picture', async () => {
    const input = document.querySelector<HTMLInputElement>('#reference-input')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'p.png', { type: 'image/png' })] });
    input.dispatchEvent(new Event('change'));
    await tick();
    expect(toast).toHaveBeenCalledWith('Picture added. Use Calibrate to set its real size.');
    expect(ref.serialize()?.width).toBe(100);
  });

  it('skips a stored picture that is not an image data URL or has non-finite numbers, without throwing', async () => {
    const bad = [
      good({ dataUrl: 'http://example.com/x.png' }),
      good({ dataUrl: 'data:text/html;base64,AAAA' }),
      good({ width: NaN }),
      good({ height: Infinity }),
      good({ opacity: NaN }),
      good({ h: [1, 0, 0, 0, 1, 0, 0, 0, NaN] }),
      good({ h: [1, 0, 0] }),
      good({ width: '100' }),
    ];
    for (const b of bad) {
      ref.restore(good()); // a picture is showing
      expect(() => ref.restore(b), JSON.stringify(b).slice(0, 60)).not.toThrow();
      expect(ref.serialize(), JSON.stringify(b).slice(0, 60)).toBeNull();
    }
    await tick();
    expect(toast).not.toHaveBeenCalled();
  });

  it('still restores a good stored picture without a message', async () => {
    ref.restore(good());
    await tick();
    expect(ref.serialize()?.dataUrl).toBe('data:image/png;base64,AAAA');
    expect(toast).not.toHaveBeenCalled();
  });
});
