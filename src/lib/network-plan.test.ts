import { expect, test } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import type { DevicePort } from "@/components/nodes/av-device-node";
import { buildNetworkPlan, type InterfaceAssignment, type NetworkDefinition } from "./network-plan";
import { captureCanvas } from "./canvas-project";
import { checkDrawing } from "./drawing-checks";
import { DEFAULT_TOOL_SETTINGS } from "./db";
import { createDocumentHistory, type Snapshot } from "./history";
import { parseProject } from "./project";
import { DEFAULT_ROOM } from "./room";
import { buildSwitchSchedule } from "./switch-schedule";

function port(id: string, assignment?: InterfaceAssignment): DevicePort {
  return { id, label: id, connector: "RJ45", signal: "network", dir: "both", assignment };
}
function device(id: string, ports: DevicePort[], networkSwitch = false): Node {
  return { id, type: "database", position: { x: 0, y: 0 },
    data: { tag: id, name: id, manufacturer: "Demo", model: "Fixture", networkSwitch, ports } };
}
function patch(a: Node, aPort: string, b: Node, bPort: string): Edge {
  return { id: `${a.id}-${b.id}`, source: a.id, sourceHandle: aPort, target: b.id, targetHandle: bPort };
}
const stage: NetworkDefinition = { id: "stage", name: "Stage", cidr: "192.0.2.0/29", gateway: "192.0.2.1", vlan: 10, owner: "Production" };
const control = { ...stage, id: "control", name: "Control" };
const staticIP = (networkId: string, address = "192.0.2.2"): InterfaceAssignment => ({ networkId, address, addressMode: "static", mode: "access" });

test("per-interface scopes allow isolated overlapping IPs and flag collisions only inside the chosen network", () => {
  const dsp = device("DSP-01", [port("Dante", staticIP(stage.id)), port("Control", staticIP(control.id))]);
  const plan = buildNetworkPlan([dsp], [], [stage, control]);
  expect(plan.interfaces).toMatchObject([
    { deviceId: "DSP-01", portId: "Dante", networkId: "stage", vlan: 10, issues: ["unknownTopology"] },
    { deviceId: "DSP-01", portId: "Control", networkId: "control", vlan: 10, issues: ["unknownTopology"] },
  ]);
  expect(plan.networks.map(item => item.nextFreeAddress)).toEqual(["192.0.2.3", "192.0.2.3"]);
  const reassigned = device(dsp.id, [port("Dante", staticIP(stage.id)), port("Control", staticIP(stage.id))]);
  expect(buildNetworkPlan([reassigned], [], [stage, control]).interfaces.map(row => row.issues))
    .toEqual([["unknownTopology", "duplicateAddress"], ["unknownTopology", "duplicateAddress"]]);
  expect(checkDrawing([reassigned], [], [], [stage, control]).filter(item => item.ruleId === "network.duplicateAddress")
    .map(item => item.portId)).toEqual(["Dante", "Control"]);
});

test("validates CIDR boundaries and gateways and proposes only unreserved host addresses", () => {
  const wrong = { ...stage, gateway: "192.0.2.8" };
  const badNetwork = { ...stage, id: "bad", cidr: "192.0.2.1/29" };
  const badPrefix = { ...stage, id: "bad-prefix", cidr: "192.0.2.0/33" };
  const wide = { ...stage, id: "wide", cidr: "0.0.0.0/0", gateway: "0.0.0.1" };
  expect(buildNetworkPlan([], [], [wrong, badNetwork, badPrefix, wide]).networks).toMatchObject([
    { issues: ["gatewayMismatch"], nextFreeAddress: null },
    { issues: ["invalidPrefix"], nextFreeAddress: null },
    { issues: ["invalidPrefix"], nextFreeAddress: null },
    { issues: [], nextFreeAddress: "0.0.0.2" },
  ]);
  const tight = { ...stage, cidr: "192.0.2.0/30" };
  const assigned = device("DSP-01", [
    port("Gateway collision", staticIP(stage.id, "192.0.2.1")),
    port("Only free host", staticIP(stage.id)),
    port("Broadcast", staticIP(stage.id, "192.0.2.3")),
    port("Network ID", staticIP(stage.id, "192.0.2.0")),
    port("Bad host", staticIP(stage.id, "192.0.2.256")),
    port("No vlan", { mode: "access" }),
  ]);
  const plan = buildNetworkPlan([assigned], [], [tight]);
  expect(plan.networks[0]?.nextFreeAddress).toBeNull();
  expect(plan.interfaces.map(row => row.issues[0])).toEqual([
    "gatewayInUse", "unknownTopology", "addressOutsideSubnet", "addressOutsideSubnet", "invalidAddress", "missingAccessVlan",
  ]);
});

