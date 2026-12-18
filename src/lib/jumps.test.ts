import { expect, test } from "vitest";
import { lineJumps } from "./jumps";
import { orthogonalRoute, roundedPath } from "./routing";
import type { Point } from "./stroke";

const route = (points: Point[]) => ({
  ...orthogonalRoute(points[0]!, points.at(-1)!, "bottom", "left"), points,
});
function bundle(step: number, reverse: boolean) {
  const paths = new Map<string, ReturnType<typeof route>>();
  for (let i=0; i<6; i++) {
    const x = 25+i*step, y = 100+i*step;
    const points = [{x, y:0}, {x,y}, {x:500, y}];
    paths.set(String(i), route(reverse ? points.reverse() : points));
  }
  return paths;
}
test.each([true,false])("six cables have fifteen upward bridges independent of direction (%s)", reverse => {
  for (const step of [38, 4]) {
    const runs = bundle(step, reverse);
    const original = structuredClone(runs);
    const cuts = lineJumps(runs);
    const svg = [...runs].map(([id,r]) => roundedPath(r.points,8,cuts.get(id))).join(" ");
    expect(svg.match(/ A /g)).toHaveLength(15);
    expect(svg.match(/ M /g)).toHaveLength(20);
    expect(svg.match(new RegExp(" 0 0 " + (reverse ? 0 : 1) + " ", "g"))).toHaveLength(15);
    expect(lineJumps(runs,false).size).toBe(0);
    expect(runs).toEqual(original);
    runs.delete("5");
    expect([...lineJumps(runs).values()].flatMap(m => [...m.values()].flat()).filter(c => c.arc)).toHaveLength(10);
  }
});
test("shared endpoints, bends, collinear runs and T contacts do not jump", () => {
  const paths = new Map([
    ["a", route([{x:0,y:0},{x:100,y:0},{x:100,y:50}])],
    ["b", route([{x:50,y:0},{x:50,y:50}])],
    ["c", route([{x:0,y:0},{x:120,y:0}])],
  ]);
  expect(lineJumps(paths).size).toBe(0);
});
