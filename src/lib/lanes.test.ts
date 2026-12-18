import { expect, test } from "vitest";
import type { InternalNode } from "@xyflow/react";
import { assignLanes, endpoint, segments, type Run } from "./lanes";

const a: Run = { id: "a", start: { id:"sw1", x:0, y:0, side:"right" }, end: { id:"A", x:400, y:200, side:"left" } };
const b: Run = { id: "b", start: { id:"sw2", x:0, y:30, side:"right" }, end: { id:"B", x:400, y:230, side:"left" } };
test("two sources sharing a vertical corridor take stable lanes at the requested gap", () => {
  const plan = assignLanes([a,b], [], 24);
  const lane = (id: string) => segments(plan.routes.get(id)!.points).find(s => !s.horizontal)!.at;
  expect(Math.abs(lane("a")-lane("b"))).toBe(24);
  expect(plan.warnings).toEqual([]);
  expect(assignLanes([b,a], [], 24)).toEqual(plan);
  expect(assignLanes([a, { ...b, start:{ ...b.start, x:70 }}], [], 24).routes.get("a")).toEqual(plan.routes.get("a"));
});

test("reverse horizontal runs retain exit stubs and avoid a blocked lane", () => {
  const x: Run = { ...a, end: { ...a.end, y: 0 } };
  const y = { id:"reverse", start: x.end, end: x.start };
  const plan = assignLanes([x, y], [{x:140, y:-25, w:90, h:10}], 20);
  const spans = Array.from(plan.routes.values()).flatMap(r => segments(r.points));
  expect(spans.some(s => s.horizontal && s.at === 20)).toBe(true);
  expect(plan.warnings).toHaveLength(0);
});
test("locked parallel legs produce actionable review findings instead of being moved", () => {
  const plan = assignLanes([{...a, midX:150}, {...b, midX:150}], []);
  expect(plan.warnings[0]).toMatchObject({ ruleId:"cable.spacing", id:"b" });
  for (const r of plan.routes.values()) expect(r.mx).toBe(150);
});
test("nested handles use absolute flow coordinates regardless of view transforms", () => {
  const child = { id:"inside", parentId:"zone", position:{x:5,y:8}, internals:{
    positionAbsolute:{x:105,y:208}, handleBounds:{source:[{id:"p", x:20,y:10,width:8,height:8,position:"bottom"}]},
  }} as unknown as InternalNode;
  expect(endpoint(child, "p")).toMatchObject({ x:129, y:226, side:"bottom" });
});
