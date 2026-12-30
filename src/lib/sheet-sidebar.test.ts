import { expect, test } from "vitest";
import { blankProject } from "./canvas-project";
import { buildViewerHtml } from "./export-html";
import { createDocumentHistory, type Snapshot } from "./history";
import { t } from "./i18n";
import { assignLanes } from "./lanes";
import { crossings } from "./obstacles";
import { parseProject } from "./project";
import { readProjectContext } from "./project-read";
import { defaultSheet, fitSheet, frame, sheetSchema, sidebarBounds } from "./sheet";
import { layoutSidebar, visibleSidebarSections } from "./sheet-sidebar-layout";
import { makeSidebarTemplate, newSidebar, parseSidebarTemplate, summarizeSidebarChanges } from "./sheet-sidebar";
import { compareVersions } from "./version-diff";

const logo = "data:image/png;base64,iVBORw0KGgo=";

test("a portable template can seed two projects without replacing their legacy title blocks or version histories", () => {
  const content = newSidebar({ company: "Acoustic Works", drawingNumber: "AV-01", project: "Prototype" });
  content.logo = logo;
  content.sections[0]!.rows.push({ id: "line", label: "Audio", detail: "Balanced line" });
  content.sections[3]!.rows.push({ id: "original-revision", label: "Version 1", detail: "Internal draft" });
  const templateFile = JSON.stringify(makeSidebarTemplate(65, content));
  const projects = ["Main Hall", "Studio B"].map((name) => {
    const template = parseSidebarTemplate(templateFile);
    const project = blankProject();
    project.nodes.push({ id: "legacy", type: "titleblock", position: { x: 20, y: 30 }, data: { title: name } });
    project.settings.sheet = { ...defaultSheet, sidebar: template.width, sidebarContent: template.content };
    template.content.title.project = name;
    return parseProject(JSON.stringify(project));
  });

  for (const [i, project] of projects.entries()) {
    const placed = project.settings.sheet!.sidebarContent!;
    expect(placed.title.project).toBe(["Main Hall", "Studio B"][i]);
    expect(placed.logo).toEqual(logo);
    expect(placed.sections[0]!.rows[0]!.id).toBe("line");
    expect(placed.sections[3]!.rows).toEqual([]);
    expect(project.nodes[0]).toMatchObject({ id: "legacy", data: { title: placed.title.project } });
  }
  expect(content.title.project).toBe("Prototype");
  expect(content.sections[3]!.rows).toHaveLength(1);
  expect(() => parseSidebarTemplate(templateFile.replace("image/png", "image/svg+xml"))).toThrow();
  expect(() => parseSidebarTemplate(templateFile.replace('"version":1', '"version":2'))).toThrow();
  expect(sheetSchema.safeParse({ ...defaultSheet, sidebarContent: content }).success).toBe(false);
});

test("empty, collapsed and hidden sections respect explicit order while keeping identity at the bottom", () => {
  const source = newSidebar({ title: "Hall & <Studio>" });
  const [legend, schedule, notes, revisions] = source.sections;
  schedule!.mode = "expanded";
  notes!.mode = "hidden";
  notes!.rows.push({ id: "note", label: "Site note", detail: "Notes hidden from layout" });
  revisions!.mode = "collapsed";
  revisions!.rows.push({ id: "revision", label: "Rev 1", detail: "Hidden revision detail" });
  source.sections = [notes!, revisions!, legend!, schedule!];
  const sheet = { ...defaultSheet, sidebar: 64, sidebarContent: source };
  expect(visibleSidebarSections(source.sections).map((s) => s.kind)).toEqual(["revisions", "schedules"]);
  const layout = layoutSidebar(sheet, t)!;
  expect(layout.overflow).toEqual([]);
  expect(layout.svg).not.toContain("<image");
  expect(layout.svg).not.toContain("Hidden revision detail");
  expect(layout.svg).not.toContain("Notes hidden from layout");
  expect(layout.svg).toContain("Hall &amp; &lt;Studio&gt;");
  const ordered = ["Revision history", "Schedules", "Drawing identification"];
  expect(ordered.map((label) => layout.svg.indexOf(label))).toEqual(ordered.map((label) => layout.svg.indexOf(label)).sort((a, b) => a - b));
  expect(layout.svg).toContain('data-sheet-sidebar=""');
});

test("long names wrap while long table entries and resized sheets flag overflow explicitly", () => {
  const source = newSidebar({ project: "Regional Arts Centre Installation and Multipurpose Event Hall" });
  const sheet = { ...defaultSheet, sidebar: 65, sidebarContent: source };
  expect(layoutSidebar(sheet, t)!.overflow).toEqual([]);
  const compact = { ...sheet, paper: "A4" as const, landscape: false, sidebar: 25 };
  source.title.project = "長い施設名称藝文中心多功能會議廳".repeat(120);
  source.sections[1]!.rows.push({ id: "schedule", label: "Rack stock", detail: "Panel connector ".repeat(300) });
  const layout = layoutSidebar(compact, t)!;
  expect(layout.overflow).toEqual(["schedules", "identity"]);
  expect(layout.svg).toContain("#be2920");
  expect(layout.svg).toContain("<desc>");
});

