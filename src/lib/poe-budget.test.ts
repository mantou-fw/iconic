import "fake-indexeddb/auto";
import { Database } from "@couchbase/lite-js";
import type { Edge, Node } from "@xyflow/react";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, test } from "vitest";
import { validateActions } from "../../desktop/commands.mjs";
import switchFixture from "../../examples/datasheets/switch.json";
import endpointFixture from "../../examples/datasheets/endpoint.json";
import type { AVDeviceData, DevicePort } from "@/components/nodes/av-device-node";
import { blankProject } from "./canvas-project";
import { approvedDefinition, readReview } from "./datasheet-review";
import { createDocumentHistory, type Snapshot } from "./history";
import { calculatePoe, readPoeBudget, readPoePort } from "./poe-budget";
import { applyPoeOverride, type PoeBudgetOverride, type PoePortOverride } from "./poe-overrides";
import { parseProject, type ProjectFile } from "./project";
import { ProjectCatalog, ProjectSession } from "./project-store";
import { deviceDefinition, instantiateDevice } from "./reusable-library";
import { patchPort, replaceCable } from "./switch-schedule";

const watts = (value: number | null, basis: PoeBudgetOverride["basis"] = "measured"): PoeBudgetOverride =>
  ({ watts: value, unit: "W", basis, source: "Lab fixture" });
const override = (role: PoePortOverride["role"], value: number | null): PoePortOverride =>
  ({ ...watts(value), role });
const port = (id: string, power?: PoePortOverride): DevicePort => ({
  id, label: id, signal: "network", connector: "RJ45", dir: "both", poeOverride: power,
});
const device = (id: string, ports: DevicePort[], power?: number): Node => ({
  id, type: "database", position: { x: 0, y: 0 },
  data: { v: 2, name: id, tag: id, ports, manufacturer: "", model: "", networkSwitch: power !== undefined,
    poeBudgetOverride: power === undefined ? undefined : watts(power) },
});
const cable = (id: string, source: string, sourceHandle: string, target: string, targetHandle = "net"): Edge =>
  ({ id, source, sourceHandle, target, targetHandle, type: "labeled" });

function plan() {
  const nodes = [
    device("SW-01", [port("P1", override("source", 60)), port("P2", override("source", 60)),
      port("P3", override("source", 60)), port("P4", override("source", 60)), port("P5", override("none", null)),
      port("P6", override("source", 90))], 120),
    device("PD-01", [port("net", override("sink", 72))]),
    device("PD-02", [port("net", override("sink", 40))]),
    device("PD-03", [port("net", override("sink", 40))]),
    device("PD-04", [port("net", override("sink", null))]),
  ];
  const edges = [
    cable("C1", "SW-01", "P1", "PD-01"),
    cable("C2", "SW-01", "P2", "PD-02"),
    cable("C3", "PD-03", "net", "SW-01", "P3"),
  ];
  return { nodes, edges };
}

const first = (nodes: Node[], edges: Edge[]) => calculatePoe(nodes, edges).switches[0]!;

