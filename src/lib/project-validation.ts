import { titleBlockSchema } from "./title-block-data";
import { sheetSchema } from "./sheet";
import { drawingStyleSchema } from "./drawing-style";
import { z } from "zod";
import { datasheetReviewSchema, devicePowerSchema, provenanceSchema, roomDimensionsSchema, roomItemSchema } from "../../shared/ai-imports.mjs";

import { t } from "./i18n";
import { poeBudgetOverrideSchema, poePortOverrideSchema } from "./poe-overrides";
import { networkModes } from "./switch-schedule";
import { addressModes } from "./network-plan";

const id = z.string().refine((value) => value.trim().length > 0);
const text = z.string();
const number = z.number().finite();
const positive = number.positive();
const position = z.looseObject({ x: number, y: number });
const note = z.looseObject({ text, color: text.optional(), fontSize: positive.optional() });

const vlan = z.number().int().min(1).max(4094);
const network = z.looseObject({ id, name: id, cidr: text, gateway: text.optional(), owner: text.optional(), vlan: vlan.optional() });

const port = z.looseObject({
  id, label: text, dir: z.enum(["in", "out", "both"]), libraryPortId: id.optional(),
  side: z.enum(["left", "right", "top", "bottom"]).optional(), order: number.int().nonnegative().optional(),
  capabilities: z.object({
    protocols: z.array(id).optional(), speedMbps: positive.optional(),
    power: z.object({ role: z.enum(["source", "sink"]), watts: number.nonnegative().optional() }).optional(),
  }).optional(),
  assignment: z.looseObject({
    address: text.optional(), mode: z.enum(networkModes).optional(), vlan: vlan.optional(),
    networkId: id.optional(), addressMode: z.enum(addressModes).optional(), trunkVlans: z.array(vlan).optional(),
  }).optional(),
  poeOverride: poePortOverrideSchema.optional(),
  connector: text.optional(), signal: id.optional(),
});
const device = z.looseObject({
  tag: text.optional(), name: text.optional(), manufacturer: text.optional(), model: text.optional(),
  label: text.optional(), v: number.optional(), networkSwitch: z.boolean().optional(),
  ports: z.array(port).optional(),
  fields: z.array(z.looseObject({ id: id.optional(), name: text.optional(), type: text.optional() })).optional(),
  dimensions: z.looseObject({ w: positive, h: positive, d: positive }).partial().optional(),
  rackUnits: positive.optional(), provenance: provenanceSchema.optional(),
  poeBudgetOverride: poeBudgetOverrideSchema.optional(),
  powerCapabilities: devicePowerSchema.optional(), datasheetReview: datasheetReviewSchema.optional(),
});
const linkStatus = z.enum(["needs-review", "unlinked"]).optional();
const rack = z.looseObject({
  tag: text.optional(), name: text.optional(),
  units: z.number().int().min(1).max(100).optional(),
  items: z.array(z.looseObject({
    id, label: text, u: z.number().int().positive(), height: z.number().int().positive(),
    tag: text.optional(), deviceId: id.optional(), linkStatus, color: text.optional(),
  })).optional(),
});
const title = titleBlockSchema.partial().loose();
const nodeBase = z.looseObject({ id, position, parentId: id.optional(), width: positive.optional(), height: positive.optional() });

const node = z.discriminatedUnion("type", [
  nodeBase.extend({ type: z.literal("text"), data: note }),
  nodeBase.extend({ type: z.literal("memo"), data: note }),
  nodeBase.extend({ type: z.literal("database"), data: device }),
  nodeBase.extend({ type: z.literal("rack"), data: rack }),
  nodeBase.extend({ type: z.literal("titleblock"), data: title }),
  nodeBase.extend({ type: z.literal("image"), data: z.looseObject({ src: id }) }),
  nodeBase.extend({ type: z.literal("zone"), data: z.looseObject({ name: text.optional(), color: text.optional() }) }),
  nodeBase.extend({ type: z.literal("icon-text"), data: z.looseObject({ icon: text, label: text }) }),
  nodeBase.extend({ type: z.literal("shape"), data: z.looseObject({
    shape: z.enum(["rectangle", "ellipse", "diamond", "triangle"]), text, color: text.optional(),
  }) }),
]);

const edge = z.looseObject({
  id, source: id, target: id, sourceHandle: id.nullish(), targetHandle: id.nullish(),
  label: text.optional(), midX: number.optional(), midY: number.optional(),
  reviewExplanation: text.optional(),
  direction: z.enum(["forward", "backward", "both"]).optional(),
});
const drawing = z.looseObject({ id, points: z.array(position).min(1), color: text, strokeWidth: positive });
const settings = z.looseObject({
  networks: z.array(network).optional(),
  id: z.literal("tools"), penColor: text, penWidth: positive, textColor: text,
  textSize: positive, memoColor: text, snapToGrid: z.boolean(), gridSize: positive, sheet: sheetSchema.optional(), lineJumps: z.boolean().optional(), laneGap: number.min(4).max(80).optional(),
  drawingStyle: drawingStyleSchema.optional(),
}).partial();
const signal = z.looseObject({ key: id, label: text, short: text, color: text });
const room = roomDimensionsSchema.extend({
  id: z.literal("room"),
  name: text,
  imports: z.array(z.looseObject({
    importId: id, dimensionBasis: z.enum(["measured", "estimated"]), provenance: provenanceSchema,
  })).optional(),
}).loose();
// Saved rooms can have manual rotations and labels outside AI import constraints.
const roomItem = roomItemSchema.extend({
  id, importId: id.optional(), color: text.optional(), label: text,
  tag: text.optional(), deviceId: id.optional(), linkStatus, note: text.optional(),
  rotation: number,
  size: z.looseObject({ w: positive, h: positive, d: positive }),
}).loose();

