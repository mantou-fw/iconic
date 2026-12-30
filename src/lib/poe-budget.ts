import type { Edge, Node } from "@xyflow/react";
import type { AVDeviceData, DevicePort } from "@/components/nodes/av-device-node";
import { assessClaims } from "./datasheet-review";
import { buildSwitchSchedule, findPort, portKey, type SwitchRow } from "./switch-schedule";
import type { PoeBudgetOverride, PoePortOverride } from "./poe-overrides";

type PoeRole = PoePortOverride["role"];
type Evidence = {
  basis: PoeBudgetOverride["basis"] | "unknown";
  origin: "override" | "reviewed" | "legacy" | "unknown";
  source: string | null;
  uri?: string;
};
type PoeValue<T> = Evidence & { value: T | null };
export type PoeWatts = Evidence & { watts: number | null; unit: "W" };

const unknown: Evidence = { basis: "unknown", origin: "unknown", source: null };
const legacy: Evidence = { basis: "unknown", origin: "legacy", source: null };
const deviceData = (node: Node) => node.data as unknown as AVDeviceData;

function reviewedValue<T extends string | number>(
  data: AVDeviceData, claims: Parameters<typeof assessClaims<T>>[0], value?: T,
): PoeValue<T> {
  const { claim } = assessClaims(claims);
  if (claim && (value === undefined || claim.value === value)) {
    const source = data.provenance?.sources[claim.source];
    return {
      value: claim.value, basis: claim.basis, origin: "reviewed",
      source: source?.label ?? null, uri: source?.uri,
    };
  }
  return { value: value ?? null, ...(value === undefined ? unknown : legacy) };
}

function wattsOf({ value, ...evidence }: PoeValue<number>): PoeWatts {
  return { ...evidence, watts: value, unit: "W" };
}

function overriddenWatts(override: PoeBudgetOverride): PoeWatts {
  return { watts: override.watts, unit: override.unit, basis: override.basis, source: override.source, origin: "override" };
}

export function readPoeBudget(data: AVDeviceData): PoeWatts {
  if (data.poeBudgetOverride) return overriddenWatts(data.poeBudgetOverride);
  return wattsOf(reviewedValue(data, data.datasheetReview?.poeBudgetWatts, data.powerCapabilities?.poeBudgetWatts));
}

export function readPoePort(data?: AVDeviceData, port?: DevicePort): { role: PoeValue<PoeRole>; power: PoeWatts } {
  if (!port || !data) return { role: { value: null, ...unknown }, power: { ...unknown, watts: null, unit: "W" } };
  const override = port.poeOverride;
  if (override) return {
    role: { value: override.role, basis: override.basis, source: override.source, origin: "override" },
    power: overriddenWatts(override),
  };
  const review = data.datasheetReview?.ports.find(item => item.key === (port.libraryPortId ?? port.id));
  const power = port.capabilities?.power;
  const role = reviewedValue(data, review?.poeRole, power?.role);
  const matchingClaims = role.origin === "reviewed" ? review?.poeWatts : undefined;
  return {
    role,
    power: wattsOf(role.value === "source" || role.value === "sink"
      ? reviewedValue(data, matchingClaims, power?.watts)
      : { value: null, ...unknown }),
  };
}

type PortIssue = "portCannotSupply" | "portLimitExceeded" | "unknownLoad" | "unknownPortRole" | "unknownPortLimit" | "patchConflict" | "unknownPatchDirection";
type SwitchIssue = "aggregateOverload" | "unknownBudget" | "unknownLoad" | "unknownPatchDirection";
type ConnectionResult = SwitchRow["links"][number] & { demand: PoeWatts; counted: boolean; issues: PortIssue[] };

function assessConnection(
  link: SwitchRow["links"][number], localRole: PoeRole | null, peerRole: PoeRole | null, peerPower: PoeWatts,
): ConnectionResult {
  // A source-to-source uplink does not request power. A switch can also be a
  // powered endpoint itself, in which case its upstream supply owns the load.
  const counted = peerRole === "sink" || (peerRole === null && localRole !== "sink");
  const issues: PortIssue[] = [];
  if (counted) {
    if (localRole === null) issues.push("unknownPortRole");
    else if (localRole !== "source" && peerRole === "sink") issues.push("portCannotSupply");
    if (peerPower.watts === null) issues.push("unknownLoad");
  }
  return { ...link, counted, demand: peerPower, issues };
}

const powerTotal = (values: number[]) => Number(values.reduce((sum, value) => sum + value, 0).toFixed(9));
const subtract = (capacity: number | null, demand: number) =>
  capacity === null ? null : Number((capacity - demand).toFixed(9));

