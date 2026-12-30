import { z } from "zod";
import { sidebarContentSchema } from "./sheet-sidebar";

export const sizes = {
  A0: [1189, 841],
  A1: [841, 594],
  A2: [594, 420],
  A3: [420, 297],
  A4: [297, 210],
} as const;
export const sheetSchema = z
  .object({
    paper: z.enum(["A0", "A1", "A2", "A3", "A4", "custom"]),
    landscape: z.boolean(),
    width: z.number().min(10).max(5000),
    height: z.number().min(10).max(5000),
    margin: z.number().nonnegative(),
    sidebar: z.number().nonnegative(),
    sidebarContent: sidebarContentSchema.optional(),
    border: z.boolean(),
    locked: z.boolean(),
    x: z.number().finite(),
    y: z.number().finite(),
    units: z.number().min(0.01).max(1e6),
  })
  .refine((s) => {
    const { width, height } = paperSize(s);
    return width > s.margin * 2 + s.sidebar && height > s.margin * 2
      && (!s.sidebarContent || s.sidebar > 0);
  });
export type Sheet = z.infer<typeof sheetSchema>;
export function describeSheet(sheet: Sheet) {
  const { sidebarContent, ...geometry } = sheet;
  if (!sidebarContent) return geometry;
  const { logo, ...content } = sidebarContent;
  return {
    ...geometry,
    sidebarContent: {
      ...content,
      ...(logo ? { logo: { embedded: true, length: logo.length } } : {}),
    },
  };
}

export type Bounds = { x: number; y: number; width: number; height: number };
export const defaultSheet: Sheet = {
  paper: "A3",
  landscape: true,
  width: 420,
  height: 297,
  margin: 10,
  sidebar: 0,
  border: true,
  locked: false,
  x: 0,
  y: 0,
  units: 96 / 25.4,
};

export function paperSize(s: {
  paper: keyof typeof sizes | "custom";
  landscape: boolean;
  width: number;
  height: number;
}): Pick<Bounds, "width" | "height"> {
  const [w, h] =
    s.paper === "custom"
      ? [Math.max(s.width, s.height), Math.min(s.width, s.height)]
      : sizes[s.paper];
  return s.landscape ? { width: w, height: h } : { width: h, height: w };
}

export function sidebarBounds(s: Sheet): Bounds | undefined {
  if (!s.sidebar) return undefined;
  const { area } = frame(s);
  return { x: area.x + area.width, y: area.y, width: s.sidebar * s.units, height: area.height };
}

export function frame(s: Sheet) {
  const { width, height } = paperSize(s);
  const { x, y, units } = s;
  const margin = s.margin * units;
  return {
    x,
    y,
    width: width * units,
    height: height * units,
    margin,
    area: {
      x: x + margin,
      y: y + margin,
      width: (width - s.margin * 2 - s.sidebar) * units,
      height: (height - s.margin * 2) * units,
    },
  };
}

/** Fit by moving and scaling the paper. Project coordinates never change. */
export function fitSheet(sheet: Sheet, bounds: Bounds): Sheet {
  if (sheet.locked) return sheet;
  const { width, height } = paperSize(sheet);
  const w = width - sheet.margin * 2 - sheet.sidebar,
    h = height - sheet.margin * 2;
  const units = Math.max(
    0.01,
    (bounds.width + 12) / w,
    (bounds.height + 12) / h,
  );
  return {
    ...sheet,
    units,
    x: bounds.x + bounds.width / 2 - units * (w / 2 + sheet.margin),
    y: bounds.y + bounds.height / 2 - units * (h / 2 + sheet.margin),
  };
}

export function overflows(sheet: Sheet, b: Bounds) {
  const { area: a } = frame(sheet);
  return (
    b.x < a.x - 0.01 ||
    b.y < a.y - 0.01 ||
    b.x + b.width > a.x + a.width + 0.01 ||
    b.y + b.height > a.y + a.height + 0.01
  );
}

export function pagePoints(sheet: Sheet) {
  const { width, height } = paperSize(sheet);
  return { width: (width * 72) / 25.4, height: (height * 72) / 25.4 };
}
