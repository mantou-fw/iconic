import { useContext } from "react";
import { NetworkDrawingContext } from "../network-drawing-context";
import type { PoeBudgetOverride, PoePortOverride } from "@/lib/poe-overrides";
import type { NetworkMode } from "@/lib/switch-schedule";
import { useUpdateNodeInternals } from "@xyflow/react";
import { portLayout, portSide, stripHeight } from "@/lib/port-layout";
import { PortSettings } from "./port-settings";
import { useT } from "@/lib/i18n";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Handle, Position, useReactFlow, type NodeProps } from "@xyflow/react";
import { Plus, X } from "lucide-react";

import {
  findSignal,
  nextSignal,
  signalColor,
  useSignals,
  type SignalType,
} from "@/lib/signal-types";
import { tagKey } from "@/lib/device-identity";
import { useDeviceIdentity } from "@/components/device-identity-context";
import { cn } from "@/lib/utils";
import type { DatasheetReview, DevicePower } from "@/lib/datasheet-review";
import type { ProductImport } from "@/lib/ai-imports";
import { ImportEvidence } from "@/components/import-evidence";

export type DevicePort = {
  id: string;
  libraryPortId?: string;
  label: string;
  connector: string;
  signal: SignalType;
  dir: "in" | "out" | "both";
  side?: "left" | "right" | "top" | "bottom";
  order?: number;
  capabilities?: {
    protocols?: string[];
    speedMbps?: number;
    power?: { role: "source" | "sink"; watts?: number };
  };
  poeOverride?: PoePortOverride;
  assignment?: { address?: string; vlan?: number; mode?: NetworkMode };
};

export type AVDeviceData = {
  provenance?: ProductImport['provenance'];
  dimensions?: ProductImport['dimensions'];
  rackUnits?: number;
  powerCapabilities?: DevicePower;
  poeBudgetOverride?: PoeBudgetOverride;
  datasheetReview?: DatasheetReview;
  /** Drawing reference designator, e.g. "DSP-01". */
  tag: string;
  networkSwitch?: boolean;
  name: string;
  manufacturer: string;
  model: string;
  ports: DevicePort[];
  /** Shape version, so the legacy cleanup below only ever runs once. */
  v?: number;
};

const SCHEMA_V = 2;

let portSeq = 0;
const newPortId = () =>
  `p${Date.now().toString(36)}${(++portSeq).toString(36)}`;

/**
 * Datatype names inherited from the generic schema node. They are meaningless
 * on an AV drawing, where the column holds a connector type instead.
 */
const GENERIC_TYPES = new Set([
  "string",
  "text",
  "number",
  "int",
  "integer",
  "float",
  "double",
  "decimal",
  "boolean",
  "bool",
  "date",
  "datetime",
  "timestamp",
  "uuid",
  "json",
  "object",
  "array",
  "null",
  "—",
]);

const cleanConnector = (value: unknown) => {
  const s = typeof value === "string" ? value.trim() : "";
  return GENERIC_TYPES.has(s.toLowerCase()) ? "" : s;
};

export const makePort = (
  dir: "in" | "out",
  signal: SignalType = "audio",
): DevicePort => ({
  id: newPortId(),
  label: dir === "in" ? "Input" : "Output",
  connector: "",
  signal,
  dir,
});

export const makeDeviceData = (): AVDeviceData => ({
  tag: "DEV-01",
  name: "Device",
  manufacturer: "",
  model: "",
  ports: [makePort("in"), makePort("out")],
  v: SCHEMA_V,
});

