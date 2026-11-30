// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneDocument } from '../src/scene/document';
import type { Gizmo } from '../src/scene/gizmo';
import type { Viewport } from '../src/scene/viewport';
import { updateSettings } from '../src/settings';
import { FeatureBar, type FeatureSpec, type Values } from '../src/ui/featureBar';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  document.body.innerHTML = `<div id="feature-bar" hidden>
    <span class="bar-title"></span>
    <div class="feature-fields"></div>
    <div class="feature-main"></div>
    <span class="feature-info"></span>
    <div class="bar-actions">
      <button data-feature="apply">Apply</button>
      <button data-feature="cancel">Cancel</button>
    </div>
  </div>`;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  updateSettings({ unit: 'mm' });
});

const setup = () => {
  const gizmo = { enabled: true } as unknown as Gizmo;
  const viewport = { scene: new THREE.Scene(), invalidate() {} } as unknown as Viewport;
  const doc = new SceneDocument(new THREE.Group());
  return new FeatureBar(viewport, gizmo, doc, vi.fn());
};

type Result = { width: number };
const makeSpec = (value = 20): FeatureSpec<Result> => ({
  title: 'Test tool',
  hint: 'Do the thing',
  fields: [{ key: 'width', label: 'Width', type: 'number', value, unit: 'mm' }],
  compute: vi.fn(async (values: Values) => ({ width: Number(values.width) })),
  show: () => [],
  apply: vi.fn(),
});

const input = () => document.querySelector<HTMLInputElement>('#feature-bar input[data-number]')!;
const apply = () => document.querySelector<HTMLElement>('[data-feature="apply"]')!.click();
const settle = async () => {
  await vi.runOnlyPendingTimersAsync();
  await Promise.resolve();
};

describe('FeatureBar with a rounded display unit', () => {
  it('inches: Apply on an untouched 20 mm field computes once and applies exactly 20', async () => {
    updateSettings({ unit: 'in' });
    const bar = setup();
    const spec = makeSpec();
    bar.open(spec);
    expect(input().value).toBe('0.787402'); // rounded for display
    await settle();
    expect(spec.compute).toHaveBeenCalledTimes(1);
    apply();
    await settle();
    expect(spec.compute).toHaveBeenCalledTimes(1);
    expect(spec.apply).toHaveBeenCalledTimes(1);
    expect(spec.apply).toHaveBeenCalledWith({ width: 20 }, expect.objectContaining({ width: 20 }));
    expect(bar.active).toBe(false);
  });

  it('inches: a really edited value still recomputes and applies', async () => {
    updateSettings({ unit: 'in' });
    const bar = setup();
    const spec = makeSpec();
    bar.open(spec);
    await settle();
    input().value = '1';
    input().dispatchEvent(new Event('change'));
    await settle();
    expect(spec.compute).toHaveBeenCalledTimes(2);
    apply();
    await settle();
    expect(spec.compute).toHaveBeenCalledTimes(2);
    expect(spec.apply).toHaveBeenCalledWith({ width: 25.4 }, expect.objectContaining({ width: 25.4 }));
  });

  it('inches: typing the shown text again keeps the exact value', async () => {
    updateSettings({ unit: 'in' });
    const bar = setup();
    const spec = makeSpec();
    bar.open(spec);
    await settle();
    input().value = '0.787402';
    input().dispatchEvent(new Event('change'));
    await settle(); // a 'change' event always recomputes, as before
    apply();
    await settle();
    expect(spec.apply).toHaveBeenCalledWith({ width: 20 }, expect.objectContaining({ width: 20 }));
  });

  it('mm: Apply still applies the field value, and an edited value still recomputes', async () => {
    const bar = setup();
    const spec = makeSpec();
    bar.open(spec);
    await settle();
    apply();
    expect(spec.compute).toHaveBeenCalledTimes(1);
    expect(spec.apply).toHaveBeenCalledWith({ width: 20 }, expect.objectContaining({ width: 20 }));
    const second = makeSpec();
    bar.open(second);
    await settle();
    input().value = '33,5';
    apply();
    await settle();
    expect(second.compute).toHaveBeenCalledTimes(2);
    expect(second.apply).toHaveBeenCalledWith({ width: 33.5 }, expect.objectContaining({ width: 33.5 }));
    expect(bar.active).toBe(false);
  });
});