test("the sidebar tracks fitted margins and the lane planner treats its rectangle as an obstacle", () => {
  const sheet = fitSheet({ ...defaultSheet, sidebar: 65 }, { x: -84, y: 36, width: 750, height: 400 });
  const f = frame(sheet);
  const bar = sidebarBounds(sheet)!;
  expect(bar.x).toBeCloseTo(f.area.x + f.area.width);
  expect(bar.x + bar.width).toBeCloseTo(f.x + f.width - f.margin);
  expect(bar.y).toBeCloseTo(f.y + f.margin);
  expect(bar.y + bar.height).toBeCloseTo(f.y + f.height - f.margin);

  const obstacle = { x: bar.x, y: bar.y, w: bar.width, h: bar.height };
  const run = {
    id: "cable",
    start: { x: bar.x - 8, y: bar.y - 60, side: "right", id: "from" },
    end: { x: bar.x - 8, y: bar.y + bar.height + 60, side: "right", id: "to" },
  } as const;
  expect(crossings(assignLanes([run], []).routes.get(run.id)!.points, [obstacle])).toBeGreaterThan(0);
  expect(crossings(assignLanes([run], [obstacle]).routes.get(run.id)!.points, [obstacle])).toBe(0);
});

test("sidebar edits undo and redo with the sheet without remapping nodes", () => {
  const snapshot: Snapshot = {
    schematic: {
      nodes: [{ id: "title-legacy", type: "titleblock", position: { x: 12, y: 32 }, data: {} }],
      edges: [], signals: [], grid: { snapToGrid: false, gridSize: 20 },
    },
    room: { room: blankProject().room!, items: [] },
  };
  const withSidebar = {
    ...snapshot,
    schematic: { ...snapshot.schematic, grid: { ...snapshot.schematic.grid, sheet: {
      ...defaultSheet, sidebar: 65, sidebarContent: newSidebar({ drawingNumber: "E-005" }),
    } } },
  };
  const history = createDocumentHistory();
  history.record(snapshot);
  history.record(withSidebar);
  expect(history.undo("schematic", withSidebar)).toEqual(snapshot.schematic);
  expect(history.redo("schematic", snapshot)?.grid.sheet).toEqual(withSidebar.schematic.grid.sheet);
  expect(history.undo("schematic", withSidebar)?.nodes).toBe(snapshot.schematic.nodes);
});

test("retained versions compare real drawing changes without counting sidebar-only edits", () => {
  const first = blankProject();
  first.settings.sheet = { ...defaultSheet, sidebar: 65, sidebarContent: newSidebar() };
  first.nodes.push({ id: "note", type: "memo", data: { text: "Existing" }, position: { x: 100, y: 100 } });
  first.nodes.push({ id: "remove", type: "memo", data: { text: "Remove" }, position: { x: 100, y: 300 } });
  const second = structuredClone(first);
  second.settings.sheet!.sidebarContent!.title.drawingNumber = "AV-100";
  second.nodes[0]!.position.x = 120;
  second.nodes[1] = { id: "add", type: "memo", data: { text: "Added" }, position: { x: 100, y: 400 } };
  second.settings.sheet!.sidebarContent!.logo = logo;
  const changes = compareVersions(first, second);
  expect(JSON.stringify(changes)).not.toContain(logo);
  expect(summarizeSidebarChanges(changes)).toEqual({ added: 1, removed: 1, changed: 0, layout: 1 });
});

test("the offline viewer embeds the same escaped sidebar SVG and reports overflow", () => {
  const sheet = { ...defaultSheet, sidebar: 65, sidebarContent: newSidebar({ drawingNumber: "AV-007" }) };
  const input = { nodes: [], edges: [], room: blankProject().room!, roomItems: [], absolute: () => ({ x: 0, y: 0 }) };
  expect(buildViewerHtml({ ...input, sheet })).toContain(layoutSidebar(sheet, t)!.svg);
  expect(buildViewerHtml(input)).not.toContain('data-sheet-sidebar=""');
  expect(() => buildViewerHtml({ ...input, sheet: { ...sheet, sidebar: 8 } })).toThrow(t("sheetSidebar.overflow"));
});

test("project reads expose the stored sheet and omit raw logo image bytes", () => {
  const sheet = { ...defaultSheet, sidebar: 65, sidebarContent: newSidebar({ drawingNumber: "AV-007" }) };
  sheet.sidebarContent.logo = logo;
  const project = { nodes: [], edges: [], room: blankProject().room!, roomItems: [] };
  const result = readProjectContext({ ...project, sheet });
  expect(result).toMatchObject({ sheet: { sidebar: 65, sidebarContent: {
    title: { drawingNumber: "AV-007" },
    sections: sheet.sidebarContent.sections,
    logo: { embedded: true, length: logo.length },
  } } });
  expect(JSON.stringify(result)).not.toContain(logo);
  expect(readProjectContext(project)).not.toHaveProperty("sheet");
});
