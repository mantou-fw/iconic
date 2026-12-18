import type { DevicePort } from "@/components/nodes/av-device-node";
import type { Side } from "./routing";

export const portSide = (p: DevicePort): Side => p.side ?? (p.dir === "in" ? "left" : "right");
export const stripHeight = 72;
export function portLayout(ports: DevicePort[]) {
  const groups: Record<Side, DevicePort[]> = { left: [], right: [], top: [], bottom: [] };
  for (const p of ports) groups[portSide(p)].push(p);
  for (const list of Object.values(groups)) list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  return { ...groups, width: Math.max(268, Math.max(groups.top.length, groups.bottom.length) * 28 + 18) };
}
