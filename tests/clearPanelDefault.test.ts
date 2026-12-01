// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = '3d-open-builder.settings';

/** Load settings.ts fresh, as on a page load, with the given stored settings. */
async function loadSettings(stored?: unknown) {
  localStorage.clear();
  if (stored !== undefined) localStorage.setItem(KEY, JSON.stringify(stored));
  vi.resetModules();
  return (await import('../src/settings')).settings;
}

describe('the Single-key shortcuts setting', () => {
  it('lives only at the top level of the settings (the ui part has no second copy)', async () => {
    const s = await loadSettings();
    expect(s.shortcuts).toBe(true);
    expect('shortcuts' in s.ui).toBe(false);
  });

  it('drops the old copy from stored settings and keeps the real one', async () => {
    const s = await loadSettings({ shortcuts: false, ui: { shortcuts: true } });
    expect(s.shortcuts).toBe(false);
    expect('shortcuts' in s.ui).toBe(false);
  });
});

describe('Transparent side panel', () => {
  beforeEach(() => localStorage.clear());

  it('is on for someone with no saved settings', async () => {
    expect((await loadSettings()).ui.clearPanel).toBe(true);
  });

  it('is on when the saved settings do not mention it', async () => {
    expect((await loadSettings({ unit: 'mm', ui: { accent: 'teal' } })).ui.clearPanel).toBe(true);
  });

  it('stays off for someone who switched it off', async () => {
    expect((await loadSettings({ ui: { clearPanel: false } })).ui.clearPanel).toBe(false);
  });

  it('stays on when it was saved on', async () => {
    expect((await loadSettings({ ui: { clearPanel: true } })).ui.clearPanel).toBe(true);
  });
});
