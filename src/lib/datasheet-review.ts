import type { z } from "zod";
import { datasheetReviewSchema, devicePowerSchema, productSchema } from "../../shared/ai-imports.mjs";
import type { AVDeviceData, DevicePort } from "@/components/nodes/av-device-node";
import type { ProductImport } from "./ai-imports";

export type DatasheetReview = z.infer<typeof datasheetReviewSchema>;
export type DevicePower = z.infer<typeof devicePowerSchema>;
export type ReviewedProduct = ProductImport & { review: DatasheetReview };
export type ReviewedPort = DatasheetReview["ports"][number];
type Claim<T> = { value: T; source: number; basis: "published" | "measured" | "assumed"; confidence: "high" | "medium" | "low" };
type Value = string | number | string[] | { w: number; h: number; d: number };

export function readReview(input: unknown): ReviewedProduct {
  const product = productSchema.parse(input);
  if (!product.review) throw new Error("datasheetReview.invalidFile");
  return { ...product, review: product.review };
}

function canonical(value: Value) {
  if (typeof value === "string") return value.toLowerCase();
  if (Array.isArray(value)) return [...new Set(value.map(part => part.toLowerCase()))].sort();
  return value;
}

export function assessClaims<T extends Value>(claims?: Claim<T>[]) {
  const factual = claims?.filter(claim => claim.basis !== "assumed") ?? [];
  const values = new Set(factual.map(claim => JSON.stringify(canonical(claim.value))));
  const candidate = factual.find(claim => claim.confidence === "high") ?? factual.find(claim => claim.confidence === "medium");
  if (values.size > 1) return { status: "conflict" } as const;
  if (!candidate) return { status: claims?.length ? "unverified" : "unknown" } as const;
  return { status: "supported", claim: candidate } as const;
}

export function evaluateClaims<T extends Value>(claims?: Claim<T>[]) {
  const { status, claim } = assessClaims(claims);
  if (status === "supported") return { status, value: claim.value } as const;
  return { status } as const;
}

export function sameModel(a: { manufacturer: string; model: string }, b: { manufacturer: string; model: string }) {
  return a.manufacturer.trim().toLowerCase() === b.manufacturer.trim().toLowerCase() &&
    a.model.trim().toLowerCase() === b.model.trim().toLowerCase();
}

export function approvedDefinition(product: ReviewedProduct): AVDeviceData {
  const { name, tag, manufacturer, model, provenance, review } = product;
  const ports: DevicePort[] = review.ports.map(port => {
    const connector = evaluateClaims(port.connector).value ?? "";
    const speedMbps = evaluateClaims(port.speedMbps).value;
    const protocols = evaluateClaims(port.protocols).value;
    const role = evaluateClaims(port.poeRole).value;
    const watts = evaluateClaims(port.poeWatts).value;
    const power = role && role !== "none" ? { role, watts } : undefined;
    return {
      id: port.key, label: port.label, dir: port.dir, signal: port.signal, connector,
      capabilities: speedMbps !== undefined || protocols || power ? { speedMbps, protocols, power } : undefined,
    };
  });
  const maxDrawWatts = evaluateClaims(review.maxDrawWatts).value;
  const poeBudgetWatts = evaluateClaims(review.poeBudgetWatts).value;
  return {
    v: 2, name, tag, manufacturer, model, ports, provenance, datasheetReview: review,
    dimensions: evaluateClaims(review.dimensions).value,
    rackUnits: evaluateClaims(review.rackUnits).value,
    powerCapabilities: maxDrawWatts !== undefined || poeBudgetWatts !== undefined ? { maxDrawWatts, poeBudgetWatts } : undefined,
  };
}

/** Prevent a reviewed revision from changing occupied jacks or dropping project-owned assignments. */
export function checkReviewedUpgrade(existing: AVDeviceData, next: AVDeviceData, connected: Set<string>) {
  if (!existing.datasheetReview && !next.datasheetReview) return;
  if (!sameModel(existing, next)) throw new Error("datasheetReview.otherModel");
  const ports = new Map(next.ports.map(port => [port.id, port]));
  for (const old of existing.ports) {
    const updated = ports.get(old.id);
    if (!updated && old.assignment) throw new Error("datasheetReview.assignedPort");
    if (!connected.has(old.id)) continue;
    if (!updated || old.dir !== updated.dir || old.label !== updated.label || old.signal !== updated.signal ||
        old.connector !== updated.connector || old.capabilities?.speedMbps !== updated.capabilities?.speedMbps ||
        JSON.stringify(canonical(old.capabilities?.protocols ?? [])) !== JSON.stringify(canonical(updated.capabilities?.protocols ?? [])) ||
        old.capabilities?.power?.role !== updated.capabilities?.power?.role ||
        old.capabilities?.power?.watts !== updated.capabilities?.power?.watts) {
      throw new Error("datasheetReview.connectedPort");
    }
  }
}
