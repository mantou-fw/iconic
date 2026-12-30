# Connect through MCP

For copyable instructions inside the app, choose **iconic → AI guide**. Optionally enter the project directory, then copy the complete prompt or download it. The prompt uses the current canvas origin, describes how to locate/install the Node.js MCP server, and points the agent to `.agents/skills/av-schematic/SKILL.md`. It distinguishes MCP tools from manual app exports.

Run `npm run desktop:dev`, open the packaged app, or run `npm run dev` and open the web editor. Default address: `http://localhost:4321`.

Register the Node.js stdio server in Codex:

```sh
codex mcp add av-schematic -- node /absolute/path/to/iconic/mcp/server.mjs
```

Other MCP clients can use `command: "node"`, `args: ["/absolute/path/to/iconic/mcp/server.mjs"]`. Use an absolute Node path if PATH is unavailable. Install this workspace's dependencies with `npm install` first. Restart/reload the MCP client after changing registration. No CLI model selection inside iconic is required; the agent manages its own model and login.

For another app port, configure the MCP process environment:

```json
{"AV_CANVAS_URL":"http://localhost:8080"}
```

Verify with `npm run mcp:check` while the app is open. It lists tools and reads devices/cables without editing.

## Tools

The 23 tools are registered in `mcp/server.mjs` and `mcp/import-tools.mjs`; import schemas shared by the server and renderer live in `shared/ai-imports.mjs`. Tools cover listing devices, creating zones/devices/text/memos, product imports, connecting ports, deleting devices, layout, racks, room state/items, photo-derived room imports, clearing and batched system/room construction.

Read the current drawing before editing. Preserve existing work unless the user requests removal. Create zones before devices and devices before cables. Use exact device tags and port labels; reuse tags across schematic, rack equipment and room items. Room measurements use metres.

Batch operations await each command's acknowledgement before proceeding. A command failure stops the remaining batch; already-applied changes remain. Read the drawing after a failed/expired operation before retrying, so you do not create duplicates.

## Model or datasheet → device node

Send an exact model, an official product URL or a datasheet attachment to your AI client. The AI researches/reads the source, extracts physical ports, and calls `import_product`. No additional model credentials are needed by iconic. The MCP server itself does not download files, parse PDFs or perform vision: use a client with the appropriate browsing/document/image capabilities.

The import requires a unique tag, name, manufacturer (may be empty if unknown), exact model, explicit inputs/outputs arrays and provenance. Each port has a unique label per direction, connector and signal class. Unknown ports stay empty; channel counts must not be mistaken for physical sockets. Optional dimensions use metres; rackUnits uses rack units. Provenance contains actual source labels/URLs, short excerpts, confidence and assumptions. It persists on the node, appears in its expandable source panel and is returned by `list_devices`. Existing tags are rejected; after a timeout read state before retrying.

## Room image → layout

Attach room photos or a floor plan to your vision-capable AI client. Optionally supply width, depth and ceiling height. The AI identifies visible items and calls `import_room_layout` with room dimensions, complete item positions/sizes, mount types, source evidence and `dimensionBasis` (`measured` or `estimated`). Single-photo scale is an estimate unless independently measured; the schema requires assumptions for estimated dimensions.

The origin is the near-left floor corner, x right, y up, z back; positions describe item centres in metres and rotation is degrees about y. The shared schema checks finite positive sizes and rotated footprints against the room, with a 0.1 m tolerance for wall-mounted objects. This is a rectangular approximation, not a surveyed reconstruction or collision solver. Explain occluded/unsupported geometry in assumptions. Schematic tags must exist and cannot occur twice in a room.

Imports default to append. An occupied room keeps its dimensions in append mode. Use replace only for an explicit request to replace its contents. A single command validates and prepares the entire room before changing state, avoiding partial imports. Reuse the same importId on retries: the renderer recognizes an applied ID and returns current state without duplicates. Sources and scale assumptions appear in the room contents panel. Room data and evidence are included in project JSON; older files without room fields still open and leave the current room intact.

The MCP server also exposes the prompts `product_from_datasheet` (product reference) and `room_from_image` (image reference and optional measurements). The bundled [skill workflow](../.agents/skills/av-schematic/references/imports.md) works in clients without prompt menus. After updating the source server or replacing an installed agent pack, restart/reload the MCP client to discover the new tools. Reinstall the bundled skill if using a copied global skill.

## Transport and scope

The MCP server speaks standard stdio to the agent. It uses Node fetch to POST commands to the app's TanStack Start `/api/canvas` server route. The renderer long-polls the same route and returns an ID-correlated response after React commits. The app and MCP server both run on Node.js.

The route accepts JSON requests only on loopback Host names and rejects foreign browser Origins and cross-site requests. It has no remote access/authentication service: local processes can control the drawing, as expected for a local MCP bridge. Do not expose the server through a public proxy.

One renderer owns the connection per app server. Close the existing tab before using another drawing; disconnected leases expire after 30 seconds. Commands expire after 10 seconds and expired queued commands are not replayed.