test("marks incomplete patches unknown and evaluates both ends of a direct trunk", () => {
  const trunkA = device("SW-A", [port("UP", { mode: "trunk", trunkVlans: [30, 10, 10] })], true);
  const trunkB = device("SW-B", [port("UP", { mode: "trunk", trunkVlans: [10] })], true);
  const link = patch(trunkA, "UP", trunkB, "UP");
  const result = buildNetworkPlan([trunkA, trunkB], [link]);
  expect(result.interfaces).toMatchObject([
    { trunkVlans: [10, 30], topology: "direct", issues: ["vlanMismatch"], links: [{ cableId: link.id, peer: { deviceId: "SW-B", portId: "UP" } }] },
    { trunkVlans: [10], topology: "direct", issues: ["vlanMismatch"] },
  ]);
  expect(buildNetworkPlan([trunkA], [link]).interfaces[0]).toMatchObject({ topology: "unknown", issues: ["unknownTopology"] });
  const access = device(trunkA.id, [port("UP", { mode: "access", vlan: 10, trunkVlans: [10, 30] })], true);
  const changed = buildNetworkPlan([access, trunkB], [link]);
  expect(changed.interfaces[0]).toMatchObject({ trunkVlans: [], topology: "direct", issues: [] });
  expect(buildSwitchSchedule([access, trunkB], [link], changed)[0]?.ports[0]?.trunkVlans).toEqual([]);
});

test("switch and interface reads use the same effective assignment for legacy IP, DHCP and inherited VLAN", () => {
  const sw = device("SW-01", [
    port("Legacy", { networkId: stage.id, address: "192.0.2.2", mode: "access" }),
    port("DHCP", { networkId: stage.id, address: "192.0.2.3", addressMode: "dhcp", mode: "access" }),
  ], true);
  const plan = buildNetworkPlan([sw], [], [stage]);
  const rows = buildSwitchSchedule([sw], [], plan)[0]!.ports;
  expect(rows).toMatchObject([
    { addressMode: "static", address: "192.0.2.2", vlan: 10, networkId: stage.id },
    { addressMode: "dhcp", address: null, vlan: 10, networkId: stage.id },
  ]);
  expect(plan.networks[0]?.nextFreeAddress).toBe("192.0.2.3");
});

test("round-trips stable network and port IDs and keeps assignments and network definitions undoable", () => {
  const switched = { ...stage, id: "stage-new", vlan: 30 };
  const initial = device("DSP", [port("ETH", staticIP(stage.id))]);
  const edited = device(initial.id, [port("ETH", staticIP(switched.id))]);
  const snapshot = (node: Node, networks: NetworkDefinition[]): Snapshot => ({
    schematic: { nodes: [node], edges: [], signals: [], grid: { ...DEFAULT_TOOL_SETTINGS, networks } },
    room: { room: DEFAULT_ROOM, items: [] },
  });
  const before = snapshot(initial, [stage]);
  const after = snapshot(edited, [stage, switched]);
  const history = createDocumentHistory();
  history.record(before);
  history.record(after);
  expect(history.undo("schematic", after)).toEqual(before.schematic);
  expect(history.redo("schematic", before)).toEqual(after.schematic);

  const exported = captureCanvas([edited], [], { ...DEFAULT_TOOL_SETTINGS, networks: [stage, switched] }, [], DEFAULT_ROOM, [], { x: 0, y: 0, zoom: 1 });
  const reopened = parseProject(JSON.stringify(exported));
  expect(reopened.settings.networks).toEqual([stage, switched]);
  expect(reopened.nodes[0]?.data.ports).toMatchObject([{ id: "ETH", assignment: { networkId: switched.id } }]);
  expect(() => parseProject(JSON.stringify({ ...exported, settings: { networks: [stage, stage] } }))).toThrow(/Identifier/);
  const legacy = parseProject(JSON.stringify({ ...exported, settings: {}, nodes: [device(initial.id, [port("ETH", { address: "192.0.2.2", vlan: 10 })])] }));
  expect(legacy.settings.networks).toBeUndefined();
  expect(legacy.nodes[0]?.data.ports).toMatchObject([{ id: "ETH", assignment: { address: "192.0.2.2", vlan: 10 } }]);
});
