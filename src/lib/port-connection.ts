import type { Node, Edge, Connection } from "@xyflow/react";
import type { DevicePort } from "@/components/nodes/av-device-node";

/** Loose handles allow a single physical jack to receive and originate cables.
 * Normalize reversed drags and keep directional devices and diagram arrows strict. */
export function orientConnection(link: Connection | Edge, get: (id: string) => Node | undefined): Connection | null {
  function direction(id: string, handle?: string | null) {
    const node = get(id);
    if (node?.type === "database") return (node.data.ports as DevicePort[])?.find(p => p.id === handle)?.dir;
    if (handle?.endsWith("-source")) return "out";
    if (handle?.endsWith("-target")) return "in";
  }
  const { source, target, sourceHandle = null, targetHandle = null } = link;
  const a = direction(source, sourceHandle);
  const b = direction(target, targetHandle);
  if (!a || !b || (source === target && sourceHandle === targetHandle)) return null;
  if (a !== "in" && b !== "out") return { source, sourceHandle, target, targetHandle };
  if (b !== "in" && a !== "out") return { source: target, sourceHandle: targetHandle, target: source, targetHandle: sourceHandle };
  return null;
}