If the canvas cannot be reached, open the app and check `AV_CANVAS_URL`. If no canvas is connected, wait for the app to finish opening. If another canvas owns the connection, close that tab or use a different app port. The menu's connection dot indicates renderer-to-server readiness, not whether an AI client is currently connected.

## Standalone pack and skills CLI

The app's **AI 使用說明** panel now provides an agent-pack ZIP and client selection. The pack bundles the MCP server and its dependencies, so it does not need the app source checkout or `npm install`. From its permanent extracted directory, run `node scripts/setup-agent.mjs --agent codex --with-skill` (or `claude-code`). Preview with `--dry-run` first. Generic mode prints JSON for other clients.

The installer can install the skill through Vercel skills CLI 1.7.4, requiring Node.js 22.20+. Installing the skill alone uses `npx skills@1.7.4 add . --skill av-schematic -a codex -a claude-code -g --copy`. This does not register MCP. See [distribution details](agent-distribution.md) for existing-registration handling, verification and publishing.
### Read the active project

`get_project_context` returns version 1 with `nodes`, `cables`, and `room`. Each node has a stable ID, type, parent ID, position and object data. Positions are relative to the named parent or to the schematic canvas. Room items use metres in the room coordinate space. Rack equipment and room items use `deviceId` to refer to a schematic device. Each cable endpoint includes a node ID, port ID and available display label. For a fixed drawing sheet, the response includes `sheet` with the paper geometry and any engineering sidebar fields and sections. Logo references include embedded-image metadata. `compare_versions` includes sheet changes and uses the same logo metadata. If a project has an applied drawing style, `get_project_context` includes `drawingStyle` with canvas-pixel measurements and routing, jump and label options. Style changes are also included in `compare_versions`. Draft style previews stay in the editor.

`get_project_object` accepts a `kind` of `node`, `cable` or `room-item` and the exact `id` from the summary. It returns `{ version, kind, id, found, object }`. Missing objects return `found: false` and `object: null`. Image nodes return source metadata in both tools. Freehand nodes include points in targeted reads. Existing `list_devices` and `get_room` calls remain available.

### Recover delayed command outcomes

Read the project, then call `get_canvas_execution_context`. Keep the returned
`scope` and `id` and pass them to `execute_canvas_batch` with the commands in
order. To track one command, use a one-step batch. The `build_system` and
`build_room` tools also accept these values under `execution`. Tracked requests
return an execution snapshot immediately. Query `get_canvas_execution_status`
with the same values for updates.

| Outcome | Meaning |
| --- | --- |
| `pending` | The batch still has work. If `resumeRequired` is true, replay the exact original request to continue after a late acknowledgement. |
| `completed` | Every step acknowledged successfully. Replaying the request returns the recorded outcome. |
| `rejected` | A command failed validation or delivery, or the renderer rejected a step. Check the per-step replies before making further edits. |
| `unresolved` | The renderer may already have applied a delivered command. Wait for a reply or inspect the drawing with `get_project_context`. Replaying the same ID never redelivers that step. |

Steps run sequentially. Completed edits remain applied if a later step fails.
Reusing an ID with different commands returns a conflict. Older untracked tools
keep their successful output formats. Untracked builder errors include the
steps that completed before the interruption.

Execution records are stored in memory for ten minutes from the ID timestamp,
with up to 64 batches per mounted drawing. A batch can include up to 200
validated commands and 512 KiB of command data. Up to 512 KiB of reply data is
retained per batch. Oversized replies are flagged as omitted while their
outcomes remain visible. Changing or reopening the active drawing or restarting
the server changes the scope. An old scope or expired ID cannot submit edits.
If the outcome is still unclear at that point, inspect the drawing before
creating a new execution.

### Switch schedules

Call the read-only `get_switch_schedule` tool with no arguments. It returns `{ switches: [...] }` from the same live schematic that powers **Network**. Each switch and port has stable IDs. Each port includes its direction, declared speed in Mbps, project mode, address, VLAN, and status (`spare`, `patched`, or `conflict`). Unknown speed and unset assignments are `null`. Every link includes the stable cable ID, optional drawing label and peer endpoint IDs when present. Existing ports with more than one cable retain all their links so clients can show the conflict.

The schedule exposes no write commands. New network connections through `connect_devices` reject occupied physical ports. An exact repeat with the same endpoint IDs and cable label returns success for the existing patch. Pass explicit stable endpoint IDs to retry a command reliably.

### PoE budgets

Call the read-only `calculate_poe` tool with no arguments. It returns `{ unit: "W", switches: [...] }`, the same calculation shown in **Network → PoE budgets**. The report identifies each switch, port, connection and peer by stable IDs. Switch budgets, port limits and endpoint demands include watts, origin and evidence where available.