function resultAmounts(capacity: number | null, knownDemandWatts: number, unknownLoadCount: number, unresolvedPatchCount: number) {
  const knownRemainingWatts = subtract(capacity, knownDemandWatts);
  return {
    knownDemandWatts, unknownLoadCount, unresolvedPatchCount, knownRemainingWatts,
    remainingWatts: unknownLoadCount === 0 && unresolvedPatchCount === 0 ? knownRemainingWatts : null,
  };
}

/** Use the current patch and reviewed/project-local inputs for Network, reports and MCP. */
export function calculatePoe(nodes: Node[], edges: Edge[]) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const schedule = buildSwitchSchedule(nodes, edges);
  const switchIds = new Set(schedule.map(item => item.deviceId));
  const switches = schedule.map(({ deviceId, tag, name, ports }) => {
    const node = byId.get(deviceId)!;
    const device = deviceData(node);
    const budget = readPoeBudget(device);
    const poePorts = ports.filter(port => port.signal === "network").map(port => {
      const { role, power } = readPoePort(device, findPort(node, port.portId));
      const limit = role.value === "none" || role.value === "sink"
        ? wattsOf({ ...role, value: 0 })
        : power;
      const connections: ConnectionResult[] = [];
      const seen = new Set<string>();
      for (const link of port.links) {
        const peer = link.peer;
        const key = peer?.resolved ? portKey(peer) : link.cableId;
        if (seen.has(key)) continue;
        seen.add(key);
        const peerNode = peer ? byId.get(peer.deviceId) : undefined;
        const peerPort = peer ? findPort(peerNode, peer.portId) : undefined;
        // PoE applies only to the switch's network patch, including unresolved
        // peers that need attention. Non-network ports are not PoE endpoints.
        if (peerPort && peerPort.signal !== "network") continue;
        const resolved = readPoePort(peerNode ? deviceData(peerNode) : undefined, peerPort);
        if (peer && switchIds.has(peer.deviceId)) {
          const bothUnknown = role.value === null && resolved.role.value === null;
          const bothSinks = role.value === "sink" && resolved.role.value === "sink";
          if (bothUnknown || bothSinks) {
            // Retain the stable physical link at both ends without assigning
            // a load to either switch when no supplying side can be resolved.
            connections.push({ ...link, counted: false, demand: resolved.power,
              issues: [bothUnknown ? "unknownPatchDirection" : "portCannotSupply"] });
            continue;
          }
        }
        connections.push(assessConnection(link, role.value, resolved.role.value, resolved.role.value === "sink"
          ? resolved.power : wattsOf({ ...resolved.role, value: resolved.role.value === null ? null : 0 })));
      }
      const loads = connections.filter(link => link.counted);
      const amounts = resultAmounts(limit.watts, powerTotal(loads.map(link => link.demand.watts ?? 0)),
        loads.filter(link => link.demand.watts === null).length,
        connections.filter(link => link.issues.includes("unknownPatchDirection")).length);
      const issues = new Set<PortIssue>(connections.flatMap(link => link.issues));
      if (port.status === "conflict") issues.add("patchConflict");
      if (role.value === "source" && limit.watts === null && loads.length) issues.add("unknownPortLimit");
      if (role.value === "source" && (amounts.knownRemainingWatts ?? 0) < 0) issues.add("portLimitExceeded");
      return { portId: port.portId, label: port.label, role, limit, ...amounts, issues: [...issues], connections };
    });
    const unresolvedPatches = new Set(poePorts.flatMap(port => port.connections.flatMap(link =>
      link.issues.includes("unknownPatchDirection") ? [link.cableId] : [])));
    const amounts = resultAmounts(budget.watts, powerTotal(poePorts.map(port => port.knownDemandWatts)),
      poePorts.reduce((count, port) => count + port.unknownLoadCount, 0), unresolvedPatches.size);
    const issues: SwitchIssue[] = [];
    if (budget.watts === null) issues.push("unknownBudget");
    if (amounts.unknownLoadCount) issues.push("unknownLoad");
    if (amounts.unresolvedPatchCount) issues.push("unknownPatchDirection");
    if ((amounts.knownRemainingWatts ?? 0) < 0) issues.push("aggregateOverload");
    return { deviceId, tag, name, budget, ...amounts, issues, ports: poePorts };
  });
  return { unit: "W" as const, switches };
}

export type PoeReport = ReturnType<typeof calculatePoe>;
