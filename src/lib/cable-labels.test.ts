import { expect, test } from "vitest";
import { placeLabels } from "./cable-labels";
import { lineJumps } from "./jumps";
import type { Route } from "./lanes";
import { orthogonalRoute } from "./routing";

const run = (x: number,y: number,x2: number,y2: number): Route =>
  ({ ...orthogonalRoute({x,y},{x:x2,y:y2},"right","left"), points:[{x,y},{x:x2,y:y2}] });

test("four lanes align IDs away from crossings and reflow after drag", () => {
  const routes = new Map(["A","B","C","D"].map((id,i) => [id,run(0, i*26, 500-i*8, i*26)]));
  const labels = new Map([...routes.keys()].map(id => [id,id+"001"]));
  const layout = () => {
    const jumps = lineJumps(routes);
    routes.forEach((r,id) => {r.cuts = jumps.get(id);});
    return placeLabels(routes, labels, []);
  };
  routes.set("v",run(250,-100,250,120));
  routes.set("v2",run(280,-100,280,120));
  const first = [...layout().values()];
  expect(new Set(first.map(p => p.x)).size).toBe(1);
  expect(first.every(p => !p.leader && !p.vertical && Math.abs(p.x-250)>p.width/2+5)).toBe(true);
  const x = first[0]!.x;
  routes.set("v",run(x,-100,x,120));
  expect(layout().get("A")!.x).not.toBe(x);
});

test("place on a vertical run and keep long Unicode callouts outside devices", () => {
  const labels = placeLabels(new Map([["v",run(0,0,0,300)],["tiny",run(100,0,112,0)]]),
    new Map([["v","N009"],["tiny","會議室擴音器輸出線路長編號 ABCD-001"]]),[{x:50,y:-35,w:250,h:70}]);
  expect(labels.get("v")).toMatchObject({ vertical:true, y:150 });
  expect(labels.get("tiny")!.leader).toEqual({x:106,y:0});
  expect(Math.abs(labels.get("tiny")!.y)).toBeGreaterThanOrEqual(44);
});
