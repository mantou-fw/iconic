import { describe, expect, test } from "vitest";
import { validateActions } from "../../desktop/commands.mjs";
import { productSchema } from "../../shared/ai-imports.mjs";
import { approvedDefinition, checkReviewedUpgrade, evaluateClaims, readReview } from "./datasheet-review";
import { enqueueReview } from "./datasheet-review-queue";
import { parseProject } from "./project";
import switchFixture from "../../examples/datasheets/switch.json";
import endpointFixture from "../../examples/datasheets/endpoint.json";
import { instantiateDevice } from "./reusable-library";

describe("reviewed datasheets", () => {
  test("validates the examples at the agent boundary and keeps one stable bidirectional jack", () => {
    expect(() => validateActions([{ type: "import_product", ...switchFixture }])).not.toThrow();
    const definition = approvedDefinition(readReview(switchFixture));
    expect(definition.ports).toHaveLength(3);
    expect(definition.ports[0]).toMatchObject({
      id: "ethernet-1", dir: "both", connector: "RJ45",
      capabilities: { protocols: ["IEEE 802.3ab", "IEEE 802.3at"], speedMbps: 1000, power: { role: "source", watts: 30 } },
    });
    expect(definition.rackUnits).toBe(1);
    expect(definition.powerCapabilities).toEqual({ maxDrawWatts: 95, poeBudgetWatts: 60 });
    expect(definition.ports[2]?.capabilities?.power).toBeUndefined();
  });

  test("retains both published alternatives and assumptions while omitting unresolved values", () => {
    const product = readReview(endpointFixture);
    const definition = approvedDefinition(product);
    expect(evaluateClaims(product.review.ports[0]?.speedMbps)).toEqual({ status: "conflict" });
    expect(evaluateClaims(product.review.ports[0]?.poeWatts)).toEqual({ status: "unverified" });
    expect(definition).toMatchObject({
      ports: [
        { capabilities: { speedMbps: undefined, power: { role: "sink", watts: undefined } } },
        { connector: "", capabilities: undefined },
      ],
      datasheetReview: product.review,
      provenance: product.provenance,
    });
    expect(definition.rackUnits).toBeUndefined();
    expect(definition.powerCapabilities).toBeUndefined();
    const project = parseProject(JSON.stringify({ kind: "av-schematic", version: 1, edges: [],
      nodes: [{ id: "endpoint", type: "database", position: { x: 0, y: 0 }, data: definition }] }));
    expect(project.nodes[0]?.data.datasheetReview).toEqual(product.review);
    expect(project.nodes[0]?.data.provenance).toEqual(product.provenance);
  });

  test("handles matching protocol sets regardless of order and preserves explicit zero watts", () => {
    expect(evaluateClaims([
      { value: ["Dante", "AES67"], confidence: "medium", basis: "published", source: 0 },
      { value: ["AES67", "Dante"], confidence: "high", basis: "measured", source: 1 },
    ])).toEqual({ status: "supported", value: ["AES67", "Dante"] });
    expect(evaluateClaims([{ value: 0, confidence: "high", basis: "published", source: 0 }]).value).toBe(0);
    expect(evaluateClaims([{ value: 42, confidence: "low", basis: "published", source: 0 }])).toEqual({ status: "unverified" });
  });

  test("rejects wrong source references, duplicate physical keys, and legacy fields mixed into review", () => {
    const invalid = structuredClone(switchFixture);
    invalid.review.ports[0]!.speedMbps![0]!.source = invalid.provenance.sources.length;
    expect(() => readReview(invalid)).toThrow(/Reference a source/);
    const duplicate = structuredClone(switchFixture);
    duplicate.review.ports[1]!.key = duplicate.review.ports[0]!.key;
    expect(() => readReview(duplicate)).toThrow(/different key/);
    expect(() => readReview({ ...switchFixture, rackUnits: 1 })).toThrow(/inside review/);
    expect(() => readReview({ ...switchFixture, review: { ...switchFixture.review, maxDrawWatts: [{ value: -1, source: 0, basis: "published", confidence: "high" }] } })).toThrow();
  });

  test("accepts original agent pack payloads and deduplicates only exact review retries", () => {
    const { review: _review, ...legacy } = switchFixture;
    const oldAgentRequest = { ...legacy, inputs: [{ label: "Mic 1", connector: "XLR", signal: "audio" }], rackUnits: 2 };
    expect(productSchema.parse(oldAgentRequest)).toEqual(oldAgentRequest);
    expect(() => validateActions([{ type: "import_product", ...oldAgentRequest }])).not.toThrow();
    const draft = readReview(switchFixture);
    const queue = enqueueReview([], draft);
    expect(enqueueReview(queue, readReview(switchFixture))).toBe(queue);
    expect(() => enqueueReview(queue, { ...draft, model: "Different" })).toThrow("datasheetReview.reusedId");
  });

  test("keeps project settings and port IDs and rejects connected capability changes", () => {
    const definition = approvedDefinition(readReview(switchFixture));
    let counter = 0;
    const current = instantiateDevice(definition, "CUSTOM-TAG", () => `instance-${++counter}`);
    current.ports[0]!.assignment = { address: "192.0.2.1", vlan: 120 };
    current.ports[0]!.side = "top";
    const upgraded = instantiateDevice(definition, current.tag, () => "unexpected-id", current.ports);
    const connected = new Set(["instance-1"]);
    expect(() => checkReviewedUpgrade(current, upgraded, connected)).not.toThrow();
    expect(upgraded.ports[0]).toMatchObject({ id: "instance-1", assignment: { address: "192.0.2.1", vlan: 120 }, side: "top" });
    const changed = structuredClone(upgraded);
    changed.ports[0]!.connector = "SFP";
    expect(() => checkReviewedUpgrade(current, changed, connected)).toThrow("datasheetReview.connectedPort");
    const removed = { ...upgraded, ports: upgraded.ports.slice(1) };
    expect(() => checkReviewedUpgrade(current, removed, new Set())).toThrow("datasheetReview.assignedPort");
  });
});
