#!/usr/bin/env node
// MCP stdio tools for the local TanStack Start canvas. Run with Node.js.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";

import { call, canvasRequest } from "./transport.mjs";
import { registerImportTools } from "./import-tools.mjs";

const text = (value         ) => ({
  content: [
    { type: "text"         , text: typeof value === "string" ? value : JSON.stringify(value, null, 2) },
  ],
});

const failed = (message        ) => ({
  content: [{ type: "text"         , text: message }],
  isError: true,
});

/** Normalises whatever the canvas sent back into an MCP result. */
const report = (reply     , success        ) =>
  reply?.ok === false ? failed(reply.message ?? "Command failed") : text(success);

/* ------------------------------------------------------------------ tools */

const signal = z
  .enum(["audio", "video", "network", "control", "power"])
  .describe("Signal class; drives the cable colour on the drawing");

const port = z.object({
  label: z.string().describe('Port name, e.g. "Mic 1" or "Zone 1"'),
  connector: z.string().optional().describe('Connector type, e.g. "XLR-F", "RJ45"'),
  signal: signal.optional(),
});

const position = z
  .object({ x: z.number(), y: z.number() })
  .optional()
  .describe("Canvas position; omit to auto-place");

const server = new McpServer({ name: "av-schematic", version: "1.0.0" });
registerImportTools(server, call);

const executionKey = {
  scope: z.string().uuid().describe("Active execution scope returned by get_canvas_execution_context"),
  id: z.string().regex(/^\d{13}-[\w-]{1,80}$/).describe("Reuse this exact execution ID to query or resume the same batch"),
};
const builderExecution = z.object(executionKey).optional().describe("Pass the same scope and ID from get_canvas_execution_context to track and safely resume this build");

async function runBuilder(commands, execution, readback) {
  if (execution && commands.length) return text(await canvasRequest({ action: "execute", ...execution, commands }));
  const completed = [];
  for (const [index, command] of commands.entries()) {
    try { await call(command); }
    catch (error) {
      return failed(JSON.stringify({ completed, stoppedAt: index, command: command.type,
        message: error instanceof Error ? error.message : String(error),
        recovery: "Read the current project before retrying. Use a tracked execution for replay-safe batches." }));
    }
    completed.push({ index, command: command.type });
  }
  return readback();
}

server.registerTool("get_canvas_execution_context", {
  description: "Get the active drawing scope and a fresh execution ID. Read the drawing before submitting edits. Retain both values until the outcome is known.",
  inputSchema: {},
}, async () => text({ ...await canvasRequest({ action: "execution-context" }), id: `${Date.now()}-${randomUUID()}` }));

server.registerTool("execute_canvas_batch", {
  description: "Run validated local AV canvas commands in order. Replay the same scope, ID and commands to resume without applying completed steps again. Pass clear or delete commands only when explicitly requested.",
  inputSchema: { ...executionKey, commands: z.array(z.record(z.string(), z.unknown())).min(1).max(200) },
}, async ({ scope, id, commands }) => text(await canvasRequest({ action: "execute", scope, id, commands })));

server.registerTool("get_canvas_execution_status", {
  description: "Read a tracked canvas batch and its per-command outcomes. Read the drawing before deciding what to do if an outcome remains unresolved.",
  inputSchema: executionKey,
}, async ({ scope, id }) => text(await canvasRequest({ action: "execution-status", scope, id })));

server.registerTool(
  "list_devices",
  {
    title: "List devices and cables",
    description:
      "Read the current AV schematic: every device with its ports, and every cable with its endpoints. Call this before modifying a drawing you did not create.",
    inputSchema: {},
  },
  async () => {
    const state = await call({ type: "get_state" });
    return text({ devices: state.devices ?? [], cables: state.cables ?? [] });
  },
);

