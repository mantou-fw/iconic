import type { Edge, Node } from "@xyflow/react";
import type { AVDeviceData } from "@/components/nodes/av-device-node";
import { deviceIdentities, deviceLinkNeedsReview, tagKey, type DeviceLink } from "./device-identity";
import type { RoomItem } from "./room";
import { buildNetworkPlan, type NetworkDefinition } from "./network-plan";

export type DrawingFinding = {
  kind: "node" | "edge" | "room-item";
  id: string;
  portId?: string;
  label: string;
  severity: "error" | "warning" | "info";
  message: string;
  ruleId: string;
  remedy: string;
  details?: string[];
  canExplain?: boolean;
  explanation?: string;
};

function counts(values: string[]) {
  const result = new Map<string, number>();
  for (const value of values) {
    const key = tagKey(value);
    if (key) result.set(key, (result.get(key) ?? 0) + 1);
  }
  return result;
}

export function checkDrawing(nodes: Node[], edges: Edge[], roomItems: RoomItem[], networks?: NetworkDefinition[]): DrawingFinding[] {
  const findings: DrawingFinding[] = [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const devices = deviceIdentities(nodes);
  const deviceTags = new Map(devices.map(({ id, tag }) => [id, tag]));
  const tagCounts = counts(devices.map(({ tag }) => tag));
  const isCable = (edge: Edge) =>
    edge.type === "labeled" || deviceTags.has(edge.source) || deviceTags.has(edge.target);
  const cableCounts = counts(edges.filter(isCable).map((edge) => tagKey(edge.data?.label)));

  for (const { id, tag, name } of devices) {
    const object = { kind: "node" as const, id, label: tag || name || id };
    const data = byId.get(id)!.data as unknown as AVDeviceData;
    if (!tagKey(tag)) findings.push({ ...object, severity: "error", ruleId: "device.tag.missing", message: "Device tag is missing.", remedy: "Assign a unique device tag." });
    else if ((tagCounts.get(tagKey(tag)) ?? 0) > 1) findings.push({ ...object, severity: "error", ruleId: "device.tag.duplicate", message: "Device tag is duplicated.", remedy: "Rename one of the devices sharing this tag." });
    if (!data.manufacturer?.trim() || !data.model?.trim()) {
      findings.push({ ...object, severity: "warning", ruleId: "device.model", message: "Manufacturer or model is unknown.", remedy: "Confirm the manufacturer and model from the datasheet." });
    }
    if (data.provenance?.assumptions.length) {
      findings.push({ ...object, severity: "info", ruleId: "device.assumptions", message: "Review assumptions from the import.", remedy: "Verify these assumptions against the source.", details: data.provenance.assumptions });
    }
  }

  for (const node of nodes) {
    if (node.type !== "rack" || !Array.isArray(node.data.items)) continue;
    const items = node.data.items as Array<DeviceLink & { label: string }>;
    const unresolved = items.filter((item) => deviceLinkNeedsReview(item, deviceTags));
    if (unresolved.length) findings.push({
      kind: "node", id: node.id, label: String(node.data.name || node.id),
      severity: "warning", ruleId: "link.unresolved", message: "Review unresolved equipment links.", remedy: "Open Review device references and choose a device.", details: unresolved.map((item) => item.label),
    });
  }
  for (const item of roomItems) {
    if (deviceLinkNeedsReview(item, deviceTags)) findings.push({
      kind: "room-item", id: item.id, label: item.label, severity: "warning", ruleId: "link.unresolved", message: "Review unresolved equipment links.", remedy: "Open Review device references and choose a device.",
    });
  }

  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    const out = source?.type === "database"
      ? (source.data as unknown as AVDeviceData).ports?.find((port) => port.id === edge.sourceHandle && port.dir !== "in")
      : undefined;
    const input = target?.type === "database"
      ? (target.data as unknown as AVDeviceData).ports?.find((port) => port.id === edge.targetHandle && port.dir !== "out")
      : undefined;
    const label = typeof edge.data?.label === "string" ? edge.data.label : "";
    const object = { kind: "edge" as const, id: edge.id, label: label || edge.id };
    if (!source || !target || (source.type === "database" && !out) || (target.type === "database" && !input)) {
      findings.push({ ...object, severity: "error", ruleId: "cable.endpoint", message: "Connection has an unresolved endpoint.", remedy: "Reconnect the cable to an existing compatible port." });
    }
    // Generic diagram arrows do not represent scheduled AV cables.
    if (!isCable(edge)) continue;
    if (!tagKey(label)) findings.push({ ...object, severity: "warning", ruleId: "cable.id.missing", message: "Cable identifier is missing.", remedy: "Edit the cable label to assign an ID." });
    else if ((cableCounts.get(tagKey(label)) ?? 0) > 1) findings.push({ ...object, severity: "error", ruleId: "cable.id.duplicate", message: "Cable identifier is duplicated.", remedy: "Give each cable a different ID." });
    if (out && input && out.signal !== input.signal) {
      const explanation = typeof edge.data?.reviewExplanation === "string" ? edge.data.reviewExplanation.trim() : "";
      findings.push({
        ...object, severity: explanation ? "info" : "warning", ruleId: "cable.signal", message: "Endpoint signal classes differ.", remedy: "Check the ports or document the converter below.",
        details: [out.signal, input.signal], canExplain: true, explanation,
      });
    }
  }
  for (const row of buildNetworkPlan(nodes, edges, networks).interfaces) {
    const planned = row.networkId || row.mode || row.addressMode || row.vlan != null;
    for (const issue of row.issues) {
      if (issue === "unknownTopology" && !planned) continue;
      findings.push({
        kind: "node", id: row.deviceId, portId: row.portId, label: `${row.deviceLabel} · ${row.portLabel}`,
        severity: issue === "unknownNetwork" || issue === "unknownTopology" ? "warning" : "error",
        ruleId: `network.${issue}`, message: `networkPlan.issue.${issue}`, remedy: "networkPlan.reviewRemedy",
      });
    }
  }
  return findings;
}

// The cache is owned by one canvas. A pan may rerender the canvas without
// changing any inputs used by the rules.
export function createInspector(run = checkDrawing) {
  let last: Parameters<typeof checkDrawing> | undefined;
  let findings: DrawingFinding[] = [];
  return (...args: Parameters<typeof checkDrawing>) => {
    if (!last || args.some((input, index) => input !== last![index])) {
      findings = run(...args);
      last = args;
    }
    return findings;
  };
}
