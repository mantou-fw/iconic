import { expect, test } from "vitest";
import { DEFAULT_TOOL_SETTINGS } from "./db";
import { defaultDrawingStyle, drawingStyleSchema, resolveDrawingStyle, styleRanges } from "./drawing-style";
import { planDrawingRoutes } from "./drawing-routes";
import type { End, Run } from "./lanes";
import { parseProject } from "./project";
import { roundedPath } from "./routing";

test("legacy projects retain theme corners, stored cable spacing and jump toggle", () => {
  const { settings } = parseProject(JSON.stringify({
    kind: "av-schematic", nodes: [], edges: [], settings: { laneGap: 22, lineJumps: false },
  }));
  expect(settings.drawingStyle).toBeUndefined();
  expect(resolveDrawingStyle(settings)).toMatchObject({ cornerRadius: 8, laneGap: 22, jumpMode: "off" });
  expect(resolveDrawingStyle(settings, true).cornerRadius).toBe(0);
});

test("rejects invalid measurements and modes during project import", () => {
  const defaults = defaultDrawingStyle();
  for (const [key, { min, max }] of Object.entries(styleRanges)) {
    for (const value of [min - 1, max + 1, NaN, "5"]) {
      expect(drawingStyleSchema.safeParse({ ...defaults, [key]: value }).success).toBe(false);
    }
  }
  expect(drawingStyleSchema.safeParse({ ...defaults, gridSize: 4.5 }).success).toBe(false);
  for (const key of ["jumpMode", "jumpOrientation", "labelPlacement", "labelAlignment"]) {
    expect(drawingStyleSchema.safeParse({ ...defaults, [key]: "unknown" }).success).toBe(false);
  }
  const open = (style: unknown) => parseProject(JSON.stringify({
    kind: "av-schematic", version: 1, nodes: [], edges: [],
    settings: { ...DEFAULT_TOOL_SETTINGS, drawingStyle: style },
  }));
  expect(() => open({ ...defaults, strokeWidth: 999 })).toThrow("settings.drawingStyle.strokeWidth");
  expect(open(defaults).settings.drawingStyle).toEqual(defaults);
});

const endpoint = (id: string, x: number, y: number, side: End["side"], portId = "p"): End =>
  ({ id, x, y, side, portId });

test("compact switch #98 produces 15 jumps and supports four arc directions, including reverse routes", () => {
  const runs: Run[] = Array.from({ length: 6 }, (_, i) => ({
    id: String(i), label: "C-00" + i,
    start: endpoint("SW", 20 + i * 4, 0, "bottom", "p" + i),
    end: endpoint("RX" + i, 300, 90 + i * 4, "left"),
  }));
  const before = structuredClone(runs);
  const style = { ...defaultDrawingStyle(), laneGap: 4, jumpRadius: 24, cornerRadius: 48 };
  for (const reverse of [false, true]) {
    const cables = reverse ? runs.map(r => ({ ...r, start: r.end, end: r.start })) : runs;
    for (const orientation of ["up", "right", "down", "left"] as const) {
      const { routes, warnings } = planDrawingRoutes(cables, [], { ...style, jumpOrientation: orientation });
      const paths = [...routes.values()].map(r => roundedPath(r.points, style.cornerRadius, r.cuts));
      expect(warnings).toEqual([]);
      expect(paths.join("").match(/ A /g)).toHaveLength(15);
      expect(paths.join(" ").match(/ M /g)).toHaveLength(20);
      const flipped = orientation === "down" || orientation === "left";
      expect(paths.join("").match(new RegExp(" 0 0 " + Number(reverse === flipped) + " ", "g"))).toHaveLength(15);
      expect(paths.join("")).not.toMatch(/Infinity|NaN/);
      expect([...routes.values()].every(r => !r.junctions?.size)).toBe(true);
    }
    const off = planDrawingRoutes(cables, [], { ...style, jumpMode: "off" });
    expect([...off.routes.values()].every(r => !r.cuts)).toBe(true);
  }
  expect(runs).toEqual(before);
});

test("uses existing shared ports rather than coordinate coincidence for junction dots", () => {
  const start = endpoint("a", 0, 0, "right");
  const runs: Run[] = [
    { id: "one", start, end: endpoint("b", 200, 100, "left") },
    { id: "two", start, end: endpoint("c", 200, 150, "left") },
    { id: "three", start: { ...start, portId: "different" }, end: endpoint("d", 200, 200, "left") },
  ];
  const before = structuredClone(runs);
  const { routes } = planDrawingRoutes(runs, [], defaultDrawingStyle());
  expect([...routes.values()].flatMap(route => [...route.junctions?.values() ?? []])).toEqual([{ x: 10, y: 0 }]);
  expect(runs).toEqual(before);
});

test("honors clearance on automatic runs and keeps both locked axes and points on manual runs", () => {
  const start = endpoint("a", 0, 0, "right");
  const end = endpoint("b", 240, 120, "left");
  const runs = [{ id: "auto", start, end }, { id: "locked", start, end, midX: 85, midY: 45 }];
  const devices = [{ id: "obstacle", x: 125, y: 35, w: 40, h: 40 }];
  const low = planDrawingRoutes(runs, devices, { ...defaultDrawingStyle(), clearance: 0 }).routes;
  const high = planDrawingRoutes(runs, devices, { ...defaultDrawingStyle(), clearance: 30 }).routes;
  expect(high.get("locked")!.points).toEqual(low.get("locked")!.points);
  expect(high.get("locked")).toMatchObject({ mx: 85, my: 45 });
  expect(high.get("auto")!.points).not.toEqual(low.get("auto")!.points);
});

test("can place cable labels inline aligned as a bundle, center them individually or use offset leaders", () => {
  const runs: Run[] = Array.from({ length: 3 }, (_, i) => ({
    id: String(i), label: "NET-" + i,
    start: endpoint("a" + i, 0, i * 35, "right"),
    end: endpoint("b" + i, 500 - i * 20, i * 35, "left"),
  }));
  const style = defaultDrawingStyle();
  const placements = (overrides = {}) => [...planDrawingRoutes(runs, [], { ...style, ...overrides }).routes.values()]
    .map(route => route.placement!);
  expect(new Set(placements().map(label => label.x)).size).toBe(1);
  expect(new Set(placements({ labelAlignment: "center" }).map(label => label.x)).size).toBe(3);
  expect(placements({ labelPlacement: "callout" }).every(label => label.leader)).toBe(true);
});

test("offset leaders use a nearby straight span clear of devices at the route midpoint", () => {
  const start = endpoint("a", 0, 0, "right");
  const end = endpoint("b", 500, 0, "left");
  const devices = [{ x: 200, y: -85, w: 100, h: 76 }, { x: 200, y: 9, w: 100, h: 76 }];
  const { routes } = planDrawingRoutes([{ id: "c1", start, end, label: "HDMI-21" }],
    devices, { ...defaultDrawingStyle(), clearance: 0, labelPlacement: "callout" });
  const place = routes.get("c1")!.placement!;
  expect(place.leader).toBeDefined();
  expect(place.x).not.toBe(250);
  expect(Math.abs(place.y - place.leader!.y)).toBe(22);
});
