import { segments, type Route } from "./lanes";
import type { Rect } from "./obstacles";
import { midpointOf } from "./routing";
import type { DrawingStyle } from "./drawing-style";
import type { Point } from "./stroke";

export type Placement = Point & { vertical: boolean; width: number; leader?: Point };
const height = 18;
export function labelWidth(text: string) {
  return 18 + Array.from(text.toUpperCase()).reduce((w, c) => w + (c.codePointAt(0)! > 255 ? 11 : 6), 0);
}
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x+b.w && b.x < a.x+a.w && a.y < b.y+b.h && b.y < a.y+a.h;
function box(p: Placement): Rect {
  const [w,h] = p.vertical ? [height, p.width] : [p.width, height];
  return { x:p.x-w/2, y:p.y-h/2, w,h };
}

/** Use final path coordinates. Reserve a clear straight span, sharing a label
 * column or row where possible. Short runs get an offset callout. */
export function placeLabels(
  routes: ReadonlyMap<string, Route>,
  labels: Map<string, string>,
  devices: Rect[],
  style?: DrawingStyle,
) {
  const result = new Map<string, Placement>();
  const occupied = devices.slice();
  const strokePadding = Math.max(2, (style?.strokeWidth ?? 2) / 2);
  const margin = Math.max(18, (style?.cornerRadius ?? 8) + 3);
  const bundle = style?.labelAlignment !== "center";
  const calloutColumns = new Set<number>();
  const lines = [...routes].flatMap(([id, r]) => segments(r.points).map(s => ({
    ...s, id, rect: s.horizontal
      ? {x:s.lo, y:s.at-strokePadding, w:s.hi-s.lo, h:2*strokePadding}
      : {x:s.at-strokePadding, y:s.lo, w:2*strokePadding, h:s.hi-s.lo},
  })));
  const clearBounds = (bounds: Rect, id?: string, index?: number) =>
    !occupied.some(other => overlaps(bounds, other))
    && !lines.some(s => (id !== s.id || index !== s.i) && overlaps(bounds, s.rect));
  const clear = (p: Placement, id?: string, index?: number) => clearBounds(box(p), id, index);
  const axes = { horizontal: new Set<number>(), vertical: new Set<number>() };
  for (const [id, route] of [...routes].sort(([a],[b]) => a.localeCompare(b))) {
    const label = labels.get(id)?.trim();
    if (!label) continue;
    const width = labelWidth(label);
    // Prefer a readable horizontal span when a bundle also has long vertical drops.
    const legs = segments(route.points).sort((a,b) =>
      Number(b.horizontal) - Number(a.horizontal) || (b.hi-b.lo)-(a.hi-a.lo));
    let best: Placement | undefined;
    if (style?.labelPlacement === "callout") {
      for (const leg of legs) {
        const span = leg.hi - leg.lo;
        if (span <= 2 * margin) continue;
        const center = (leg.lo + leg.hi) / 2;
        const offset = (span / 2 - margin) / 2;
        const aligned = leg.horizontal && bundle
          ? [...calloutColumns].filter(x => x >= leg.lo + margin && x <= leg.hi - margin)
            .sort((a, b) => Math.abs(a - center) - Math.abs(b - center))
          : [];
        const anchors = [...aligned, center, center - offset, center + offset];
        for (const at of anchors) {
          if (route.cuts?.get(leg.i)?.some(c => Math.abs(c.at - at) <= c.radius + strokePadding)) continue;
          const leader = leg.horizontal ? { x: at, y: leg.at } : { x: leg.at, y: at };
          const distance = leg.horizontal ? 22 : width / 2 + 12;
          for (const sign of [-1, 1]) {
            const x = leader.x + (leg.horizontal ? 0 : distance * sign);
            const y = leader.y + (leg.horizontal ? distance * sign : 0);
            const leaderBounds = {
              x: Math.min(x, leader.x) - 0.5, y: Math.min(y, leader.y) - 0.5,
              w: Math.abs(x - leader.x) + 1, h: Math.abs(y - leader.y) + 1,
            };
            const p = { x, y, width, vertical: false, leader };
            if (clear(p) && clearBounds(leaderBounds, id, leg.i)) { best = p; break; }
          }
          if (best) break;
        }
        if (best) break;
      }
    }
    for (const leg of style?.labelPlacement === "callout" ? [] : legs) {
      const min = leg.lo + width/2 + margin, max = leg.hi - width/2 - margin;
      if (max < min) continue;
      const mid = (min+max)/2;
      const aligned = leg.horizontal ? axes.horizontal : axes.vertical;
      const candidates = (bundle ? [...aligned] : []).filter(n => n >= min && n <= max)
        .sort((a,b) => Math.abs(mid-a) - Math.abs(mid-b));
      candidates.push(mid, min, max);
      for (let step = 1; step <= 20; step++) {
        const offset = (max-min)*step/40;
        candidates.push(mid-offset,mid+offset);
      }
      for (const at of candidates) {
        if (route.cuts?.get(leg.i)?.some(c => Math.abs(c.at-at) < width/2+c.radius+3)) continue;
        const p = { x:leg.horizontal ? at : leg.at, y:leg.horizontal ? leg.at : at, vertical:!leg.horizontal, width };
        if (clear(p,id,leg.i)) { best=p; aligned.add(at); break; }
      }
      if (best) break;
    }
    if (!best) {
      const leader = midpointOf(route.points);
      for (let i = 1; i <= 20 && !best; i++) {
        for (const sign of [-1, 1]) {
          const p = { x: leader.x, y: leader.y + sign * i * 22, width, vertical: false, leader };
          if (clear(p)) { best = p; break; }
        }
      }
      if (!best) {
        const right = Math.max(leader.x, ...occupied.map(r => r.x+r.w), ...lines.map(l => l.rect.x+l.rect.w));
        best = { x:right+width/2+10, y:leader.y, width, vertical:false, leader };
      }
    }
    if (best.leader) calloutColumns.add(best.x);
    result.set(id, best);
    occupied.push(box(best));
  }
  return result;
}
