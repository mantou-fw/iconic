import type { Edge, InternalNode } from "@xyflow/react";
import { avoidObstacles, tidy, type Side } from "./routing";
import { crossings, type Rect } from "./obstacles";
import type { Point } from "./stroke";
import type { DrawingFinding } from "./drawing-checks";

export type End = Point & { side: Side; id: string; portId?: string };
export type Run = { id: string; start: End; end: End; midX?: number; midY?: number; label?: string };
export type Route = ReturnType<typeof avoidObstacles> & { cuts?: import("./jumps").Cuts; placement?: import("./cable-labels").Placement; junctions?: Map<string, Point> };

export function endpoint(node?: InternalNode, handle?: string | null): End | undefined {
  if (!node) return;
  const { positionAbsolute: pos, handleBounds: bounds } = node.internals;
  const port = [...bounds?.source ?? [], ...bounds?.target ?? []].find(h => h.id === handle);
  if (!port) return;
  const { x, y, width, height, position: side } = port;
  return { id: node.id, side, portId: node.type === "database" ? port.id ?? undefined : undefined,
    x: pos.x + x + (side === "left" ? 0 : side === "right" ? width : width / 2),
    y: pos.y + y + (side === "top" ? 0 : side === "bottom" ? height : height / 2) };
}

export function measuredRuns(edges: Edge[], nodes: InternalNode[]) {
  const lookup = new Map(nodes.map(n => [n.id, n]));
  const runs: Run[] = [];
  for (const e of edges) {
    if (e.type !== "labeled") continue;
    const start = endpoint(lookup.get(e.source), e.sourceHandle);
    const end = endpoint(lookup.get(e.target), e.targetHandle);
    if (start && end) runs.push({ id: e.id, start, end,
      midX: e.data?.midX as number | undefined, midY: e.data?.midY as number | undefined,
      label: e.data?.label as string | undefined });
  }
  return runs;
}

export function segments(points: Point[]) {
  return points.slice(1).map((b, i) => {
    const a = points[i]!;
    const horizontal = a.y === b.y;
    const axis = horizontal ? "x" : "y";
    return { i, horizontal, at: horizontal ? a.y : a.x,
      lo: Math.min(a[axis], b[axis]), hi: Math.max(a[axis], b[axis]) };
  });
}
type Span = ReturnType<typeof segments>[number];

function shiftLeg(points: Point[], leg: Span, delta: number, clearance: number) {
  const { i, horizontal } = leg;
  const a = points[i]!, b = points[i+1]!;
  const axis = horizontal ? "x" : "y", across = horizontal ? "y" : "x";
  const sign = Math.sign(b[axis] - a[axis]);
  const left = { ...a }, right = { ...b };
  // Keep endpoint stubs in the requested exit direction.
  const stub = Math.max(18, clearance + 2);
  if (!i) left[axis] += sign * stub;
  if (i === points.length - 2) right[axis] -= sign * stub;
  if ((right[axis] - left[axis]) * sign < 2) return;
  return tidy([...points.slice(0, i), ...(!i ? [a, left] : []),
    { ...left, [across]: left[across] + delta }, { ...right, [across]: right[across] + delta },
    ...(i === points.length - 2 ? [right, b] : []), ...points.slice(i + 2)]);
}

/** Reserve locked paths first. Search only the corridors a cable actually touches.
 * Working in absolute flow coordinates keeps both zoom and nested zones out of the solver. */
export function assignLanes(runs: Run[], obstacles: Rect[], gap = 18, clearance = 10) {
  const routes = new Map<string, Route>();
  const warnings: DrawingFinding[] = [];
  const reserved: Span[] = [];
  function intersections(path: Point[]) {
    let count = 0;
    for (const s of segments(path)) for (const r of reserved) {
      if (s.horizontal !== r.horizontal && r.lo < s.at && s.at < r.hi && s.lo < r.at && r.at < s.hi) count++;
    }
    return count;
  }
  const locks = (r: Run) => Number(r.midX !== undefined) + Number(r.midY !== undefined);
  const ordered = [...runs].sort((a,b) => locks(b)-locks(a)
    || a.end.y-b.end.y || a.end.x-b.end.x || a.id.localeCompare(b.id));
  for (const run of ordered) {
    const { start, end, midX, midY } = run;
    const route = avoidObstacles(start, end, start.side, end.side, obstacles, midX, midY, 0,
      { sourceId: start.id, targetId: end.id }, clearance);
    const conflicts = (leg: Span) => reserved.some(other => leg.horizontal === other.horizontal
      && Math.abs(leg.at - other.at) < gap && Math.min(leg.hi, other.hi) - Math.max(leg.lo, other.lo) > 18);
    let points = route.points;
    const score = (path: Point[]) => segments(path).filter(conflicts);
    let blocked = score(points);
    for (let pass = 0; blocked.length && pass < 6; pass++) {
      let best = points;
      let bestCost = Infinity;
      const hits = crossings(points, obstacles, start, end, Infinity, clearance);
      for (const leg of blocked) {
        if ((leg.horizontal ? midY : midX) !== undefined) continue;
        for (let step = 1; step <= 16; step++) {
          if (step > bestCost || (step > 3 && bestCost < 100)) break;
          for (const sign of [-1, 1]) {
            const path = shiftLeg(points, leg, step * sign * gap, clearance);
            if (!path || crossings(path, obstacles, start, end, hits + 1, clearance) > hits) continue;
            const remaining = score(path).length;
            if (remaining >= blocked.length) continue;
            const cost = remaining * 100 + step + path.length * 0.25 + intersections(path) * 0.5;
            if (cost < bestCost) { bestCost = cost; best = path; }
          }
        }
      }
      if (best === points) break;
      points = best;
      blocked = score(points);
    }
    if (blocked.length) warnings.push({ id: run.id, label: run.label || run.id, kind: "edge",
      ruleId: "cable.spacing", severity: "warning", message: "Cable spacing is constrained.",
      remedy: "Reset a manual bend or move the endpoints apart." });
    const spans = segments(points);
    reserved.push(...spans);
    if (points !== route.points) {
      for (const horizontal of [false, true]) {
        const leg = spans.filter(s => s.horizontal === horizontal).sort((a,b) => (b.hi-b.lo)-(a.hi-a.lo))[0];
        if (!leg) continue;
        if (horizontal) route.handleY = { x: (leg.lo+leg.hi)/2, y: leg.at };
        else route.handleX = { x: leg.at, y: (leg.lo+leg.hi)/2 };
      }
    }
    routes.set(run.id, { ...route, points });
  }
  return { routes, warnings };
}
