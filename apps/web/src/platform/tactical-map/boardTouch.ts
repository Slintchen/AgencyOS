import type { Point } from "./model";
import { pinch, type View } from "./view";

/** Positions are CSS pixels from the canvas centre, independent of zoom and grid size. */
export class BoardTouches {
  private points = new Map<number, Point>();
  private start?: Point;
  private grip?: { view: View; a: Point; b?: Point };

  get active() {
    return this.points.size > 0;
  }
  get navigating() {
    return !!this.grip;
  }
  has(id: number) {
    return this.points.has(id);
  }
  isTap(id: number) {
    return !!this.start && this.has(id);
  }
  reset() {
    this.points.clear();
    this.start = this.grip = undefined;
  }
  private hold(view: View) {
    const [a, b] = this.points.values();
    this.grip = a ? { view, a, b } : undefined;
    this.start = undefined;
  }
  down(id: number, primary: boolean, at: Point, view: View) {
    if (primary) this.reset();
    this.points.set(id, at);
    // A non-primary finger can also arrive alone if the first landed outside the board.
    if (primary) this.start = at;
    else this.hold(view);
  }
  move(id: number, at: Point, fit: number): View | undefined {
    if (!this.has(id)) return;
    this.points.set(id, at);
    if (this.start && Math.hypot(at.x - this.start.x, at.y - this.start.y) > 6)
      this.start = undefined;
    if (!this.grip) return;
    const { view, a, b } = this.grip;
    const [next, other] = this.points.values();
    if (b) return pinch(view, fit, [a, b], [next, other]);
    // The last finger may keep panning but can never become a new tap or pawn drag.
    return {
      cell: view.cell,
      pan: { x: view.pan.x + next.x - a.x, y: view.pan.y + next.y - a.y },
    };
  }
  lift(id: number, view: View) {
    if (!this.points.delete(id)) return;
    if (this.grip) this.hold(view);
    else this.start = undefined;
  }
}