export const projectSchema = z.looseObject({
  kind: z.literal("av-schematic"), version: z.literal(1).optional(), savedAt: text.optional(),
  nodes: z.array(node), edges: z.array(edge), drawings: z.array(drawing).optional(),
  settings: settings.optional(), signals: z.array(signal).optional(),
  room: room.optional(), roomItems: z.array(roomItem).optional(),
  viewport: z.looseObject({ id: z.literal("viewport"), x: number, y: number, zoom: positive }).optional(),
});

type StoredNode = z.infer<typeof node>;
type ProjectShape = z.infer<typeof projectSchema>;

const invalid = (path: string, message: string): never => {
  throw new Error(`${t("Invalid project field")} ${path}. ${t(message)}`);
};

function unique<T>(items: T[], keyOf: (value: T) => string, path: string, field = "id") {
  const seen = new Set<string>();
  items.forEach((value, index) => {
    const key = keyOf(value);
    if (seen.has(key)) invalid(`${path}[${index}].${field}`, "Identifier is already used.");
    seen.add(key);
  });
}

type DeviceHandles = { in: Set<string>; out: Set<string> };

function validHandle(node: StoredNode, handle: string | null | undefined, output: boolean, ports?: DeviceHandles) {
  if (node.type === "database") {
    return handle != null && (ports?.[output ? "out" : "in"].has(handle) ?? false);
  }
  if (node.type !== "shape" && node.type !== "icon-text") return false;
  if (!handle) return true;
  return ["left", "right", "top", "bottom"].some((side) => handle === `${side}-${output ? "source" : "target"}`);
}

export function validateGraph(project: ProjectShape) {
  unique(project.settings?.networks ?? [], (value) => value.id, "settings.networks");
  unique(project.nodes, (value) => value.id, "nodes");
  unique(project.edges, (value) => value.id, "edges");
  unique(project.drawings ?? [], (value) => value.id, "drawings");
  unique(project.roomItems ?? [], (value) => value.id, "roomItems");
  unique(project.signals ?? [], (value) => value.key, "signals", "key");

  const byId = new Map(project.nodes.map((value) => [value.id, value]));
  const nodeIndices = new Map(project.nodes.map((value, index) => [value.id, index]));
  const devicePorts = new Map<string, DeviceHandles>();
  project.drawings?.forEach((value, index) => {
    if (byId.has(value.id)) invalid(`drawings[${index}].id`, "Identifier is already used.");
  });

  const verified = new Set<string>();
  project.nodes.forEach((value, index) => {
    if (value.type === "database") {
      const handles: DeviceHandles = { in: new Set(), out: new Set() };
      if (value.data.ports) {
        unique(value.data.ports, (entry) => entry.id, `nodes[${index}].data.ports`);
        for (const port of value.data.ports) {
          if (port.dir !== "out") handles.in.add(port.id);
          if (port.dir !== "in") handles.out.add(port.id);
        }
      } else {
        value.data.fields?.forEach((field, fieldIndex) => {
          if (field.id) handles[fieldIndex % 2 === 1 ? "out" : "in"].add(field.id);
        });
      }
      devicePorts.set(value.id, handles);
    }
    if (value.type === "rack") unique(value.data.items ?? [], (entry) => entry.id, `nodes[${index}].data.items`);
    const trail = new Set<string>();
    let cursor: StoredNode | undefined = value;
    while (cursor && !verified.has(cursor.id)) {
      if (trail.has(cursor.id)) invalid(`nodes[${index}].parentId`, "Parent references form a cycle.");
      trail.add(cursor.id);
      const cursorIndex = nodeIndices.get(cursor.id);
      const parentId: string | undefined = cursor.parentId;
      cursor = parentId ? byId.get(parentId) : undefined;
      if (parentId && cursor?.type !== "zone") invalid(`nodes[${cursorIndex}].parentId`, "Parent must reference an existing zone.");
    }
    for (const key of trail) verified.add(key);
  });

  project.edges.forEach((value, index) => {
    const source = byId.get(value.source) ?? invalid(`edges[${index}].source`, "Connection references a missing node.");
    const target = byId.get(value.target) ?? invalid(`edges[${index}].target`, "Connection references a missing node.");
    if (!validHandle(source, value.sourceHandle, true, devicePorts.get(source.id))) invalid(`edges[${index}].sourceHandle`, "Connection references a missing or incompatible port.");
    if (!validHandle(target, value.targetHandle, false, devicePorts.get(target.id))) invalid(`edges[${index}].targetHandle`, "Connection references a missing or incompatible port.");
  });
}
