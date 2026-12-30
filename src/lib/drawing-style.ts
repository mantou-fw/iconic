import { z } from "zod";
import type { ToolSettings } from "./db";

export const styleRanges = {
  cornerRadius: { min: 0, max: 48 },
  strokeWidth: { min: 0.5, max: 8 },
  gridSize: { min: 1, max: 128 },
  laneGap: { min: 4, max: 80 },
  clearance: { min: 0, max: 48 },
  jumpRadius: { min: 1, max: 24 },
} as const;

export type StyleMeasure = keyof typeof styleRanges;

const bounded = (field: StyleMeasure) =>
  z.number().min(styleRanges[field].min).max(styleRanges[field].max);

export const drawingStyleSchema = z.object({
  cornerRadius: bounded("cornerRadius"),
  strokeWidth: bounded("strokeWidth"),
  gridSize: bounded("gridSize").int(),
  laneGap: bounded("laneGap"),
  clearance: bounded("clearance"),
  jumpMode: z.enum(["off", "arc"]),
  jumpOrientation: z.enum(["up", "down", "left", "right"]),
  jumpRadius: bounded("jumpRadius"),
  labelPlacement: z.enum(["inline", "callout"]),
  labelAlignment: z.enum(["bundle", "center"]),
});

export type DrawingStyle = z.infer<typeof drawingStyleSchema>;

export function defaultDrawingStyle(cad = false): DrawingStyle {
  return {
    cornerRadius: cad ? 0 : 8,
    strokeWidth: 2,
    gridSize: 8,
    laneGap: 18,
    clearance: 10,
    jumpMode: "arc",
    jumpOrientation: "up",
    jumpRadius: 5,
    labelPlacement: "inline",
    labelAlignment: "bundle",
  };
}

export function resolveDrawingStyle(settings: ToolSettings, cad = false): DrawingStyle {
  const saved = drawingStyleSchema.safeParse(settings.drawingStyle);
  if (saved.success) return saved.data;

  const defaults = defaultDrawingStyle(cad);
  const { max, min } = styleRanges.gridSize;
  return {
    ...defaults,
    gridSize: Math.max(min, Math.min(max, Math.round(settings.gridSize || defaults.gridSize))),
    laneGap: settings.laneGap ?? defaults.laneGap,
    jumpMode: settings.lineJumps === false ? "off" : defaults.jumpMode,
  };
}
