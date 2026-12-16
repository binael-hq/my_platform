/**
 * Where each item of the spaces fan sits (#74). Pure — no DOM — so the smoke
 * test drives exactly this.
 *
 * The fan opens from the Home tab. Its items lie on a quarter-circle arc around
 * Home's icon, following the thumb: the first item straight above Home, the
 * rest going down the arc toward the middle of the screen (left in RTL), the
 * last one low. Items are words of different widths, so they are not spread at
 * equal angles: each one moves down the arc until its box no longer touches any
 * item already placed. At most `perArc` items share an arc; the next one (or
 * one that no longer fits before `maxAngle`) opens a wider arc above it.
 *
 * Offsets are in px from Home's icon center: `dx` toward the middle of the
 * screen (the caller turns it into left/right), `dy` negative = up.
 */
export interface FanSlot {
  /** 0 = the first (inner) arc. */
  arc: number;
  /** Distance from Home's icon toward the middle of the screen, px. */
  dx: number;
  /** Vertical offset from Home's icon, px; negative is up. */
  dy: number;
}

export interface FanOptions {
  /** Items per arc. */
  perArc?: number;
  /** Radius of the first arc, px. */
  radius?: number;
  /** Extra radius for each further arc, px. */
  arcGap?: number;
  /** The arc's last angle from straight up, degrees. Below 90 so the last
   * item stays above the tab bar instead of on it. */
  maxAngle?: number;
  /** Every item's height, px. */
  itemHeight?: number;
  /** The least space between two items, px. */
  gap?: number;
}

export const FAN_DEFAULTS: Required<FanOptions> = {
  perArc: 5,
  radius: 200,
  arcGap: 60,
  maxAngle: 78,
  itemHeight: 34,
  gap: 6,
};

/** No fan has more arcs than this; past it, items keep to the last arc. */
const MAX_ARCS = 6;

function at(radius: number, degrees: number): { dx: number; dy: number } {
  const rad = (degrees * Math.PI) / 180;
  return { dx: Math.round(radius * Math.sin(rad)), dy: -Math.round(radius * Math.cos(rad)) };
}

/** `widths`: each item's width in px, in fan order (the first is straight up). */
export function fanLayout(widths: readonly number[], options: FanOptions = {}): FanSlot[] {
  const o = { ...FAN_DEFAULTS, ...options };
  const placed: Array<FanSlot & { w: number }> = [];
  const touches = (s: { dx: number; dy: number }, w: number) =>
    placed.some(
      (p) =>
        Math.abs(p.dx - s.dx) < (p.w + w) / 2 + o.gap &&
        Math.abs(p.dy - s.dy) < o.itemHeight + o.gap,
    );

  let arc = 0;
  let angle = 0;
  let onArc = 0;
  for (const w of widths) {
    for (;;) {
      if (onArc >= o.perArc && arc < MAX_ARCS - 1) {
        arc += 1;
        angle = 0;
        onArc = 0;
      }
      const r = o.radius + arc * o.arcGap;
      let a = angle;
      while (a <= o.maxAngle && touches(at(r, a), w)) a += 1;
      if (a <= o.maxAngle || arc >= MAX_ARCS - 1) {
        const slot = { arc, ...at(r, Math.min(a, o.maxAngle)) };
        placed.push({ ...slot, w });
        angle = a;
        onArc += 1;
        break;
      }
      // No room left on this arc: open the next one.
      arc += 1;
      angle = 0;
      onArc = 0;
    }
  }
  return placed.map(({ arc: a, dx, dy }) => ({ arc: a, dx, dy }));
}