/** Upgrades nodes saved by the earlier generic schema node. */
export function normalizeDeviceData(data: any): AVDeviceData {
  if (Array.isArray(data?.ports)) {
    if (data.v === SCHEMA_V) return data as AVDeviceData;
    return {
      ...data,
      v: SCHEMA_V,
      ports: data.ports.map((p: DevicePort) => ({
        ...p,
        connector: cleanConnector(p.connector),
      })),
    } as AVDeviceData;
  }
  const legacyFields = Array.isArray(data?.fields) ? data.fields : [];
  return {
    ...data,
    tag: data?.tag ?? "DEV-01",
    name: data?.name ?? data?.label ?? "Device",
    manufacturer: data?.manufacturer ?? "",
    model: data?.model ?? "",
    v: SCHEMA_V,
    ports: legacyFields.map((f: any, i: number) => ({
      id: f.id ?? newPortId(),
      label: f.name ?? `Port ${i + 1}`,
      connector: cleanConnector(f.type),
      signal: "audio" as SignalType,
      dir: (i % 2 === 0 ? "in" : "out") as "in" | "out",
    })),
  };
}

/* Bare, borderless inputs so the block reads as a drawing, not a form. */
function CellInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      {...props}
      className={cn(
        "nodrag nopan rounded-md bg-transparent px-1 outline-none transition-colors",
        "focus:bg-background/80 focus:ring-2 focus:ring-[var(--primary)]/35",
        "placeholder:text-muted-foreground/45",
        className,
      )}
    />
  );
}