- The calculator uses the supply budget and PoE roles and wattages approved from datasheets. Legacy capability values with no source retain an unknown evidence basis. A port's supply limit and a powered endpoint's demand are evaluated in watts.
- Use **Edit supply**, **Edit port PoE**, or **Edit endpoint PoE** to enter a project override. Choose published, measured, or assumed and supply a source. Leave watts empty for an unknown value, or enter `0` for a known zero. **Remove override** restores the underlying capability. Overrides stay in the project and survive a compatible library refresh with matching port IDs.
- Known loads are counted once per physical patch regardless of cable direction. A switch powering another switch counts the demand on its supplying port. An uplink with unknown roles at both switches remains unresolved on both sides until its direction is established. Known limit or budget violations are reported even when some demand is unknown.
- `knownDemandWatts` sums known demand. `remainingWatts` is `null` when supply, demand, or power direction is unresolved. `knownRemainingWatts` shows supply minus known demand where supply is available. A negative value is a deficit. `unknownLoadCount` counts assigned loads with unspecified demand, and `unresolvedPatchCount` counts adjacent patches whose power direction is unknown. Port incompatibilities, switch overloads, and incomplete data have separate issue codes.

To verify, open **Network → PoE budgets** with a switch and three patched endpoints. Enter a 120 W supply, port limits of 60 W and endpoint demands of 72 W, 40 W and 40 W. Check that demand is 152 W, the switch shows −32 W, and the first port shows −12 W. Add a fourth patched endpoint with unknown demand and verify that remaining watts is unknown while the known −32 W deficit remains visible. Repatch the 72 W endpoint to a spare 90 W port and check that the switch total stays the same while the new port shows 18 W of headroom. Run `calculate_poe` after each edit to compare the same figures by ID.

### Version comparison

Call `compare_versions` without parameters for retained IDs. Pass `from` to compare with the working drawing or both `from` and `to` for two retained versions. This read-only tool reports changed fields by stable ID. Image content is omitted. In Projects and versions, preview the baseline and select **Compare with** to inspect the same changes.

### Reviewed datasheets and reusable devices

For a reusable definition, call `import_product` with `review`, empty `inputs` and `outputs`, the exact manufacturer and model, and `provenance.sources`. Each proposed value is a claim with `value`, a zero-based `source` index, `basis` (`published`, `measured` or `assumed`), and `confidence` (`high`, `medium` or `low`). Each physical jack gets one stable key. Use `dir: "both"` for a bidirectional jack. Keep the key when submitting a revision for the same jack. Omit fields without evidence and record open questions in `provenance.assumptions`.

- Ports accept `connector`, `speedMbps`, `protocols`, `poeRole`, and `poeWatts` claims. `poeRole` distinguishes a source, a sink and confirmed absence of PoE. Wattage is stored as a port capability only when its source/sink role is supported.
- The device accepts `rackUnits`, `dimensions` (width, height and depth in metres), `maxDrawWatts`, and `poeBudgetWatts` claims.
- The preview lists evidence even when its value is omitted from the definition. Conflicting factual values, assumed-only values, and values backed only by low-confidence evidence remain unset.
- The MCP reply `awaiting_review` confirms an in-memory draft for the open project. Open **Datasheet reviews** in the schematic menu to check the evidence and explicitly approve a new entry or a new version for the same manufacturer and model. Approval writes the definition to the library. The **Reusable library** can place an instance in any project. Applying a library version to an existing device preserves assignments for matching ports and rejects changes to connected ports or removal of assigned ports.
- Reuse the same `review.importId` and payload for a retry. Approval is idempotent, and a retry for an approved submission returns `already_reviewed`. New evidence uses a new ID. A submitted draft is cleared when the project closes or changes. Older agent packs may continue to submit the original top-level `inputs`, `outputs`, `dimensions` and `rackUnits` to create one-off drawing nodes with the same behavior as before. Use the current package to submit reviewed payloads.

To verify in iconic without an agent, open the schematic menu, choose **Datasheet reviews**, and use **Open review JSON…** with [the example switch](../examples/datasheets/switch.json) and [the example endpoint](../examples/datasheets/endpoint.json). The examples use fictional hardware and sources. The switch preview shows two bidirectional PoE ports, an uplink, rack height, maximum input power and total PoE budget. The endpoint shows conflicting link speeds and an assumed PoE wattage. Approve the endpoint, then place it from the reusable library and inspect **Port settings** for its Network jack. The connector, protocol and sink role are available, and the speed and watts are blank. Open the same JSON again to verify it does not create another library entry or version.

### Read the network plan

The read-only `get_switch_schedule` reply also includes `networkPlan`, with `networks` and `interfaces` arrays. A network has a stable `id`, name, IPv4 `cidr`, optional gateway, owner and VLAN ID, `issues` and `nextFreeAddress`. An interface uses the drawing’s existing `deviceId` and `portId`, and includes its selected `networkId`, address method (`static`, `dhcp` or `null`), address, port mode, access VLAN or tagged VLAN list, direct-link status, cable and peer references, and issue codes. The switch rows use the effective assignments from this same plan. A legacy address without an address method reads as static. DHCP yields a null address because iconic has no leases to inspect. Unknown scope and topology are reported explicitly.

The IPv4 suggestion skips subnet and broadcast addresses where reserved, the configured gateway and in-scope static assignments. A `null` suggestion means the inputs are invalid or the range is exhausted. DHCP pools and leases are external to this calculation. The network plan has no MCP write command. Edit it under **Network → Subnets and VLANs**, or edit interface settings directly on a device in the drawing.
