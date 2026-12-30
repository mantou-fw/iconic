import { segments, type Route } from "./lanes";

import type { DrawingStyle } from "./drawing-style";

export type Cut = { at: number; radius: number; arc: boolean; flipped?: boolean };
export type Cuts = Map<number, Cut[]>;

/** The underlying stroke is interrupted geometrically, so no background paint
 * or z-order assumption is needed, even in a transparent SVG export. */
export function lineJumps(
  routes: ReadonlyMap<string, Route>,
  enabled = true,
  radius = 5,
  orientation: DrawingStyle["jumpOrientation"] = "up",
) {
  const result = new Map<string, Cuts>();
  if (!enabled || radius <= 0) return result;
  const spans = [...routes].flatMap(([id, route]) =>
    segments(route.points).map(s => ({ ...s, id })));
  type Span = typeof spans[number];
  const horizontalArc = orientation === "up" || orientation === "down";
  const flipped = orientation === "down" || orientation === "left";
  const vertical = spans.filter(s => !s.horizontal).sort((a,b) => a.at - b.at);
  function mark(span: Span, at: number, size: number) {
    const map = result.get(span.id) ?? new Map<number, Cut[]>();
    const list = map.get(span.i) ?? [];
    const cut = list.find(c => c.at === at) ?? { at, radius: size, arc: span.horizontal === horizontalArc, flipped };
    if (!list.includes(cut)) list.push(cut);
    cut.radius = Math.min(size, cut.radius);
    map.set(span.i, list);
    result.set(span.id, map);
    return cut;
  }
  const pairs: [Cut, Cut][] = [];
  // Physical connections occur at endpoints. A shared endpoint, bend or
  // T-contact is not an interior crossing. Annotation arrows never enter routes.
  for (const h of spans) {
    if (!h.horizontal) continue;
    for (const v of vertical) {
      if (v.at >= h.hi) break;
      if (v.at <= h.lo || v.id === h.id || h.at <= v.lo || h.at >= v.hi) continue;
      const arc = horizontalArc ? h : v;
      const gap = horizontalArc ? v : h;
      const size = Math.min(radius, (gap.at - arc.lo) * 0.45, (arc.hi - gap.at) * 0.45,
        (arc.at - gap.lo) * 0.4, (gap.hi - arc.at) * 0.4);
      pairs.push([mark(arc, gap.at, size), mark(gap, arc.at, size + Math.min(2, size * 0.4))]);
    }
  }
  for (const map of result.values()) for (const list of map.values()) {
    list.sort((a,b) => a.at-b.at);
    for (let i = 1; i < list.length; i++) {
      const a = list[i-1]!, b = list[i]!;
      const limit = (b.at - a.at) * 0.45;
      a.radius = Math.min(a.radius, limit);
      b.radius = Math.min(b.radius, limit);
    }
  }
  for (const [arc, gap] of pairs) {
    arc.radius = Math.min(arc.radius, gap.radius / 1.25);
    gap.radius = Math.min(gap.radius, arc.radius * 1.4);
  }
  return result;
}
