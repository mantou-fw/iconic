import type { Connection, Edge, Node } from "@xyflow/react";
import type { AVDeviceData, DevicePort } from "@/components/nodes/av-device-node";
import type { NetworkPlan } from "./network-plan";
import { orientConnection } from "./port-connection";

export const networkModes = ["access", "trunk", "routed"] as const;
export type NetworkMode = typeof networkModes[number];
export type PortRef = { deviceId: string; portId: string };

const endpoint = (link: Connection | Edge, end: "source" | "target"): PortRef | undefined => {
  const portId = end === "source" ? link.sourceHandle : link.targetHandle;
  return portId == null ? undefined : { deviceId: link[end], portId };
};
const samePort = (a?: PortRef, b?: PortRef) => a?.deviceId === b?.deviceId && a?.portId === b?.portId;
export const portKey = (port: PortRef) => JSON.stringify([port.deviceId, port.portId]);

const deviceData = (node?: Node) => node?.type === "database" ? node.data as unknown as AVDeviceData : undefined;
export const findPort = (node: Node | undefined, portId: string) => deviceData(node)?.ports?.find((port) => port.id === portId);

export function isNetworkSwitch(node: Node): boolean {
  const data = deviceData(node);
  return data?.networkSwitch ?? Boolean(data?.ports?.some(port => port.signal === "network")
    && (/^SW(?:[-_ ][\w-]+|\d+)?$/i.test(data.tag?.trim() ?? "") || /\bswitch\b/i.test(data.name ?? "")));
}

function deviceLabel(node?: Node) {
  const d = deviceData(node);
  return d?.tag?.trim() || d?.name?.trim() || node?.id;
}

function cableLabel(edge: Edge) {
  return typeof edge.data?.label === "string" && edge.data.label.trim() ? edge.data.label : null;
}

export function buildSwitchSchedule(nodes: Node[], edges: Edge[], plan?: NetworkPlan) {
  const interfaces = new Map(plan?.interfaces.map(item => [portKey(item), item]));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const byPort = new Map<string, { edge: Edge; peer?: PortRef }[]>();
  for (const edge of edges) {
    // A generic drawing arrow is not a scheduled cable. A real cable with an
    // unresolved endpoint still occupies its surviving physical jack.
    if (edge.type === "arrow") continue;
    const source = endpoint(edge, "source");
    const target = endpoint(edge, "target");
    for (const [at, peer] of [[source, target], [target, source]] as const) {
      if (!at) continue;
      const key = portKey(at);
      const links = byPort.get(key) ?? [];
      if (!links.some(link => link.edge.id === edge.id)) links.push({ edge, peer });
      byPort.set(key, links);
    }
  }
  return nodes.filter(isNetworkSwitch).map(node => {
    const d = deviceData(node)!;
    return {
      deviceId: node.id, tag: d.tag ?? "", name: d.name ?? "",
      ports: (d.ports ?? []).map((port: DevicePort) => {
        const key = portKey({ deviceId: node.id, portId: port.id });
        const planned = interfaces.get(key);
        const links = (byPort.get(key) ?? []).map(({ edge, peer }) => {
          const peerNode = peer && byId.get(peer.deviceId);
          const peerPort = peer && findPort(peerNode, peer.portId);
          return {
            cableId: edge.id, cableLabel: cableLabel(edge),
            peer: peer ? {
              ...peer, deviceLabel: deviceLabel(peerNode) ?? peer.deviceId,
              portLabel: peerPort?.label ?? null, resolved: Boolean(peerPort),
            } : null,
          };
        });
        return {
          portId: port.id, label: port.label, connector: port.connector ?? "",
          direction: port.dir, signal: port.signal,
          speedMbps: port.capabilities?.speedMbps ?? null, mode: port.assignment?.mode ?? null,
          address: planned ? planned.address : port.assignment?.address ?? null,
          vlan: planned?.vlan ?? port.assignment?.vlan ?? null,
          networkId: port.assignment?.networkId ?? null, addressMode: planned?.addressMode ?? port.assignment?.addressMode ?? null,
          trunkVlans: planned?.trunkVlans ?? port.assignment?.trunkVlans ?? [],
          status: links.length > 1 ? "conflict" as const : links.length ? "patched" as const : "spare" as const,
          links,
        };
      }),
    };
  });
}

