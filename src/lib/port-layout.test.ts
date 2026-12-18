import { expect, test } from "vitest";
import { portLayout } from "./port-layout";
import { orthogonalRoute } from "./routing";
import { blankProject } from "./canvas-project";
import { parseProject } from "./project";
import { instantiateDevice } from "./reusable-library";
import type { DevicePort } from "@/components/nodes/av-device-node";

const ports: DevicePort[] = Array.from({length: 24}, (_, i) => ({
  id: String(i), label: String(i), dir: "both", connector: "RJ45", signal: "network", order: 24-i, side: "bottom",
}));
test("a 24-port bottom strip expands without changing identity", () => {
  const layout = portLayout(ports);
  expect(layout.bottom.map(p => p.id)).toEqual(ports.map(p => p.id).reverse());
  expect(layout.width).toBeGreaterThanOrEqual(24 * 28);
  const device = { tag: "SW", name: "", manufacturer: "", model: "", ports };
  const previous = ports.map(p => ({ ...p, side: "top" as const }));
  expect(instantiateDevice(device, "SW", () => "new", previous).ports[4]).toMatchObject({ side: "top", id: "4" });
});
test("four independent sides survive JSON and top to top cables exit upward", () => {
  const group = (["left","right","top","bottom"] as const).map((side, i) => ({ ...ports[i]!, side }));
  const file = blankProject();
  file.nodes = ["a","b"].map((id, i) => ({ id, type: "database", position: { x: i*500, y: 0 }, data: { ports: group } }));
  file.edges = [{ id: "e", source: "a", target: "b", sourceHandle: "2", targetHandle: "2" }];
  const loaded = parseProject(JSON.stringify(file));
  const layout = portLayout(loaded.nodes[0]!.data.ports);
  for (const p of group) expect(layout[p.side]).toEqual([p]);
  const path = orthogonalRoute({ x: 50, y: 0 }, { x: 550, y: 0 }, "top", "top");
  expect(path.points.slice(1, -1).every(p => p.y < 0)).toBe(true);
  expect(portLayout([{ ...ports[0]!, dir: "in", side: undefined }]).left).toHaveLength(1);
});
