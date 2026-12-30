import type { Edge, Node } from "@xyflow/react";
import type { DevicePort, AVDeviceData } from "@/components/nodes/av-device-node";
import { findPort, isNetworkSwitch, portKey, type NetworkMode, type PortRef } from "./switch-schedule";

export const addressModes = ["static", "dhcp"] as const;

export type NetworkDefinition = {
  id: string;
  name: string;
  cidr: string;
  gateway?: string;
  owner?: string;
  vlan?: number;
};

export type InterfaceAssignment = {
  networkId?: string;
  addressMode?: typeof addressModes[number];
  address?: string;
  mode?: NetworkMode;
  vlan?: number;
  trunkVlans?: number[];
};

type NetworkIssue = "invalidPrefix" | "gatewayMismatch" | "invalidVlan";
type InterfaceIssue = "unknownNetwork" | "unknownTopology" | "missingAccessVlan" | "missingTrunkVlans"
  | "vlanMismatch" | "missingAddress" | "invalidAddress" | "addressOutsideSubnet"
  | "gatewayInUse" | "duplicateAddress";

function ipv4(input: string | undefined): number | undefined {
  if (!input) return undefined;
  const octets = input.trim().split(".");
  if (octets.length !== 4 || octets.some(value => !/^(0|[1-9]\d{0,2})$/.test(value) || Number(value) > 255)) return undefined;
  return octets.reduce((address, octet) => address * 256 + Number(octet), 0);
}

function formatIPv4(address: number) {
  return [24, 16, 8, 0].map(shift => (address >>> shift) & 255).join(".");
}

function subnet(input: string) {
  const parts = input.trim().split("/");
  const address = ipv4(parts[0]);
  const prefix = parts[1];
  if (address === undefined || parts.length !== 2 || !prefix || !/^(0|[1-9]\d?)$/.test(prefix) || Number(prefix) > 32) return undefined;
  const size = 2 ** (32 - Number(prefix));
  if (address % size !== 0) return undefined;
  const reserved = size > 2 ? 1 : 0;
  return { first: address + reserved, last: address + size - 1 - reserved };
}

function isHost(range: ReturnType<typeof subnet>, address: number | undefined) {
  return range !== undefined && address !== undefined && address >= range.first && address <= range.last;
}

const validVlan = (vlan: number) => Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094;

export function isPlannableInterface(port: DevicePort) {
  return port.signal === "network"
    || Object.values(port.assignment ?? {}).some(value => value !== undefined);
}

function membership(assignment: InterfaceAssignment | undefined, network: NetworkDefinition | undefined) {
  if (assignment?.mode === "access") {
    const vlan = assignment.vlan ?? network?.vlan;
    return vlan !== undefined && validVlan(vlan) ? [vlan] : [];
  }
  if (assignment?.mode === "trunk") return [...new Set(assignment.trunkVlans ?? [])].filter(validVlan).sort((a, b) => a - b);
  return [];
}

