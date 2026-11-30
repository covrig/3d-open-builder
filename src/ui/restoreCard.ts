import { isThumb, type SavedScene } from '../app/autosave';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "5 minutes ago" style text for a save time; the plain local date after 30 days; a future time (clock skew) is "just now". */
export function relativeTime(savedAt: number, now: number): string {
  const ago = now - savedAt;
  if (ago < MINUTE) return 'just now';
  if (ago > 30 * DAY) return new Date(savedAt).toLocaleDateString();
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (ago < HOUR) return plural(Math.floor(ago / MINUTE), 'minute');
  if (ago < DAY) return plural(Math.floor(ago / HOUR), 'hour');
  const days = Math.floor(ago / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export interface RestoreChip {
  text: string;
  /** Shown as the tooltip. */
  title?: string;
}

export interface RestoreSummary {
  heading: string;
  chips: RestoreChip[];
  hasPicture: boolean;
}

/** What the Restore window says about a save. */
export function restoreSummary(
  saved: Pick<SavedScene, 'name' | 'savedAt' | 'objects' | 'measurements' | 'extras' | 'thumb'>,
  now: number = Date.now(),
): RestoreSummary {
  const name = saved.name.trim();
  const n = saved.objects.length;
  const chips: RestoreChip[] = [{ text: `${n} object${n === 1 ? '' : 's'}` }];
  if (saved.savedAt > 0) {
    chips.push({ text: `saved ${relativeTime(saved.savedAt, now)}`, title: new Date(saved.savedAt).toLocaleString() });
  }
  const ref = saved.extras?.reference;
  if (ref !== null && ref !== undefined) chips.push({ text: 'reference picture' });
  const m = saved.measurements.length;
  if (m > 0) chips.push({ text: `${m} measurement${m === 1 ? '' : 's'}` });
  return {
    heading: name === '' || name === 'scene' ? 'Your last drawing' : name,
    chips,
    hasPicture: isThumb(saved.thumb),
  };
}

/**
 * Fill the Restore window (#restore-img, #restore-placeholder, #restore-name,
 * #restore-chips inside `root`) from a save. Only text and the picture's src are set.
 */
export function fillRestoreDialog(root: ParentNode, saved: SavedScene, now: number = Date.now()): void {
  const summary = restoreSummary(saved, now);
  const img = root.querySelector<HTMLImageElement>('#restore-img');
  const placeholder = root.querySelector<HTMLElement>('#restore-placeholder');
  const showPicture = (on: boolean) => {
    if (img) img.hidden = !on;
    if (placeholder) placeholder.hidden = on;
  };
  if (img && summary.hasPicture && saved.thumb) {
    // A picture the browser cannot decode falls back to the placeholder.
    img.onerror = () => showPicture(false);
    img.src = saved.thumb;
    showPicture(true);
  } else {
    img?.removeAttribute('src');
    showPicture(false);
  }
  const name = root.querySelector('#restore-name');
  if (name) name.textContent = summary.heading;
  const list = root.querySelector('#restore-chips');
  if (list) {
    list.replaceChildren(...summary.chips.map((chip) => {
      const li = document.createElement('li');
      li.className = 'restore-chip';
      li.textContent = chip.text;
      if (chip.title) li.title = chip.title;
      return li;
    }));
  }
}
