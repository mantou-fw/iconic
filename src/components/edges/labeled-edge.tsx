import { useT } from "@/lib/i18n";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  useReactFlow,
  type EdgeProps,
} from "@xyflow/react";

import {
  avoidObstacles,
  midpointOf,
  roundedPath,
  snap,
  type Side,
} from "@/lib/routing";
import { DrawingStyleContext, useRoutes, useObstacles } from "@/lib/obstacles";
import type { Point } from "@/lib/stroke";

export type LabeledEdgeData = {
  /** Cable / link designation shown on the run, e.g. "C-101". */
  label?: string;
  /** X of the vertical leg. Undefined means "auto". */
  midX?: number;
  /** Y of the horizontal leg. Undefined means "auto". */
  midY?: number;
  /** Derived fan-out lane; keeps parallel cables from overlapping. */
  lane?: number;
};

export function LabeledEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data,
  selected,
}: EdgeProps) {
  const t = useT();
  const { updateEdgeData, screenToFlowPosition } = useReactFlow();
  const inputRef = useRef<HTMLInputElement>(null);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [hovered, setHovered] = useState(false);

  const edgeData = (data ?? {}) as LabeledEdgeData;
  const label = (edgeData.label ?? "").trim();
  const color = (style as React.CSSProperties | undefined)?.stroke ?? "#64748b";

  const obstacles = useObstacles();
  const { style: drawingStyle, grid } = useContext(DrawingStyleContext);
  const { cornerRadius: corner, clearance, strokeWidth } = drawingStyle;

  const planned = useRoutes().get(id);
  const route = useMemo<import("@/lib/lanes").Route>(
    () =>
      planned ?? avoidObstacles(
        { x: sourceX, y: sourceY },
        { x: targetX, y: targetY },
        sourcePosition as Side,
        targetPosition as Side,
        obstacles,
        edgeData.midX,
        edgeData.midY,
        edgeData.lane ?? 0,
        { sourceId: source, targetId: target },
        clearance,
      ),
    [
      planned,
      obstacles,
      source,
      target,
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      edgeData.midX,
      edgeData.midY,
      edgeData.lane,
      clearance,
    ],
  );

  const path = useMemo(
    () => roundedPath(route.points, corner, route.cuts),
    [route.points, corner, route.cuts],
  );
  const { placement } = route;
  const labelPoint = placement ?? midpointOf(route.points);
  const angle = placement?.vertical && !editing ? -90 : 0;

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const showHandles = selected || hovered;

  /**
   * Drags run off window listeners rather than pointer capture: the grab dots
   * are small, the pointer routinely leaves them mid-drag, and capture can
   * throw on synthetic pointer ids.
   */
  const beginDrag = (e: React.PointerEvent, axis: "x" | "y") => {
    e.stopPropagation();
    e.preventDefault();

    const move = (ev: PointerEvent) => {
      const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      updateEdgeData(
        id,
        axis === "x" ? { midX: snap(p.x, grid) } : { midY: snap(p.y, grid) },
      );
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Double-click a grab dot to hand that axis back to auto-routing. */
  const reset = (axis: "x" | "y") =>
    updateEdgeData(
      id,
      axis === "x" ? { midX: undefined } : { midY: undefined },
    );

  const startEditing = () => {
    setDraft(label);
    setEditing(true);
  };

  const commit = () => {
    updateEdgeData(id, { label: draft.trim() });
    setEditing(false);
  };

  const chip =
    "whitespace-nowrap rounded-sm border bg-background text-foreground";

  const grip = (at: Point, axis: "x" | "y") => (
    <div
      key={axis}
      className="nodrag nopan absolute"
      style={{
        transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
        pointerEvents: "all",
        zIndex: 2,
      }}
    >
      {/* Padding gives the small dot a comfortable grab area. */}
      <div
        title={t(
          axis === "x"
            ? "Drag left/right to move the cable · double-click to reset"
            : "Drag up/down to move the cable · double-click to reset",
        )}
        onPointerDown={(e) => beginDrag(e, axis)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          reset(axis);
        }}
        className="group/g flex items-center justify-center p-1.5"
        style={{ cursor: axis === "x" ? "ew-resize" : "ns-resize" }}
      >
        <div
          className="h-2.5 w-2.5 rounded-full border-2 border-white opacity-80 shadow-[0_1px_3px_rgba(0,0,0,.4)] transition-transform duration-150 group-hover/g:scale-125 group-hover/g:opacity-100"
          style={{ background: "var(--primary)" }}
        />
      </div>
    </div>
  );

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={{ ...style, strokeWidth }} />
      {route.junctions && Array.from(route.junctions, ([key, point]) => (
        <circle key={key} data-cable-junction="" cx={point.x} cy={point.y} r={Math.max(4.5, strokeWidth)}
          fill="var(--foreground)" stroke="var(--background)" strokeWidth={1.5} pointerEvents="none" />
      ))}
      {/* Wide invisible stroke: hover target and click surface for the cable. */}
      <path
        d={roundedPath(route.points, corner)}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        strokeLinecap="round"
        style={{ pointerEvents: "stroke" }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />

      {placement?.leader && <line x1={placement.leader.x} y1={placement.leader.y}
        x2={placement.x} y2={placement.y} stroke={color} strokeDasharray="3 2" pointerEvents="none" />}
      <EdgeLabelRenderer>
        {showHandles && grip(route.handleX, "x")}
        {showHandles && grip(route.handleY, "y")}

        <div
          data-export-edge-label={id}
          data-export-x={labelPoint.x}
          data-export-y={labelPoint.y}
          data-export-angle={angle}
          data-export-width={placement?.width}
          data-leader-x={placement?.leader?.x}
          data-leader-y={placement?.leader?.y}
          className="nodrag nopan absolute"
          style={{
            transform: `translate(-50%, -50%) translate(${labelPoint.x}px, ${labelPoint.y}px) rotate(${angle}deg)`,
            pointerEvents: "all",
            zIndex: 1,
          }}
        >
          {editing ? (
            <input
              ref={inputRef}
              value={draft}
              autoFocus
              placeholder={t("Cable ID")}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit();
                if (e.key === "Escape") setEditing(false);
              }}
              className={`${chip} w-24 px-1.5 py-0.5 text-center font-mono text-[9px] uppercase outline-none`}
              style={{ borderColor: color }}
            />
          ) : label ? (
            <button
              onClick={startEditing}
              title={t("Edit label")}
              className={`${chip} px-1.5 py-0.5 font-mono text-[9px] uppercase leading-tight`}
              style={{ borderColor: color }}
            >
              {label}
            </button>
          ) : showHandles ? (
            <button
              onClick={startEditing}
              className={`${chip} border-dashed px-1.5 py-0.5 font-mono text-[9px] leading-tight text-muted-foreground hover:text-foreground`}
            >
              {" "}
              {t("+ label")}{" "}
            </button>
          ) : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
