import { useContext, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useReactFlow } from "@xyflow/react";
import { useT } from "@/lib/i18n";
import type { DevicePort } from "./av-device-node";

import { NetworkDrawingContext } from "../network-drawing-context";
import { NetworkAssignmentFields, readNetworkAssignment } from "../network-assignment-fields";
import { isPlannableInterface } from "@/lib/network-plan";
import { isNetworkSwitch } from "@/lib/switch-schedule";
import { useSignals } from "@/lib/signal-types";
type Props = { remove?: () => void; nodeId: string; port: DevicePort; save: (patch: Partial<DevicePort>) => void; close: () => void };

export function PortSettings({ nodeId, port, save, close, remove }: Props) {
  const t = useT();
  const signals = useSignals();
  const dialog = useRef<HTMLDialogElement>(null);
  const { getEdges, getNode } = useReactFlow();
  const { openPort, getNetworks } = useContext(NetworkDrawingContext);
  const node = getNode(nodeId);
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
            side: (value("side") || undefined) as DevicePort["side"], order: numeric("order"),
            label: value("label"), connector: value("connector"), signal: value("signal"),
            dir: value("dir") as DevicePort["dir"],
            capabilities: {
              protocols: [...new Set(value("protocols").split(",").map(s => s.trim()).filter(Boolean))],
              speedMbps: numeric("speed"),
              power: role ? { role, watts: numeric("power") } : undefined,
            },
            assignment: readNetworkAssignment(event.currentTarget, port.assignment),
          });
          close();
        }}>
        <strong>{t("Port settings")} · {port.label}</strong>
        <label>{t("Label")}<input name="label" defaultValue={port.label} /></label>
        <label>{t("Connector type (optional)")}<input name="connector" defaultValue={port.connector} /></label>
        <label>{t("Signal")}<select name="signal" defaultValue={port.signal}>{signals.map(s =>
          <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
        <div className="flex gap-3">
          <label>{t("Port side")}<select name="side" defaultValue={port.side ?? ""}>
            <option value="">{t("Automatic")}</option>
            {["Left","Right","Top","Bottom"].map(side => <option key={side} value={side.toLowerCase()}>{t(side)}</option>)}
          </select></label>
          <label>{t("Order")}<input className="w-20" name="order" type="number" min="0" defaultValue={port.order} /></label>
        </div>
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
        <NetworkAssignmentFields assignment={port.assignment} networks={getNetworks?.() ?? []} />
        <div className="flex flex-wrap justify-end gap-4">
          {openPort && node && (isNetworkSwitch(node) || isPlannableInterface(port)) && <button type="button" className="mr-auto text-primary"
            onClick={() => { close(); openPort({ deviceId: nodeId, portId: port.id }); }}>{t("network.viewPort")}</button>}
          {remove && <button type="button" onClick={remove}>{t("Remove port")}</button>}
          <button type="button" onClick={close}>{t("Cancel")}</button>
          <button className="rounded bg-primary px-3 py-1 text-primary-foreground">{t("Apply")}</button>
        </div>
      </form>
    </dialog>, document.body);
}