export type SwitchSchedule = ReturnType<typeof buildSwitchSchedule>;
export type SwitchRow = SwitchSchedule[number]["ports"][number];

export function isPortOccupied(edges: Edge[], port: PortRef, except?: string) {
  return edges.some(edge => edge.id !== except && edge.type !== "arrow"
    && (samePort(endpoint(edge, "source"), port) || samePort(endpoint(edge, "target"), port)));
}

export type PatchError = "invalidPatch" | "busyPort" | "missingCable";

type PatchResult = { connection: Connection; error?: never } | { connection?: never; error: PatchError };

export function validatePatch(raw: Connection | Edge, getNode: (id: string) => Node | undefined, edges: Edge[], old?: Edge): PatchResult {
  const connection = orientConnection(raw, getNode);
  if (!connection) return { error: "invalidPatch" as const };

  const ports = [endpoint(connection, "source"), endpoint(connection, "target")].filter(port => port !== undefined);
  const oldPorts = old ? [endpoint(old, "source"), endpoint(old, "target")] : [];
  const protectsPhysicalPorts = [...ports, ...oldPorts].some(port => {
    if (!port) return false;
    const node = getNode(port.deviceId);
    return (node && isNetworkSwitch(node)) || findPort(node, port.portId)?.signal === "network";
  });
  if (protectsPhysicalPorts && ports.some(port => findPort(getNode(port.deviceId), port.portId)
    && !oldPorts.some(previous => samePort(previous, port)) && isPortOccupied(edges, port, old?.id))) {
    return { error: "busyPort" as const };
  }
  return { connection };
}

export function patchPort(at: PortRef, to: PortRef, cableId: string | undefined, getNode: (id: string) => Node | undefined, edges: Edge[]): PatchResult {
  const old = cableId === undefined ? undefined : edges.find(edge => edge.id === cableId && edge.type !== "arrow");
  if (cableId !== undefined && (!old || ![endpoint(old, "source"), endpoint(old, "target")].some(port => samePort(port, at)))) {
    return { error: "missingCable" as const };
  }
  const from = findPort(getNode(at.deviceId), at.portId);
  const peer = findPort(getNode(to.deviceId), to.portId);
  if (!from || !peer || from.signal !== peer.signal) return { error: "invalidPatch" as const };
  // Keep the fixed endpoint on its original side for a bidirectional cable.
  // Directional endpoints may still require the cable to flip.
  const fixed = { source: at.deviceId, sourceHandle: at.portId, target: to.deviceId, targetHandle: to.portId };
  const reverse = { source: fixed.target, sourceHandle: fixed.targetHandle, target: fixed.source, targetHandle: fixed.sourceHandle };
  return validatePatch(old && samePort(endpoint(old, "target"), at) ? reverse : fixed, getNode, edges, old);
}

export function patchCandidates(nodes: Node[], edges: Edge[], at: PortRef, cableId?: string) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  return nodes.flatMap(node => (deviceData(node)?.ports ?? []).flatMap(port => {
    const ref = { deviceId: node.id, portId: port.id };
    if (samePort(at, ref)) return [];
    const { error } = patchPort(at, ref, cableId, id => byId.get(id), edges);
    if (error && error !== "busyPort") return [];
    return [{ ref, label: `${deviceLabel(node)} · ${port.label || port.id}`, occupied: error === "busyPort" }];
  }));
}

export function replaceCable(edges: Edge[], old: Edge, connection: Connection): Edge[] {
  if (old.source === connection.source && old.target === connection.target
    && old.sourceHandle === connection.sourceHandle && old.targetHandle === connection.targetHandle) return edges;
  return edges.map(edge => edge.id === old.id ? { ...edge, ...connection } : edge);
}
