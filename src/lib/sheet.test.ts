import { expect, test } from "vitest";
import {
  defaultSheet,
  frame,
  fitSheet,
  overflows,
  pagePoints,
  paperSize,
  sheetSchema,
  sizes,
} from "./sheet";
import { blankProject } from "./canvas-project";
import { parseProject } from "./project";

test("A3 landscape keeps its physical PDF size and portrait swaps axes", () => {
  expect(paperSize(defaultSheet)).toEqual({ width: 420, height: 297 });
  expect((pagePoints(defaultSheet).width * 25.4) / 72).toBeCloseTo(420);
  expect((pagePoints(defaultSheet).height * 25.4) / 72).toBeCloseTo(297);
  for (const paper of Object.keys(sizes) as (keyof typeof sizes)[]) {
    const size = paperSize({ ...defaultSheet, paper, landscape: false });
    expect(size.height).toBe(sizes[paper][0]);
    expect(size.width).toBe(sizes[paper][1]);
  }
});

test("fit preserves the artwork, fits a reserved sidebar, and refuses invalid margins", () => {
  const s = {
    ...defaultSheet,
    paper: "custom" as const,
    width: 500,
    height: 330,
    margin: 14,
    sidebar: 70,
  };
  const b = Object.freeze({ x: -234, y: 100, width: 18000, height: 4000 });
  expect(overflows(s, b)).toBe(true);
  const fit = fitSheet(s, b),
    f = frame(fit);
  expect(overflows(fit, b)).toBe(false);
  expect(f.width / f.height).toBeCloseTo(500 / 330);
  expect(f.area.width / fit.units).toBeCloseTo(402);
  expect(f.area.height / fit.units).toBeCloseTo(302);
  expect(sheetSchema.safeParse({ ...fit, margin: 250 }).success).toBe(false);
  const locked = { ...s, locked: true };
  expect(fitSheet(locked, b)).toBe(locked);
  expect(overflows(locked, b)).toBe(true);
});

test("sheet persistence is independent from viewport and legacy free canvas", () => {
  const project = blankProject();
  expect(parseProject(JSON.stringify(project)).settings.sheet).toBeUndefined();
  project.settings.sheet = defaultSheet;
  for (const zoom of [0.5, 2]) {
    project.viewport = { id: "viewport", x: 21, y: 7, zoom };
    expect(parseProject(JSON.stringify(project)).settings.sheet).toEqual(
      defaultSheet,
    );
  }
});