server.registerTool(
  "get_switch_schedule",
  {
    description: "Read the active drawing’s switch schedule: physical ports, patch peers and stable IDs, configured assignments, and declared port speeds. Includes the network plan, IPv4 subnet and VLAN definitions, per-interface address selections, findings and next free addresses. Spare and conflicting ports are included.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => text((await call({ type: "get_switch_schedule" })).detail),
);

server.registerTool(
  "calculate_poe",
  {
    description: "Read the live switch and per-port PoE budgets, demand, remaining watts, evidence, unknown loads and overloads. Null remaining watts means available headroom is unresolved.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => text((await call({ type: "calculate_poe" })).detail),
);

server.registerTool(
  "compare_versions",
  {
    description: "List retained version IDs with no arguments. Compare from against the working drawing, or pass from and to IDs. Read only.",
    inputSchema: { from: z.string().trim().min(1).optional(), to: z.string().trim().min(1).optional() },
    annotations: { readOnlyHint: true },
  },
  async (args) => text((await call({ type: "compare_versions", ...args })).detail),
);

server.registerTool(
  "get_project_context",
  {
    description: "Read the active project's schematic, freehand drawings, cable endpoints, saved drawing style and room. Image payloads are omitted. This tool does not modify the project.",
    inputSchema: {},
  },
  async () => text((await call({ type: "get_project_context" })).detail),
);

server.registerTool(
  "get_project_object",
  {
    description: "Read one schematic node, cable or room item by its stable ID. Returns found=false for a missing object.",
    inputSchema: { kind: z.enum(["node", "cable", "room-item"]), id: z.string().max(20000).refine(id => id.trim().length > 0) },
  },
  async (args) => text((await call({ type: "get_project_object", ...args })).detail),
);

server.registerTool(
  "add_zone",
  {
    title: "Add a zone",
    description:
      "Create a labelled zone container (a room or area). Devices placed in a zone move with it. Create zones before the devices that belong to them.",
    inputSchema: {
      name: z.string().describe('Zone name, e.g. "Living Room"'),
      color: z.string().optional().describe("Hex accent colour; omit to auto-pick"),
      position,
      width: z.number().optional(),
      height: z.number().optional(),
    },
  },
  async (args) => report(await call({ type: "add_zone", ...args }), `Added zone "${args.name}"`),
);

server.registerTool(
  "add_device",
  {
    title: "Add an AV device",
    description:
      "Place a device block and return its stable device ID and assigned tag. Give each port a signal class so cables are colour-coded correctly.",
    inputSchema: {
      tag: z.string().optional().describe('Reference designator, e.g. "DSP-01"'),
      name: z.string().optional().describe('Description, e.g. "Audio DSP"'),
      manufacturer: z.string().optional(),
      model: z.string().optional(),
      inputs: z.array(port).optional(),
      outputs: z.array(port).optional(),
      zone: z.string().optional().describe("Name of an existing zone to place it in"),
      position,
    },
  },
  async (args) => {
    const reply = await call({ type: "add_device", ...args });
    return report(reply, reply?.detail ?? `Added ${args.tag ?? args.name ?? "device"}`);
  },
);

server.registerTool(
  "connect_devices",
  {
    title: "Connect two devices",
    description:
      "Draw a cable from one device's output to another device's input. Prefer stable device and port IDs from list_devices. Unique tags, names and port labels also work. Omit a port to use the first available.",
    inputSchema: {
      from: z.string().describe("Source device ID, unique tag or unique name"),
      fromPort: z.string().optional().describe("Output port ID or unique label"),
      to: z.string().describe("Target device ID, unique tag or unique name"),
      toPort: z.string().optional().describe("Input port ID or unique label"),
      label: z.string().optional().describe('Cable ID, e.g. "A-101"'),
    },
  },
  async (args) =>
    report(
      await call({ type: "connect", ...args }),
      `Connected ${args.from} → ${args.to}`,
    ),
);

server.registerTool(
  "delete_device",
  {
    title: "Delete a device",
    description: "Remove a device and every cable attached to it.",
    inputSchema: { tag: z.string().describe("Device ID, unique tag or unique name") },
  },
  async ({ tag }) => report(await call({ type: "delete_device", tag }), `Deleted ${tag}`),
);

server.registerTool(
  "add_note",
  {
    title: "Add a note",
    description: "Place a sticky memo or a plain text label on the drawing.",
    inputSchema: {
      text: z.string(),
      style: z.enum(["memo", "text"]).default("memo"),
      position,
    },
  },
  async ({ text: body, style, position: at }) =>
    report(
      await call({ type: style === "text" ? "add_text" : "add_memo", text: body, position: at }),
      "Added note",
    ),
);

server.registerTool(
  "auto_layout",
  {
    title: "Tidy the layout",
    description: "Re-flow every device into a clean grid.",
    inputSchema: {},
  },
  async () => report(await call({ type: "layout" }), "Layout tidied"),
);

server.registerTool(
  "clear_canvas",
  {
    title: "Clear the canvas",
    description:
      "Delete everything on the drawing. Destructive — confirm with the user before calling this.",
    inputSchema: {},
  },
  async () => report(await call({ type: "clear" }), "Canvas cleared"),
);

server.registerTool(
  "add_rack",
  {
    title: "Add an equipment rack",
    description:
      "Place a rack elevation on the drawing and fill it with equipment. Set `tag` on a bay to the device's schematic tag so the rack and the schematic refer to the same unit. Omit `u` to stack upward from the bottom.",
    inputSchema: {
      tag: z.string().optional().describe('Rack designator, e.g. "RK-01"'),
      name: z.string().optional(),
      units: z.number().optional().describe("Total rack units; defaults to 24"),
      equipment: z
        .array(
          z.object({
            label: z.string(),
            tag: z.string().optional().describe("Matching device tag on the schematic"),
            deviceId: z.string().optional().describe("Stable schematic device ID from list_devices"),
            u: z.number().optional().describe("Lowest rack unit occupied; 1 is the bottom"),
            height: z.number().optional().describe("Height in rack units; defaults to 1"),
            color: z.string().optional(),
          }),
        )
        .optional(),
      position,
    },
  },
  async (args) =>
    report(await call({ type: "add_rack", ...args }), `Added rack ${args.tag ?? ""}`),
);

/* ------------------------------------------------------------- 3D room */

const itemKind = z.enum([
  "tv", "projector", "screen", "speaker", "subwoofer", "rack", "camera", "keypad",
  "table", "desk", "sofa", "chair", "cabinet", "rug", "plant", "door", "window",
]);

const xyz = z
  .object({ x: z.number().optional(), y: z.number().optional(), z: z.number().optional() })
  .optional()
  .describe(
    "Metres from the room's near-left floor corner: x right, y up, z back. Omit any axis for a sensible default (e.g. wall-mount height).",
  );

server.registerTool(
  "get_room",
  {
    title: "Read the 3D room",
    description:
      "Read the room's dimensions and everything placed in it. Call before rearranging a room you did not lay out.",
    inputSchema: {},
  },
  async () => text(await call({ type: "get_room" })),
);

server.registerTool(
  "set_room",
  {
    title: "Set room dimensions",
    description:
      "Name and size the room, in metres. Do this before placing items so their default positions land inside it.",
    inputSchema: {
      name: z.string().optional(),
      width: z.number().optional().describe("Left-to-right, metres"),
      depth: z.number().optional().describe("Front-to-back, metres"),
      height: z.number().optional().describe("Floor-to-ceiling, metres"),
      clearItems: z.boolean().default(false).describe("Empty the room first"),
    },
  },
  async (args) => report(await call({ type: "set_room", ...args }), "Room updated"),
);

server.registerTool(
  "add_room_item",
  {
    title: "Place a device or furniture in 3D",
    description:
      "Place one item in the room. Set `tag` to a device's schematic tag (e.g. SPK-01) to link the two, so the drawing and the physical layout stay tied together. Size and mount default sensibly per kind.",
    inputSchema: {
      kind: itemKind,
      label: z.string().describe('Human name, e.g. "Left Surround"'),
      tag: z.string().optional().describe("Matching device tag on the schematic"),
      deviceId: z.string().optional().describe("Stable schematic device ID from list_devices"),
      position: xyz,
      size: z
        .object({ w: z.number().optional(), h: z.number().optional(), d: z.number().optional() })
        .optional()
        .describe("Metres; omit to use the default for this kind"),
      rotation: z.number().optional().describe("Degrees about the vertical axis"),
      mount: z.enum(["wall", "ceiling", "floor", "table", "rack"]).optional(),
      color: z.string().optional(),
      note: z.string().optional().describe("Mounting detail shown when selected"),
    },
  },
  async (args) =>
    report(await call({ type: "add_room_item", ...args }), `Placed ${args.label}`),
);

server.registerTool(
  "clear_room",
  {
    title: "Empty the 3D room",
    description: "Remove every item from the room, keeping its dimensions.",
    inputSchema: {},
  },
  async () => report(await call({ type: "clear_room" }), "Room emptied"),
);

server.registerTool(
  "build_room",
  {
    title: "Lay out a whole room at once",
    description:
      "Set the room and place all of its devices and furniture in one call. Prefer this over many add_room_item calls.",
    inputSchema: {
      name: z.string().optional(),
      width: z.number().optional(),
      depth: z.number().optional(),
      height: z.number().optional(),
      clearFirst: z.boolean().default(false).describe("Clear existing items only when explicitly requested"),
      execution: builderExecution,
      items: z.array(
        z.object({
          kind: itemKind,
          label: z.string(),
          tag: z.string().optional(),
          deviceId: z.string().optional(),
          position: xyz,
          size: z.object({ w: z.number().positive().optional(), h: z.number().positive().optional(), d: z.number().positive().optional() }).optional(),
          rotation: z.number().optional(),
          mount: z.enum(["wall", "ceiling", "floor", "table", "rack"]).optional(),
          color: z.string().optional(),
          note: z.string().optional(),
        }),
      ),
    },
  },
  async ({ items, clearFirst, execution, ...room }) => runBuilder(
    [{ type: "set_room", ...room, clearItems: clearFirst }, ...items.map(item => ({ type: "add_room_item", ...item }))],
    execution,
    async () => text(await call({ type: "get_room" })),
  ),
);

server.registerTool(
  "build_system",
  {
    title: "Build a whole system at once",
    description:
      "Create zones, devices and cables in one call. Much faster than issuing them one at a time; use this for anything beyond a couple of devices.",
    inputSchema: {
      zones: z
        .array(
          z.object({
            name: z.string(),
            color: z.string().optional(),
            position,
            width: z.number().optional(),
            height: z.number().optional(),
          }),
        )
        .optional(),
      devices: z
        .array(
          z.object({
            tag: z.string().optional(),
            name: z.string().optional(),
            manufacturer: z.string().optional(),
            model: z.string().optional(),
            inputs: z.array(port).optional(),
            outputs: z.array(port).optional(),
            zone: z.string().optional(),
            position,
          }),
        )
        .optional(),
      cables: z
        .array(
          z.object({
            from: z.string(),
            fromPort: z.string().optional(),
            to: z.string(),
            toPort: z.string().optional(),
            label: z.string().optional(),
          }),
        )
        .optional(),
      clearFirst: z.boolean().default(false).describe("Wipe the canvas first"),
      execution: builderExecution,
    },
  },
  async ({ zones = [], devices = [], cables = [], clearFirst, execution }) => runBuilder(
    [...(clearFirst ? [{ type: "clear" }] : []),
      ...zones.map(zone => ({ type: "add_zone", ...zone })),
      ...devices.map(device => ({ type: "add_device", ...device })),
      ...cables.map(cable => ({ type: "connect", ...cable }))],
    execution,
    async () => {
      const state = await call({ type: "get_state" });
      return text({
        built: { zones: zones.length, devices: devices.length, cables: cables.length },
        canvas: { devices: state.devices ?? [], cables: state.cables ?? [] },
      });
    },
  ),
);

await server.connect(new StdioServerTransport());
