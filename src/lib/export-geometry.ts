import type { Point } from "./stroke";

export type RenderedEdge = {
  path: string;
  bounds: { x: number; y: number; width: number; height: number };
  strokeWidth?: number;
  junctions?: (Point & { radius: number })[];
  label?: Point & { angle?: number; width?: number; leader?: Point };
};

/** Read the same path already resolved by the editor, including manual bends. */
export function readRenderedEdges(viewport: HTMLElement | null) {
  const edges = new Map<string, RenderedEdge>();
  if (!viewport) return edges;

  const labels = new Map(
    Array.from(viewport.querySelectorAll<HTMLElement>("[data-export-edge-label]"), (label) => [
      label.dataset.exportEdgeLabel,
      { x: Number(label.dataset.exportX), y: Number(label.dataset.exportY),
        angle: Number(label.dataset.exportAngle) || 0, width: Number(label.dataset.exportWidth) || undefined,
        leader: label.dataset.leaderX !== undefined
          ? { x: Number(label.dataset.leaderX), y: Number(label.dataset.leaderY) } : undefined },
    ]),
  );
  for (const group of viewport.querySelectorAll<SVGElement>(".react-flow__edge[data-id]")) {
    const id = group.dataset.id;
    const element = group.querySelector<SVGPathElement>("path.react-flow__edge-path");
    const path = element?.getAttribute("d");
    if (!id || !element || !path) continue;
    const { x, y, width, height } = element.getBBox();
    const strokeWidth = Number(element.style.strokeWidth) || undefined;
    const junctions = Array.from(group.querySelectorAll<SVGCircleElement>("[data-cable-junction]"), circle => ({
      x: circle.cx.baseVal.value, y: circle.cy.baseVal.value, radius: circle.r.baseVal.value,
    }));
    edges.set(id, { path, bounds: { x, y, width, height }, label: labels.get(id), strokeWidth, junctions });
  }
  return edges;
}