function PortRow({
  port,
  nodeId,
  onChange,
  onRemove,
}: {
  port: DevicePort;
  nodeId: string;
  onChange: (patch: Partial<DevicePort>) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const signals = useSignals();
  const color = signalColor(signals, port.signal);
  const side = portSide(port);
  const isIn = side === "left";
  const { locatedPort } = useContext(NetworkDrawingContext);
  const located = locatedPort?.deviceId === nodeId && locatedPort.portId === port.id;
  const locateClass = located ? "!outline-2 !outline-offset-2 !outline-primary" : undefined;
  const [editing, setEditing] = useState(false);

  if (side === "top" || side === "bottom") {
    return <div className="relative flex min-w-0 flex-1 items-center justify-center">
      <Handle type={port.dir === "in" ? "target" : "source"} position={side === "top" ? Position.Top : Position.Bottom}
        id={port.id} className={locateClass} style={{ background: color, width: 9, height: 9 }} />
      <button className="nodrag nopan max-h-14 truncate font-mono text-[10px] [writing-mode:vertical-rl] hover:underline"
        title={port.label + " · " + port.connector} onClick={() => setEditing(true)}>{port.label || "…"}</button>
      {editing && <PortSettings port={port} nodeId={nodeId} save={onChange} close={() => setEditing(false)} remove={onRemove} />}
    </div>;
  }

  const swatch = (
    <button
      title={`${findSignal(signals, port.signal).label} — ${t("Click to change")}`}
      onClick={() => onChange({ signal: nextSignal(signals, port.signal) })}
      className="nodrag nopan h-3.5 w-[3px] shrink-0 rounded-full transition-transform hover:scale-y-125"
      style={{ background: color }}
    />
  );

  const label = (
    <CellInput
      value={port.label}
      placeholder={t("Signal")}
      onChange={(e) => onChange({ label: e.target.value })}
      className={cn(
        "min-w-0 flex-1 text-[11px] leading-none",
        !isIn && "text-right",
      )}
    />
  );

  // Optional: an empty connector shows nothing until the row is hovered.
  const connector = (
    <CellInput
      value={port.connector}
      placeholder={t("conn")}
      title={t("Connector type (optional)")}
      onChange={(e) => onChange({ connector: e.target.value })}
      className={cn(
        "w-11 shrink-0 font-mono text-[9px] uppercase leading-none text-muted-foreground",
        "placeholder:text-transparent group-hover:placeholder:text-muted-foreground/40",
        "focus:placeholder:text-muted-foreground/40",
        !isIn && "text-right",
      )}
    />
  );

  return (
    <div
      className={cn(
        "group relative flex h-[26px] items-center gap-1 transition-colors",
        "hover:bg-black/[0.03] dark:hover:bg-white/[0.05]",
        isIn ? "pl-2 pr-1" : "pl-1 pr-2",
      )}
    >
      <Handle
        type={port.dir === "in" ? "target" : "source"}
        position={isIn ? Position.Left : Position.Right}
        id={port.id}
        className={locateClass}
        style={{
          background: color,
          border: "1.5px solid #fff",
          width: 9,
          height: 9,
          boxShadow: "0 1px 2px rgba(0,0,0,.25)",
        }}
      />
      {isIn ? (
        <>
          {swatch}
          {label}
          {connector}
        </>
      ) : (
        <>
          {connector}
          {label}
          {swatch}
        </>
      )}
      <button type="button" title={t("Port settings")} aria-label={t("Port settings") + " " + port.label}
        onClick={() => setEditing(true)}
        className={cn("nodrag nopan absolute top-1 bg-background px-1 text-[10px] focus:opacity-100 group-hover:opacity-100",
          port.dir !== "both" && "opacity-0", isIn ? "right-4" : "left-4")}>
        {port.dir === "both" ? "↔" : "⚙"}
      </button>
      {editing && <PortSettings port={port} nodeId={nodeId} save={onChange} close={() => setEditing(false)} />}
      <button
        title={t("Remove port")}
        onClick={onRemove}
        className={cn(
          "nodrag nopan absolute top-0.5 opacity-0 transition-opacity group-hover:opacity-100",
          "rounded-sm p-0.5 text-muted-foreground hover:text-destructive",
          isIn ? "right-0" : "left-0",
        )}
      >
        <X size={9} />
      </button>
    </div>
  );
}

function AVDeviceNodeImpl({
  id,
  data,
  selected,
}: NodeProps & { data: AVDeviceData }) {
  const t = useT();
  const { updateNodeData, setEdges } = useReactFlow();

  const { rename } = useDeviceIdentity();
  const [tagDraft, setTagDraft] = useState(data.tag);
  const [tagError, setTagError] = useState<string>();
  const cancelTag = useRef(false);
  useEffect(() => { setTagDraft(data.tag); setTagError(undefined); }, [data.tag]);

  const commitTag = () => {
    if (cancelTag.current) {
      cancelTag.current = false;
      setTagDraft(data.tag);
      return;
    }
    const error = rename(id, tagDraft);
    setTagError(error);
    if (error) setTagDraft(data.tag);
    else if (tagDraft !== data.tag) setTagDraft(tagKey(tagDraft));
  };

  const patch = useCallback(
    (p: Partial<AVDeviceData>) => updateNodeData(id, p),
    [id, updateNodeData],
  );

  const setPorts = useCallback(
    (ports: DevicePort[]) => patch({ ports }),
    [patch],
  );

  const layout = portLayout(data.ports);
  const refresh = useUpdateNodeInternals();
  useEffect(() => { refresh(id); }, [refresh, id, data.ports]);

  const updatePort = (portId: string, p: Partial<DevicePort>) =>
    setPorts(data.ports.map((x) => (x.id === portId ? { ...x, ...p } : x)));

  const removePort = (portId: string) => {
    setPorts(data.ports.filter((port) => port.id !== portId));
    setEdges((edges) => edges.filter((edge) =>
      !(edge.source === id && edge.sourceHandle === portId)
      && !(edge.target === id && edge.targetHandle === portId),
    ));
  };

  const strip = (ports: DevicePort[]) => ports.length > 0 && (
    <div className="flex px-2" style={{height: stripHeight}}>
      {ports.map(port => <PortRow key={port.id} port={port} nodeId={id}
        onChange={p => updatePort(port.id, p)} onRemove={() => removePort(port.id)} />)}
    </div>
  );
  const addPort = (dir: "in" | "out") =>
    setPorts([...data.ports, makePort(dir)]);

  return (
    <div
      style={{ width: layout.width }}
      className={cn(
        "overflow-visible rounded-[12px] border border-[var(--hairline)]",
        "bg-[var(--glass)] text-card-foreground backdrop-blur-xl",
        "shadow-[var(--shadow-card)] transition-shadow duration-150",
        selected &&
          "border-[var(--primary)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_25%,transparent),var(--shadow-panel)]",
      )}
    >
      {strip(layout.top)}
      {/* Title block — reference designator, description, make/model */}
      <div className="border-b border-[var(--hairline)] bg-black/[0.03] px-2 py-1.5 dark:bg-white/[0.04]">
        <div className="flex items-center gap-1.5">
          <CellInput
            value={tagDraft}
            placeholder={t("TAG")}
            title={t("Reference designator")}
            aria-invalid={!!tagError}
            onChange={(e) => { setTagDraft(e.target.value.toUpperCase()); setTagError(undefined); }}
            onBlur={commitTag}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.stopPropagation();
              if (event.key === "Escape") cancelTag.current = true;
              event.currentTarget.blur();
            }}
            className="w-[64px] shrink-0 rounded-md border border-[var(--hairline)] bg-background/70 py-[1px] text-center font-mono text-[10px] font-semibold uppercase leading-tight tracking-tight"
          />
          <CellInput
            value={data.name}
            placeholder={t("Description")}
            onChange={(e) => patch({ name: e.target.value })}
            className="min-w-0 flex-1 text-[12px] font-semibold leading-tight"
          />
        </div>
        {tagError && <p role="alert" className="text-xs text-destructive">{tagError}</p>}
        <div className="mt-0.5 flex items-center gap-1">
          <CellInput
            value={data.manufacturer}
            placeholder={t("Manufacturer")}
            onChange={(e) => patch({ manufacturer: e.target.value })}
            className="min-w-0 flex-1 text-[9px] uppercase tracking-wide text-muted-foreground"
          />
          <CellInput
            value={data.model}
            placeholder={t("Model")}
            onChange={(e) => patch({ model: e.target.value })}
            className="w-[96px] shrink-0 text-right font-mono text-[9px] text-muted-foreground"
          />
        </div>
      </div>

      {/* Physical placement is independent of cable direction. */}
      {data.provenance && <ImportEvidence provenance={data.provenance} />}
      <div className="grid grid-cols-2 py-0.5">
        <div className="border-r border-[var(--hairline)]">
          <div className="px-2 pt-1 pb-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/70">
            {" "}
            {t("Left")}{" "}
          </div>
          {layout.left.map((port) => (
            <PortRow
              key={port.id}
              port={port}
              nodeId={id}
              onChange={(p) => updatePort(port.id, p)}
              onRemove={() => removePort(port.id)}
            />
          ))}
          <button
            onClick={() => addPort("in")}
            className="nodrag nopan flex w-full items-center gap-1 px-2 py-1 text-[10px] text-muted-foreground/80 transition-colors hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]"
          >
            <Plus size={10} strokeWidth={2.2} /> {t("Input")}{" "}
          </button>
        </div>
        <div>
          <div className="px-2 pt-1 pb-0.5 text-right text-[9px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/70">
            {" "}
            {t("Right")}{" "}
          </div>
          {layout.right.map((port) => (
            <PortRow
              key={port.id}
              port={port}
              nodeId={id}
              onChange={(p) => updatePort(port.id, p)}
              onRemove={() => removePort(port.id)}
            />
          ))}
          <button
            onClick={() => addPort("out")}
            className="nodrag nopan flex w-full items-center justify-end gap-1 px-2 py-1 text-[10px] text-muted-foreground/80 transition-colors hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]"
          >
            <Plus size={10} strokeWidth={2.2} /> {t("Output")}{" "}
          </button>
        </div>
      </div>
      {strip(layout.bottom)}
    </div>
  );
}

export const AVDeviceNode = memo(AVDeviceNodeImpl);
