import { z } from "zod";
import type { Node } from "@xyflow/react";
import type { AVDeviceData } from "@/components/nodes/av-device-node";

export const poeBases = ["published", "measured", "assumed"] as const;
export const poeRoles = ["source", "sink", "none"] as const;

export const poeBudgetOverrideSchema = z.strictObject({
  watts: z.number().finite().min(0).max(1_000_000).nullable(),
  unit: z.literal("W"),
  basis: z.enum(poeBases),
  source: z.string().trim().min(1).max(2000),
});

export const poePortOverrideSchema = poeBudgetOverrideSchema.extend({
  role: z.enum(poeRoles),
}).refine(value => value.role !== "none" || value.watts === null, {
  path: ["watts"],
  message: "A port without PoE cannot declare a PoE wattage.",
});

export type PoeBudgetOverride = z.infer<typeof poeBudgetOverrideSchema>;
export type PoePortOverride = z.infer<typeof poePortOverrideSchema>;
export type PoeOverrideEdit = { deviceId: string; portId?: never; value?: PoeBudgetOverride }
  | { deviceId: string; portId: string; value?: PoePortOverride };

export function applyPoeOverride(nodes: Node[], edit: PoeOverrideEdit): Node[] {
  const index = nodes.findIndex(node => node.id === edit.deviceId && node.type === "database");
  const node = nodes[index];
  if (!node) return nodes;
  const data = node.data as unknown as AVDeviceData;
  if (edit.portId === undefined) {
    const value = edit.value === undefined ? undefined : poeBudgetOverrideSchema.parse(edit.value);
    if (sameOverride(data.poeBudgetOverride, value)) return nodes;
    return nodes.map((item, i) => i === index ? { ...item, data: { ...data, poeBudgetOverride: value } } : item);
  }
  const port = data.ports?.find(item => item.id === edit.portId);
  if (!port || port.signal !== "network") return nodes;
  const value = edit.value === undefined ? undefined : poePortOverrideSchema.parse(edit.value);
  if (sameOverride(port.poeOverride, value)) return nodes;
  const ports = data.ports.map(item => item === port ? { ...item, poeOverride: value } : item);
  return nodes.map((item, i) => i === index ? { ...item, data: { ...data, ports } } : item);
}

function sameOverride(a?: PoeBudgetOverride | PoePortOverride, b?: PoeBudgetOverride | PoePortOverride) {
  const role = (value?: PoeBudgetOverride | PoePortOverride) => value && "role" in value ? value.role : undefined;
  return a?.watts === b?.watts && a?.basis === b?.basis && a?.source === b?.source && role(a) === role(b);
}
