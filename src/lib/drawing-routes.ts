import { placeLabels } from "./cable-labels";
import type { DrawingStyle } from "./drawing-style";
import { lineJumps } from "./jumps";
import { assignLanes, type Run } from "./lanes";
import type { Rect } from "./obstacles";

export function planDrawingRoutes(runs: Run[], obstacles: Rect[], style: DrawingStyle) {
  const { routes, warnings } = assignLanes(runs, obstacles, style.laneGap, style.clearance);
  const jumps = lineJumps(routes, style.jumpMode === "arc", style.jumpRadius, style.jumpOrientation);
  for (const [id, cuts] of jumps) routes.get(id)!.cuts = cuts;

  const labels = new Map(runs.map(run => [run.id, run.label ?? ""]));
  const placements = placeLabels(routes, labels, obstacles, style);
  for (const [id, placement] of placements) routes.get(id)!.placement = placement;

  // A junction must be an explicitly shared physical port. Coordinates, even
  // coincident endpoints or intersecting manual routes, do not imply a join.
  const ports = new Map<string, { run: string; end: Run["start"] }>();
  for (const run of runs) for (const end of [run.start, run.end]) {
    if (!end.portId) continue;
    const key = JSON.stringify([end.id, end.portId]);
    const first = ports.get(key);
    if (!first) {
      ports.set(key, { run: run.id, end });
    } else if (first.run !== run.id) {
      const route = routes.get(first.run)!;
      const junctions = route.junctions ??= new Map();
      const { x, y, side } = first.end;
      const offset = 10;
      junctions.set(key, {
        x: x + (side === "right" ? offset : side === "left" ? -offset : 0),
        y: y + (side === "bottom" ? offset : side === "top" ? -offset : 0),
      });
    }
  }
  return { routes, warnings };
}
