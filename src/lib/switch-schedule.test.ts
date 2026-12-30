import { expect, test } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import type { DevicePort } from "@/components/nodes/av-device-node";
import { validateActions } from "../../desktop/commands.mjs";
import { captureCanvas } from "./canvas-project";
import { DEFAULT_TOOL_SETTINGS } from "./db";
import { createDocumentHistory, type Snapshot } from "./history";
import { parseProject } from "./project";
import { DEFAULT_ROOM } from "./room";
import { buildSwitchSchedule, isNetworkSwitch, patchCandidates, patchPort, replaceCable, validatePatch } from "./switch-schedule";

const port = (id: string, dir: DevicePort["dir"] = "both", rest?: Partial<DevicePort>): DevicePort =>
  ({ id, label: id, connector: "RJ45", signal: "network", dir, ...rest });
const device = (id: string, tag: string, ports: DevicePort[], networkSwitch?: boolean): Node =>
  ({ id, type: "database", position: { x: 0, y: 0 }, data: { tag, name: tag, manufacturer: "", model: "", ports, networkSwitch } });
const switchA = device("rack A", "SW-01", [
  port("Uplink 1", "both", { capabilities: { speedMbps: 10000 }, assignment: { mode: "trunk", vlan: 12 } }),
  port("Uplink 2"), port("Console", "in", { signal: "control" }),
]);
const switchB = device("rack B", "Switch B", [port("Uplink 1"), port("Uplink 2")]);
const player = device("player", "Player", [port("Network", "out")]);
const nodes = [switchA, switchB, player];
const uplink: Edge = {
  id: "existing stable ID", type: "labeled", source: switchB.id, sourceHandle: "Uplink 1",
  target: switchA.id, targetHandle: "Uplink 1", data: { label: "C-17", midX: 100 },
};
const getNode = (id: string) => nodes.find(node => node.id === id);
const at = (deviceId: string, portId: string) => ({ deviceId, portId });

test("includes every physical switch port once and reports a bidirectional uplink from both ends", () => {
  const arrow = { ...uplink, id: "annotation", type: "arrow", sourceHandle: "Uplink 2", targetHandle: "Uplink 2" };
  const [a, b] = buildSwitchSchedule(nodes, [uplink, arrow]);
  expect(a!.ports.map(row => [row.portId, row.status])).toEqual([
    ["Uplink 1", "patched"], ["Uplink 2", "spare"], ["Console", "spare"],
  ]);
  expect(a!.ports[0]).toMatchObject({ direction: "both", speedMbps: 10000, mode: "trunk", vlan: 12, links: [
    { cableId: uplink.id, cableLabel: "C-17", peer: { deviceId: switchB.id, portId: "Uplink 1", resolved: true } },
  ] });
  expect(b!.ports[0]).toMatchObject({ speedMbps: null, links: [{ cableId: uplink.id, peer: { deviceId: switchA.id } }] });
  expect(a!.ports[1]).toMatchObject({ speedMbps: null, mode: null, links: [] });
});

test("moves a cable from the table and drawing with stable identifiers and one undo/redo step", () => {
  const edges = [uplink];
  const peer = at(switchB.id, "Uplink 1");
  const next = at(switchA.id, "Uplink 2");
  const table = patchPort(peer, next, uplink.id, getNode, edges);
  const drawing = validatePatch({ ...uplink, targetHandle: next.portId }, getNode, edges, uplink);
  expect(table).toEqual(drawing);
  const updated = replaceCable(edges, uplink, table.connection!);
  expect(updated[0]).toEqual({ ...uplink, targetHandle: "Uplink 2" });
  expect(buildSwitchSchedule(nodes, updated)[0]!.ports.map(row => row.status)).toEqual(["spare", "patched", "spare"]);
  const history = createDocumentHistory();
  const snapshot = (edges: Edge[]): Snapshot => ({ schematic: {
    nodes, edges, signals: [], grid: DEFAULT_TOOL_SETTINGS,
  }, room: { room: DEFAULT_ROOM, items: [] } });
  history.record(snapshot(edges));
  history.record(snapshot(updated));
  expect(history.undo("schematic", snapshot(updated))?.edges).toEqual(edges);
  expect(history.undo("schematic", snapshot(edges))).toBeUndefined();
  expect(history.redo("schematic", snapshot(edges))?.edges).toEqual(updated);
});

test("rejects occupied endpoints in both directions and includes conflicts from old data", () => {
  const extra: Edge = { id: "old-double-booking", source: player.id, sourceHandle: "Network", target: switchA.id, targetHandle: "Uplink 1" };
  const candidate = { ...uplink, sourceHandle: "Uplink 2", targetHandle: "Uplink 2" };
  expect(validatePatch(extra, getNode, [uplink])).toEqual({ error: "busyPort" });
  expect(validatePatch({ ...candidate, targetHandle: "Uplink 1" }, getNode, [uplink])).toEqual({ error: "busyPort" });
  expect(patchPort(at(switchA.id, "Uplink 2"), at(switchB.id, "Uplink 1"), undefined, getNode, [uplink])).toEqual({ error: "busyPort" });
  expect(patchPort(at(switchA.id, "Uplink 2"), at(player.id, "Network"), uplink.id, getNode, [uplink])).toEqual({ error: "missingCable" });
  const contested = buildSwitchSchedule(nodes, [uplink, extra])[0]!;
  expect(contested.ports[0]).toMatchObject({ status: "conflict", links: [{ cableId: uplink.id }, { cableId: extra.id }] });
  expect(patchCandidates(nodes, [uplink], at(switchA.id, "Uplink 2"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: at(switchB.id, "Uplink 1"), occupied: true }),
    expect.objectContaining({ ref: at(switchB.id, "Uplink 2"), occupied: false }),
  ]));
});

test("uses existing project format and round-trips explicit switch settings, cable IDs, and assignments", () => {
  const project = captureCanvas(nodes.map(node => node.id === switchA.id ? { ...node, data: { ...node.data, networkSwitch: false } } : node),
    [uplink], DEFAULT_TOOL_SETTINGS, [], DEFAULT_ROOM, [], { x: 0, y: 0, zoom: 1 });
  const restored = parseProject(JSON.stringify(project));
  expect(restored.version).toBe(1);
  expect(restored.edges[0]).toMatchObject({ id: uplink.id, sourceHandle: uplink.sourceHandle, targetHandle: uplink.targetHandle });
  expect(restored.nodes[0]?.data).toMatchObject({ networkSwitch: false, ports: [
    expect.objectContaining({ id: "Uplink 1", assignment: { mode: "trunk", vlan: 12 } }),
    expect.objectContaining({ id: "Uplink 2" }),
    expect.objectContaining({ id: "Console" }),
  ] });
  expect(isNetworkSwitch({ ...switchA, data: restored.nodes[0]!.data })).toBe(false);
  expect(isNetworkSwitch(device("odd", "Unclassified", [port("Ethernet")], true))).toBe(true);
  expect(validateActions([{ type: "get_switch_schedule" }])).toEqual([{ type: "get_switch_schedule" }]);
  expect(() => validateActions([{ type: "get_switch_schedule", portId: "ignored" }])).toThrow();
});