describe("live PoE budgets", () => {
  test("shows 152 W requested against 120 W and a distinct 12 W deficit on one port", () => {
    const { nodes, edges } = plan();
    const result = first(nodes, edges);
    expect(result).toMatchObject({
      deviceId: "SW-01", budget: { watts: 120, unit: "W", basis: "measured", origin: "override", source: "Lab fixture" },
      knownDemandWatts: 152, remainingWatts: -32, issues: ["aggregateOverload"],
    });
    expect(result.ports[0]).toMatchObject({
      portId: "P1", knownDemandWatts: 72, remainingWatts: -12, issues: ["portLimitExceeded"],
      connections: [{ cableId: "C1", peer: { deviceId: "PD-01", portId: "net" } }],
    });
    expect(result.ports[2]).toMatchObject({ portId: "P3", knownDemandWatts: 40, remainingWatts: 20, issues: [] });
    expect(result.ports[5]).toMatchObject({ portId: "P6", knownDemandWatts: 0, remainingWatts: 90 });
  });

  test("keeps incomplete headroom unknown and repatches the same stable cable to a compatible port", () => {
    const { nodes, edges } = plan();
    edges.push(cable("C4", "SW-01", "P4", "PD-04"));
    const incomplete = first(nodes, edges);
    expect(incomplete).toMatchObject({ unknownLoadCount: 1, remainingWatts: null, knownRemainingWatts: -32 });
    expect(incomplete.issues).toEqual(["unknownLoad", "aggregateOverload"]);
    expect(incomplete.ports[3]).toMatchObject({ unknownLoadCount: 1, remainingWatts: null, issues: ["unknownLoad"] });
    const changed = patchPort({ deviceId: "PD-01", portId: "net" }, { deviceId: "SW-01", portId: "P6" }, "C1",
      id => nodes.find(node => node.id === id), edges);
    expect(changed.error).toBeUndefined();
    const repatched = first(nodes, replaceCable(edges, edges[0]!, changed.connection!));
    expect(repatched).toMatchObject({ knownDemandWatts: 152, remainingWatts: null, unknownLoadCount: 1 });
    expect(repatched.ports[0]).toMatchObject({ knownDemandWatts: 0, remainingWatts: 60, issues: [] });
    expect(repatched.ports[5]).toMatchObject({
      knownDemandWatts: 72, remainingWatts: 18, issues: [], connections: [{ cableId: "C1" }],
    });
    const noKnownOverload = first(nodes, edges.filter(edge => edge.id === "C3" || edge.id === "C4"));
    expect(noKnownOverload).toMatchObject({ remainingWatts: null, knownRemainingWatts: 80, issues: ["unknownLoad"] });
  });

  test("treats non-supplying ports as incompatible and counts duplicate link references once", () => {
    const { nodes } = plan();
    const duplicate = cable("C1", "SW-01", "P5", "PD-01");
    const duplicateDifferentId = cable("C2", "PD-01", "net", "SW-01", "P5");
    const edges = [duplicate, duplicate, duplicateDifferentId,
      { ...cable("arrow", "SW-01", "P2", "PD-02"), type: "arrow" }];
    const result = first(nodes, edges);
    expect(result.knownDemandWatts).toBe(72);
    expect(result.ports[4]).toMatchObject({ knownDemandWatts: 72, issues: ["portCannotSupply", "patchConflict"] });
    expect(result.ports[4]?.connections).toHaveLength(1);
    expect(result.ports[1]?.knownDemandWatts).toBe(0);
  });

  test("counts power for a switch-to-switch cable on the supplying switch only", () => {
    const nodes = [
      device("SW-1", [port("port", override("source", 60)), port("uplink", override("source", 60))], 120),
      device("SW-2", [port("port", override("sink", 30)), port("uplink", override("source", 60))], 60),
    ];
    const result = calculatePoe(nodes, [cable("powered", "SW-2", "port", "SW-1", "port"),
      cable("uplink", "SW-1", "uplink", "SW-2", "uplink")]);
    expect(result.switches.map(sw => sw.knownDemandWatts)).toEqual([30, 0]);
    expect(result.switches.every(sw => sw.issues.length === 0)).toBe(true);
    expect(result.switches[0]?.ports[1]?.connections[0]).toMatchObject({ counted: false, demand: { watts: 0 } });
  });

  test("reports an unknown switch uplink without attributing the same load to both switches", () => {
    const nodes = [device("SW-1", [port("p1")], 120), device("SW-2", [port("p2")], 120)];
    const report = calculatePoe(nodes, [cable("uplink", "SW-1", "p1", "SW-2", "p2")]);
    for (const sw of report.switches) {
      expect(sw).toMatchObject({ knownDemandWatts: 0, unknownLoadCount: 0, unresolvedPatchCount: 1,
        remainingWatts: null, issues: ["unknownPatchDirection"] });
      expect(sw.ports[0]?.connections[0]).toMatchObject({ cableId: "uplink", counted: false });
    }
  });

  test("reuses reviewed evidence by stable jack key and leaves unsupported claims unresolved", () => {
    const reviewed = approvedDefinition(readReview(switchFixture));
    const source = instantiateDevice(reviewed, "SW-01", () => crypto.randomUUID());
    expect(readPoeBudget(source)).toMatchObject({ watts: 60, basis: "published", origin: "reviewed", source: "Example switch installation guide, p. 4" });
    expect(readPoePort(source, source.ports[0])).toMatchObject({ power: { watts: 30, source: "Example switch datasheet, p. 2" } });
    expect(readPoePort(source, source.ports[2]).role.value).toBe("none");
    const endpoint = approvedDefinition(readReview(endpointFixture));
    expect(readPoePort(endpoint, endpoint.ports[0])).toMatchObject({ role: { value: "sink" }, power: { watts: null, basis: "unknown" } });
    const changedRole = { ...source.ports[0]!, capabilities: { power: { role: "sink" as const } } };
    expect(readPoePort(source, changedRole).power.watts).toBeNull();
  });

  test("validates override inputs and the read-only bridge command", () => {
    const { nodes, edges } = plan();
    expect(() => applyPoeOverride(nodes, { deviceId: "SW-01", value: watts(-1) })).toThrow();
    expect(() => applyPoeOverride(nodes, { deviceId: "SW-01", value: { ...watts(10), source: " " } })).toThrow();
    expect(() => applyPoeOverride(nodes, { deviceId: "SW-01", portId: "P5", value: override("none", 10) })).toThrow();
    expect(applyPoeOverride(nodes, { deviceId: "SW-01", value: watts(120) })).toBe(nodes);
    expect(applyPoeOverride(nodes, { deviceId: "SW-01", portId: "P1", value: override("source", 60) })).toBe(nodes);
    expect(applyPoeOverride(nodes, { deviceId: "SW-01", portId: "missing", value: override("source", 0) })).toBe(nodes);
    const zero = applyPoeOverride(nodes, { deviceId: "SW-01", value: watts(0, "assumed") });
    expect(first(zero, edges).remainingWatts).toBe(-152);
    const unknown = applyPoeOverride(zero, { deviceId: "SW-01", value: watts(null) });
    expect(first(unknown, edges)).toMatchObject({ knownDemandWatts: 152, remainingWatts: null, issues: ["unknownBudget"] });
    expect(() => validateActions([{ type: "calculate_poe" }])).not.toThrow();
    expect(() => validateActions([{ type: "calculate_poe", replace: true }])).toThrow();
  });

  test("retains a matched port override across library refresh and keeps project overrides out of templates", () => {
    const definition = approvedDefinition(readReview(switchFixture));
    const saved = instantiateDevice(definition, "SW-NEW", () => crypto.randomUUID());
    saved.poeBudgetOverride = watts(0);
    saved.ports[0]!.poeOverride = override("source", 42);
    const template = deviceDefinition(saved, []);
    expect(template).toMatchObject({ kind: "device" });
    if (template.kind !== "device") throw new Error("Expected a device");
    expect(template.device.poeBudgetOverride).toBeUndefined();
    expect(template.device.ports[0]?.poeOverride).toBeUndefined();
    const upgraded = instantiateDevice(definition, saved.tag, () => "unused", saved.ports);
    expect(upgraded.ports[0]).toMatchObject({ id: saved.ports[0]!.id, poeOverride: override("source", 42) });
    expect(readPoePort(upgraded, upgraded.ports[0]).power.watts).toBe(42);
    expect(() => instantiateDevice({ ...definition, ports: definition.ports.slice(1) }, saved.tag, () => "unused", saved.ports))
      .toThrow("datasheetReview.assignedPort");
  });

  test("round trips projects, restores a retained version and records overrides in undo/redo", async () => {
    Database.useIndexedDB(indexedDB, IDBKeyRange);
    const { nodes, edges } = plan();
    const withEdits = applyPoeOverride(nodes, { deviceId: "SW-01", value: watts(160) });
    const blank = blankProject();
    const project = (nodes: Node[]): ProjectFile => parseProject(JSON.stringify({
      ...blank,
      nodes,
      edges,
    }));
    const initial = project(nodes);
    const edited = project(withEdits);
    expect(first(edited.nodes, edited.edges).remainingWatts).toBe(8);
    expect(() => project([{ ...nodes[0]!, data: { poeBudgetOverride: { ...watts(1), unit: "mW" } } }])).toThrow(/poeBudgetOverride/);
    const before = (nodes: Node[]): Snapshot => ({
      schematic: { nodes, edges, signals: [], grid: blank.settings },
      room: { room: blank.room!, items: [] },
    });
    const history = createDocumentHistory();
    history.record(before(nodes));
    history.record(before(withEdits));
    expect(first(history.undo("schematic", before(withEdits))!.nodes, edges).remainingWatts).toBe(-32);
    expect(first(history.redo("schematic", before(nodes))!.nodes, edges).remainingWatts).toBe(8);
    const catalog = await ProjectCatalog.open();
    const session = await catalog.create("PoE budget", initial);
    const entry = session.entry;
    try {
      await session.checkpoint(initial, "Original supply");
      const version = (await session.versions())[0]!;
      await session.save(edited);
      await session.close();
      const reopened = await ProjectSession.open(entry);
      try {
        const working = await reopened.read();
        expect(first(working.nodes, working.edges).remainingWatts).toBe(8);
        const restored = await reopened.restore(version.id, working);
        expect(first(restored.nodes, restored.edges).remainingWatts).toBe(-32);
        expect(restored.edges.map(edge => edge.id)).toEqual(edges.map(edge => edge.id));
      } finally {
        await reopened.close();
      }
    } finally {
      await session.close();
      catalog.close();
      for (const item of await indexedDB.databases()) if (item.name) await Database.delete(item.name);
    }
  });
});
