/** What the tracker reads from a pointer event. */
export interface ClickPointer {
  pointerId: number;
  pointerType: string;
  isPrimary?: boolean;
  button?: number;
  clientX: number;
  clientY: number;
}

/** A pointer that moved no more than this many pixels between press and release still clicks. */
const CLICK_SLOP_PX = 4;

/**
 * Tells a click in the 3D view from a drag or a pinch. Each pointer is followed on its own:
 * a click is a release of the main button within 4 px of where that pointer was pressed. A second
 * finger touching during the gesture cancels it: nothing in a pinch counts as a click, however
 * little a finger moved, until every finger is up.
 */
export class ClickTracker {
  private readonly downs = new Map<number, { x: number; y: number }>();
  private readonly touches = new Set<number>();
  /** A second finger came down: no touch in this gesture is a click. */
  private pinched = false;

  down(e: ClickPointer): void {
    if (e.pointerType === 'touch') {
      // A first (primary) finger starts a new gesture: a finger that never reported its release must not linger.
      if (e.isPrimary) this.reset();
      if (this.touches.size > 0) this.pinched = true;
      this.touches.add(e.pointerId);
    }
    this.downs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  /** Call on every release; true when it was a click. */
  up(e: ClickPointer): boolean {
    const start = this.downs.get(e.pointerId);
    const pinched = e.pointerType === 'touch' && this.pinched;
    this.forget(e.pointerId);
    if (e.button !== 0 || !start || pinched) return false;
    return Math.hypot(e.clientX - start.x, e.clientY - start.y) <= CLICK_SLOP_PX;
  }

  /** The browser took the pointer over (a touch turned into a scroll or zoom): forget it. */
  cancel(e: ClickPointer): void {
    this.forget(e.pointerId);
  }

  private forget(id: number): void {
    this.downs.delete(id);
    this.touches.delete(id);
    if (this.touches.size === 0) this.pinched = false;
  }

  private reset(): void {
    for (const id of this.touches) this.downs.delete(id);
    this.touches.clear();
    this.pinched = false;
  }
}