export function buildNetworkPlan(nodes: Node[], edges: Edge[], definitions: NetworkDefinition[] = []) {
  const networks = definitions.map(network => {
    const range = subnet(network.cidr);
    const gateway = ipv4(network.gateway);
    const issues: NetworkIssue[] = [];
    if (!range) issues.push("invalidPrefix");
    if (network.gateway && (gateway === undefined || (range && !isHost(range, gateway)))) issues.push("gatewayMismatch");
    if (network.vlan !== undefined && !validVlan(network.vlan)) issues.push("invalidVlan");
    return { network, range, gateway, issues, hosts: new Map<number, number>() };
  });
  const byNetwork = new Map(networks.map(item => [item.network.id, item]));
  const byNode = new Map(nodes.map(node => [node.id, node]));
  const byPort = new Map<string, { cableId: string; peer: PortRef | null }[]>();
  for (const edge of edges) {
    if (edge.type === "arrow") continue;
    const source = edge.sourceHandle ? { deviceId: edge.source, portId: edge.sourceHandle } : null;
    const target = edge.targetHandle ? { deviceId: edge.target, portId: edge.targetHandle } : null;
    for (const [at, peer] of [[source, target], [target, source]] as const) {
      if (!at) continue;
      const key = portKey(at);
      const links = byPort.get(key) ?? [];
      links.push({ cableId: edge.id, peer });
      byPort.set(key, links);
    }
  }

  const rows = nodes.flatMap(node => {
    if (node.type !== "database") return [];
    const device = node.data as AVDeviceData;
    return (device.ports ?? []).filter(isPlannableInterface).map(port => {
      const at = { deviceId: node.id, portId: port.id };
      const assignment = port.assignment;
      const network = assignment?.networkId ? byNetwork.get(assignment.networkId) : undefined;
      const address = assignment?.address?.trim() || null;
      const addressMode = assignment?.addressMode ?? (address ? "static" : null);
      const host = addressMode === "static" ? ipv4(address ?? undefined) : undefined;
      const issues: InterfaceIssue[] = [];
      if (host !== undefined && network) network.hosts.set(host, (network.hosts.get(host) ?? 0) + 1);
      if ((assignment?.networkId || addressMode) && !network) issues.push("unknownNetwork");
      if (addressMode === "static") {
        if (!address) issues.push("missingAddress");
        else if (host === undefined) issues.push("invalidAddress");
        else if (network?.range && !isHost(network.range, host)) issues.push("addressOutsideSubnet");
        else if (host === network?.gateway) issues.push("gatewayInUse");
      }

      const vlan = assignment?.vlan ?? (assignment?.mode === "access" ? network?.network.vlan : undefined);
      const mode = assignment?.mode ?? null;
      const vlans = membership(assignment, network?.network);
      if (mode === "access" && !vlans.length) issues.push("missingAccessVlan");
      if (mode === "trunk" && !vlans.length) issues.push("missingTrunkVlans");
      if (network?.network.vlan !== undefined && vlans.length > 0 && !vlans.includes(network.network.vlan)) issues.push("vlanMismatch");

      const links = byPort.get(portKey(at)) ?? [];
      const peerRef = links.length === 1 ? links[0]?.peer : undefined;
      const peer = peerRef && findPort(byNode.get(peerRef.deviceId), peerRef.portId);
      let topology: "unknown" | "direct" = "unknown";
      if (peer && peerRef && peer.signal === port.signal && byPort.get(portKey(peerRef))?.length === 1) {
        const peerDevice = byNode.get(peerRef.deviceId)!;
        const peerAssignment = peer.assignment;
        const peerNetwork = peerAssignment?.networkId ? byNetwork.get(peerAssignment.networkId)?.network : undefined;
        const peerVlans = membership(peerAssignment, peerNetwork);
        const localNeedsMembership = mode === "access" || mode === "trunk";
        const peerNeedsMembership = peerAssignment?.mode === "access" || peerAssignment?.mode === "trunk";
        const localKnown = localNeedsMembership ? vlans.length > 0 : !isNetworkSwitch(node) || mode === "routed";
        const peerKnown = peerNeedsMembership ? peerVlans.length > 0 : !isNetworkSwitch(peerDevice) || peerAssignment?.mode === "routed";
        if (localKnown && peerKnown) topology = "direct";
        const localVlan = mode === "access" ? vlans[0] : network?.network.vlan;
        const peerVlan = peerAssignment?.mode === "access" ? peerVlans[0] : peerNetwork?.vlan;
        const mismatch = peerVlan !== undefined && mode === "trunk" && vlans.length > 0 && !vlans.includes(peerVlan)
          || localVlan !== undefined && peerAssignment?.mode === "trunk" && peerVlans.length > 0 && !peerVlans.includes(localVlan)
          || mode === "access" && peerAssignment?.mode === "access" && localVlan !== undefined && peerVlan !== undefined && localVlan !== peerVlan
          || mode === "trunk" && peerAssignment?.mode === "trunk" && vlans.length > 0 && peerVlans.length > 0
            && (vlans.length !== peerVlans.length || vlans.some((value, index) => peerVlans[index] !== value));
        if (mismatch && !issues.includes("vlanMismatch")) issues.push("vlanMismatch");
      }
      // An intentional spare has no topology to validate until configured or patched.
      if (topology === "unknown" && (mode || vlan !== undefined || addressMode || assignment?.networkId || links.length)) {
        issues.push("unknownTopology");
      }

      return {
        ...at, deviceLabel: device.tag?.trim() || device.name?.trim() || node.id, portLabel: port.label || port.id,
        networkId: assignment?.networkId ?? null, addressMode, address: addressMode === "dhcp" ? null : address, mode,
        vlan: vlan ?? null, trunkVlans: mode === "trunk" ? vlans : [], topology, links, issues, host,
      };
    });
  });

  return {
    networks: networks.map(({ network, range, gateway, issues, hosts }) => {
      let nextFreeAddress = null;
      if (range && !issues.length) {
        // Each iteration skips a known reservation; large empty ranges are constant time.
        let available = range.first;
        while (available <= range.last && (hosts.has(available) || available === gateway)) available++;
        if (available <= range.last) nextFreeAddress = formatIPv4(available);
      }
      return { ...network, issues, nextFreeAddress };
    }),
    interfaces: rows.map(({ host, ...row }) => {
      const count = row.networkId && host !== undefined ? byNetwork.get(row.networkId)?.hosts.get(host) ?? 0 : 0;
      if (count > 1) row.issues.push("duplicateAddress");
      return row;
    }),
  };
}

export type NetworkPlan = ReturnType<typeof buildNetworkPlan>;
