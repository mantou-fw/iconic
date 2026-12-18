import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useReactFlow } from "@xyflow/react";
import { useT } from "@/lib/i18n";
import type { DevicePort } from "./av-device-node";

type Props = { nodeId: string; port: DevicePort; save: (patch: Partial<DevicePort>) => void; close: () => void };

export function PortSettings({ nodeId, port, save, close }: Props) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const { getEdges } = useReactFlow();
  const edges = getEdges();
  const caps = port.capabilities;
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(
    <dialog ref={dialog} onCancel={close} aria-label={t("Port settings")}
      className="nodrag nopan nowheel m-auto max-h-[90vh] w-96 rounded-xl border border-border bg-background p-5 text-foreground shadow-xl backdrop:bg-black/40">
      <form className="grid gap-3 text-sm [&_label]:grid [&_label]:gap-1 [&_input]:rounded [&_input]:border [&_input]:p-1 [&_select]:border [&_select]:p-1"
        onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const value = (key: string) => String(fields.get(key) ?? "").trim();
          const numeric = (key: string) => value(key) ? Number(value(key)) : undefined;
          const role = value("role") as "source" | "sink" | "";
          save({
            dir: value("dir") as DevicePort["dir"],
            capabilities: {
              protocols: [...new Set(value("protocols").split(",").map(s => s.trim()).filter(Boolean))],
              speedMbps: numeric("speed"),
              power: role ? { role, watts: numeric("power") } : undefined,
            },
            assignment: { address: value("ip") || undefined, vlan: numeric("vlan") },
          });
          close();
        }}>
        <strong>{t("Port settings")} · {port.label}</strong>
        <select name="dir" aria-label={t("Port settings")} defaultValue={port.dir}>
          <option value="in" disabled={edges.some(e => e.source === nodeId && e.sourceHandle === port.id)}>{t("Input")}</option>
          <option value="out" disabled={edges.some(e => e.target === nodeId && e.targetHandle === port.id)}>{t("Output")}</option>
          <option value="both">{t("Bidirectional")}</option>
        </select>
        <label>{t("Protocols (comma separated)")}<input name="protocols" defaultValue={caps?.protocols?.join(", ")} /></label>
        <label>{t("Link speed (Mbps)")}<input type="number" min="0.001" step="any" name="speed" defaultValue={caps?.speedMbps} /></label>
        <label>{t("Power role")}<select name="role" defaultValue={caps?.power?.role ?? ""}>
          <option value="">{t("Unknown")}</option>
          <option value="source">{t("Supplies power")}</option>
          <option value="sink">{t("Receives power")}</option>
        </select></label>
        <label>{t("Power (W)")}<input type="number" min="0" step="any" name="power" defaultValue={caps?.power?.watts} /></label>
        <label>{t("Project IP address")}<input name="ip" defaultValue={port.assignment?.address} /></label>
        <label>VLAN<input type="number" min="1" max="4094" name="vlan" defaultValue={port.assignment?.vlan} /></label>
        <div className="flex justify-end gap-4">
          <button type="button" onClick={close}>{t("Cancel")}</button>
          <button className="rounded bg-primary px-3 py-1 text-primary-foreground">{t("Apply")}</button>
        </div>
      </form>
    </dialog>, document.body);
}
