// @vitest-environment happy-dom
// The "Continue where you left off?" card: relative time, the summary of a save, and filling the dialog.
import { describe, expect, it } from 'vitest';
import type { SavedScene } from '../src/app/autosave';
import { fillRestoreDialog, relativeTime, restoreSummary } from '../src/ui/restoreCard';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 5, 15, 12, 0, 0).getTime();

describe('relativeTime', () => {
  it.each([
    [0, 'just now'],
    [59_999, 'just now'],
    [MIN, '1 minute ago'],
    [2 * MIN, '2 minutes ago'],
    [59 * MIN + 59_000, '59 minutes ago'],
    [HOUR, '1 hour ago'],
    [3 * HOUR, '3 hours ago'],
    [23 * HOUR + 59 * MIN, '23 hours ago'],
    [DAY, 'yesterday'],
    [47 * HOUR, 'yesterday'],
    [2 * DAY, '2 days ago'],
    [30 * DAY, '30 days ago'],
  ])('%d ms ago reads "%s"', (ago, text) => {
    expect(relativeTime(NOW - ago, NOW)).toBe(text);
  });

  it('older than 30 days gives the plain local date', () => {
    const savedAt = NOW - 31 * DAY;
    expect(relativeTime(savedAt, NOW)).toBe(new Date(savedAt).toLocaleDateString());
  });

  it('a time in the future (clock skew) reads just now', () => {
    expect(relativeTime(NOW + 5 * MIN, NOW)).toBe('just now');
  });
});

function saved(over: Partial<SavedScene> = {}, objects = 3): SavedScene {
  return {
    version: 1,
    savedAt: NOW - 5 * MIN,
    name: 'Bracket',
    objects: Array.from({ length: objects }, (_, i) => ({ id: i }) as never),
    measurements: [],
    extras: { reference: null },
    ...over,
  };
}
const JPEG = 'data:image/jpeg;base64,AAAA';

describe('restoreSummary', () => {
  it('heading, object count, time and tooltip', () => {
    const s = restoreSummary(saved(), NOW);
    expect(s.heading).toBe('Bracket');
    expect(s.hasPicture).toBe(false);
    expect(s.chips).toEqual([
      { text: '3 objects' },
      { text: 'saved 5 minutes ago', title: new Date(NOW - 5 * MIN).toLocaleString() },
    ]);
  });

  it('plural wording: 1 object, 0 objects', () => {
    expect(restoreSummary(saved({}, 1), NOW).chips[0].text).toBe('1 object');
    expect(restoreSummary(saved({}, 0), NOW).chips[0].text).toBe('0 objects');
  });

  it('the default or an empty name reads "Your last drawing"', () => {
    expect(restoreSummary(saved({ name: 'scene' }), NOW).heading).toBe('Your last drawing');
    expect(restoreSummary(saved({ name: '' }), NOW).heading).toBe('Your last drawing');
    expect(restoreSummary(saved({ name: '   ' }), NOW).heading).toBe('Your last drawing');
  });

  it('a reference picture and measurements add chips', () => {
    const m = { kind: 'distance', points: [] } as never;
    const s = restoreSummary(saved({ extras: { reference: { dataUrl: 'x' } }, measurements: [m, m] }), NOW);
    expect(s.chips.map((c) => c.text)).toEqual(['3 objects', 'saved 5 minutes ago', 'reference picture', '2 measurements']);
    expect(restoreSummary(saved({ measurements: [m] }), NOW).chips.map((c) => c.text)).toContain('1 measurement');
  });

  it('a reference-only save (no objects) still shows 0 objects and the reference chip', () => {
    const s = restoreSummary(saved({ extras: { reference: { dataUrl: 'x' } } }, 0), NOW);
    expect(s.chips.map((c) => c.text)).toEqual(['0 objects', 'saved 5 minutes ago', 'reference picture']);
  });

  it('a save without a time has no time chip', () => {
    expect(restoreSummary(saved({ savedAt: 0 }), NOW).chips.map((c) => c.text)).toEqual(['3 objects']);
  });

  it('hasPicture only for a JPEG data URL', () => {
    expect(restoreSummary(saved({ thumb: JPEG }), NOW).hasPicture).toBe(true);
    expect(restoreSummary(saved({ thumb: 'https://example.com/a.jpg' }), NOW).hasPicture).toBe(false);
  });
});

function dialog(): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = `
    <img id="restore-img" hidden />
    <div id="restore-placeholder"></div>
    <h3 id="restore-name"></h3>
    <ul id="restore-chips"><li>old chip</li></ul>`;
  return d;
}

describe('fillRestoreDialog', () => {
  it('shows the picture and hides the placeholder when the save has one', () => {
    const d = dialog();
    fillRestoreDialog(d, saved({ thumb: JPEG }), NOW);
    const img = d.querySelector<HTMLImageElement>('#restore-img')!;
    expect(img.hidden).toBe(false);
    expect(img.getAttribute('src')).toBe(JPEG);
    expect(d.querySelector<HTMLElement>('#restore-placeholder')!.hidden).toBe(true);
  });

  it('shows the placeholder when there is no picture', () => {
    const d = dialog();
    fillRestoreDialog(d, saved(), NOW);
    const img = d.querySelector<HTMLImageElement>('#restore-img')!;
    expect(img.hidden).toBe(true);
    expect(img.hasAttribute('src')).toBe(false);
    expect(d.querySelector<HTMLElement>('#restore-placeholder')!.hidden).toBe(false);
  });

  it('falls back to the placeholder when the picture cannot be decoded', () => {
    const d = dialog();
    fillRestoreDialog(d, saved({ thumb: JPEG }), NOW);
    d.querySelector('#restore-img')!.dispatchEvent(new Event('error'));
    expect(d.querySelector<HTMLImageElement>('#restore-img')!.hidden).toBe(true);
    expect(d.querySelector<HTMLElement>('#restore-placeholder')!.hidden).toBe(false);
  });

  it('writes the heading and replaces the chips (with the date as tooltip)', () => {
    const d = dialog();
    fillRestoreDialog(d, saved({ name: 'scene' }, 1), NOW);
    expect(d.querySelector('#restore-name')!.textContent).toBe('Your last drawing');
    const chips = [...d.querySelectorAll('#restore-chips li')];
    expect(chips.map((c) => c.textContent)).toEqual(['1 object', 'saved 5 minutes ago']);
    expect(chips[1].getAttribute('title')).toBe(new Date(NOW - 5 * MIN).toLocaleString());
    expect(chips[0].hasAttribute('title')).toBe(false);
  });

  it('treats the name as text, never as markup', () => {
    const d = dialog();
    fillRestoreDialog(d, saved({ name: '<img src=x onerror=alert(1)>' }), NOW);
    expect(d.querySelector('#restore-name')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(d.querySelectorAll('#restore-name img').length).toBe(0);
  });
});
