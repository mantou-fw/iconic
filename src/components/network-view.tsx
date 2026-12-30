import { ArrowUpRight, EthernetPort, Pencil, X } from "lucide-react";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Edge, Node } from "@xyflow/react";
import type { DevicePort } from "./nodes/av-device-node";
import { buildNetworkPlan, type NetworkDefinition, type NetworkPlan } from "@/lib/network-plan";
import { NetworkPlanPanel } from "./network-plan-panel";
import { NetworkAssignmentFields, readNetworkAssignment } from "./network-assignment-fields";
import { PoePanel } from "./poe-panel";
import type { PoeOverrideEdit } from "@/lib/poe-overrides";
import { useT } from "@/lib/i18n";
import {
  buildSwitchSchedule, findPort, isNetworkSwitch, patchCandidates, portKey,
  type PatchError, type PortRef, type SwitchRow,
} from "@/lib/switch-schedule";

export type NetworkFocus = { deviceId?: string; portId?: string; cableId?: string };

type Props = {
  nodes: Node[];
  edges: Edge[];
  focus: NetworkFocus;
  networks?: NetworkDefinition[];
  onChangeNetworks: (update: (current: NetworkDefinition[]) => NetworkDefinition[]) => void;
  onClose: () => void;
  onLocate: (port: PortRef, cableId?: string) => void;
  onPatch: (at: PortRef, to: PortRef, cableId?: string) => PatchError | undefined;
  onUnpatch: (id: string) => void;
  onAssignment: (at: PortRef, assignment: DevicePort["assignment"]) => void;
  onPoeOverride: (edit: PoeOverrideEdit) => void;
  onSwitch: (id: string, value: boolean) => void;
};

const control = "min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground";
const action = "rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";
const badge = "whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium";

export function NetworkButton({ onOpen, disabled }: { onOpen: () => void; disabled: boolean }) {
  const t = useT();
  return (
    <button type="button" onClick={onOpen} disabled={disabled}
      className="absolute right-4 top-3 z-20 flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground shadow-sm hover:bg-muted">
      <EthernetPort aria-hidden="true" size={16} />{t("network.title")}
    </button>
  );
}

function PortEditor({ row, at, nodes, edges, networks, onPatch, onUnpatch, onAssignment, close }: Pick<Props, "nodes" | "edges" | "onPatch" | "onUnpatch" | "onAssignment"> & {
  row: SwitchRow; at: PortRef; networks: NetworkPlan["networks"]; close: () => void;
}) {
  const t = useT();
  const formId = useId();
  const assignment = findPort(nodes.find(node => node.id === at.deviceId), at.portId)?.assignment;
  const [linkIndex, setLinkIndex] = useState(0);
  const [moveLocal, setMoveLocal] = useState(false);
  const [error, setError] = useState<PatchError>();
  const link = row.links[linkIndex];
  const peer = link?.peer;
  const fixed = moveLocal && peer?.resolved ? peer : at;
  const switchIds = new Set(nodes.filter(isNetworkSwitch).map(node => node.id));
  const choices = patchCandidates(nodes, edges, fixed, link?.cableId).filter(candidate =>
    !moveLocal || switchIds.has(candidate.ref.deviceId));
  const selected = moveLocal ? at : peer;
  const selectedKey = selected ? portKey(selected) : "";
  const initialChoice = choices.find(candidate => portKey(candidate.ref) === selectedKey) ? selectedKey : "";
  const [choice, setChoice] = useState(initialChoice);
  const next = choices.find(candidate => portKey(candidate.ref) === choice);
  const setEndpoint = (movingLocal: boolean, index: number) => {
    setMoveLocal(movingLocal);
    setLinkIndex(index);
    setChoice("");
    setError(undefined);
  };

  return (
    <div className="grid gap-4 rounded-lg border border-border bg-background p-4 min-[900px]:grid-cols-2">
      <form className="grid content-start gap-3" onSubmit={event => {
        event.preventDefault();
        if (!next || next.occupied) return;
        const problem = onPatch(fixed, next.ref, link?.cableId);
        if (problem) setError(problem);
        else close();
      }}>
        <h3 className="font-medium">{t("network.patch")}</h3>
        {row.links.length > 1 && <label className="grid gap-1 text-xs text-muted-foreground">
          <span id={formId + "-cable"}>{t("network.cable")}</span>
          <select aria-labelledby={formId + "-cable"} className={control} value={linkIndex} onChange={event => setEndpoint(false, Number(event.target.value))}>
            {row.links.map((item, index) => <option key={item.cableId} value={index}>
              {item.cableLabel ?? item.cableId} · {item.peer?.deviceLabel} {item.peer?.portLabel}
            </option>)}
          </select>
        </label>}
        {peer?.resolved && <label className="grid gap-1 text-xs text-muted-foreground">
          <span id={formId + "-endpoint"}>{t("network.moveEndpoint")}</span>
          <select aria-labelledby={formId + "-endpoint"} className={control} value={moveLocal ? "local" : "peer"} onChange={event => setEndpoint(event.target.value === "local", linkIndex)}>
            <option value="peer">{t("network.peerPort")}</option>
            <option value="local">{t("network.localPort")}</option>
          </select>
        </label>}
        <label className="grid gap-1 text-xs text-muted-foreground">
          <span id={formId + "-port"}>{t(moveLocal ? "network.localPort" : "network.peerPort")}</span>
          <select aria-labelledby={formId + "-port"} className={control} value={choice} onChange={event => { setChoice(event.target.value); setError(undefined); }}>
            <option value="">{t("network.choosePort")}</option>
            {choices.map(candidate => <option key={portKey(candidate.ref)} value={portKey(candidate.ref)} disabled={candidate.occupied}>
              {candidate.label}{candidate.occupied && ` · ${t("network.occupied")}`}
            </option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{t(`network.${error}`)}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" disabled={!next || next.occupied || choice === selectedKey}
            className={`${action} disabled:opacity-40`}>{t(link ? "network.repatch" : "network.patch")}</button>
          {link && <button type="button" className={action} onClick={() => { onUnpatch(link.cableId); close(); }}>
            {t("network.unpatch")}
          </button>}
        </div>
      </form>
      <form className="grid content-start gap-3 min-[900px]:border-l min-[900px]:pl-4" onSubmit={event => {
        event.preventDefault();
        onAssignment(at, readNetworkAssignment(event.currentTarget, assignment));
        close();
      }}>
        <h3 className="font-medium">{t("network.assignment")}</h3>
        <NetworkAssignmentFields assignment={assignment} networks={networks} />
        <div><button type="submit" className={action}>{t("Apply")}</button></div>
      </form>
    </div>
  );
}

export function NetworkView(props: Props) {
  const { nodes, edges, focus, onClose, onLocate, onSwitch } = props;
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const highlight = useRef<HTMLTableRowElement>(null);
  const plan = useMemo(() => buildNetworkPlan(nodes, edges, props.networks), [nodes, edges, props.networks]);
  const schedule = useMemo(() => buildSwitchSchedule(nodes, edges, plan), [nodes, edges, plan]);
  const byNode = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const interfaceFocus = !schedule.some(device => device.deviceId === focus.deviceId)
    && focus.deviceId && focus.portId ? { deviceId: focus.deviceId, portId: focus.portId } : undefined;
  const [editing, setEditing] = useState<string>();
  const [showSwitches, setShowSwitches] = useState(false);
  const focusedDevice = schedule.find(device => device.deviceId === focus.deviceId && device.ports.length)
    ?? schedule.find(device => device.ports.some(row => row.links.some(link => link.cableId === focus.cableId)));
  const focusedRow = focusedDevice?.ports.find(row => row.portId === focus.portId || row.links.some(link => link.cableId === focus.cableId))
    ?? focusedDevice?.ports[0];

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    const active = highlight.current ?? panel?.querySelector("[data-network-focus]");
    active?.scrollIntoView({ block: "nearest" });
    return () => panel?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="network-title" onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => {
        // Keep schematic shortcuts out of the modal while allowing document history.
        if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") event.stopPropagation();
      }}
      onKeyUp={event => event.stopPropagation()}
      className="m-auto max-h-[90dvh] w-[min(1120px,calc(100vw-24px))] max-w-none overflow-auto rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-background px-5 py-3">
        <EthernetPort size={19} aria-hidden="true" className="text-primary" />
        <h2 id="network-title" className="mr-auto text-base font-semibold">{t("network.title")}</h2>
        <button type="button" className={action} onClick={() => dialog.current?.querySelector("#network-poe")?.scrollIntoView()}>
          {t("poe.title")}
        </button>
        <button type="button" className={action} onClick={() => setShowSwitches(value => !value)} aria-expanded={showSwitches}>
          {t("network.manage")}
        </button>
        <button type="button" className={action} onClick={onClose} aria-label={t("Close")}><X size={16} /></button>
      </div>
      <div className="space-y-5 px-5 py-4">
        {showSwitches && <fieldset className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2 lg:grid-cols-3">
          <legend className="px-2 text-sm font-medium">{t("network.include")}</legend>
          {nodes.filter(node => node.type === "database").map(node => (
            <label key={node.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={isNetworkSwitch(node)} onChange={event => onSwitch(node.id, event.target.checked)} />
              {String(node.data.tag || node.data.name || node.id)}{node.data.tag && node.data.name ? ` · ${node.data.name}` : ""}
            </label>
          ))}
        </fieldset>}
        <NetworkPlanPanel plan={plan} focus={interfaceFocus} onChangeNetworks={props.onChangeNetworks}
          onAssignment={props.onAssignment} onLocate={onLocate}
          getAssignment={at => findPort(byNode.get(at.deviceId), at.portId)?.assignment} />
        {!schedule.length && <p className="text-sm text-muted-foreground">{t("network.empty")}</p>}
        {schedule.map(device => (
          <section key={device.deviceId} className="space-y-2">
            <h3 className="flex flex-wrap items-baseline gap-x-3 text-sm font-semibold">
              {device.tag || device.name || device.deviceId}
              {device.tag && device.name && <span className="font-normal text-muted-foreground">{device.name}</span>}
            </h3>
            {!device.ports.length ? <p className="text-sm text-muted-foreground">{t("network.noPorts")}</p> :
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-muted text-xs text-muted-foreground">
                    <tr>
                      {["localPort", "peerDevice", "peerPort", "cable", "speed", "mode", "assignment", "actions"].map(column =>
                        <th scope="col" className="whitespace-nowrap px-3 py-2" key={column}>{t(`network.${column}`)}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {device.ports.map(row => {
                      const at = { deviceId: device.deviceId, portId: row.portId };
                      const key = portKey(at);
                      const focused = device === focusedDevice && row === focusedRow;
                      return (
                        <Fragment key={row.portId}>
                          <tr ref={focused ? highlight : undefined} className={`border-t border-border align-top ${focused ? "bg-primary/10" : ""}`}>
                            <th scope="row" className="whitespace-nowrap px-3 py-3 font-medium">
                              <span className="block">{row.label || row.portId}</span>
                              {row.connector && <span className="text-xs font-normal text-muted-foreground">{row.connector}</span>}
                            </th>
                            <td className="px-3 py-3">{row.links.length
                              ? row.links.map(link => <div key={link.cableId}>{link.peer?.deviceLabel ?? t("Unknown")}</div>)
                              : <span className={`${badge} bg-muted text-muted-foreground`}>{t("network.spare")}</span>}</td>
                            <td className="px-3 py-3">{row.links.length
                              ? row.links.map(link => <div key={link.cableId}>{link.peer?.portLabel ?? t("Unknown")}</div>) : "—"}</td>
                            <td className="px-3 py-3">
                              {row.links.map(link => <div key={link.cableId} className="font-mono text-xs" title={link.cableId}>{link.cableLabel ?? link.cableId}</div>)}
                              {row.status === "conflict" && <span className={`${badge} bg-destructive/10 text-destructive`}>{t("network.conflict")}</span>}
                              {row.status === "spare" && "—"}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{row.speedMbps == null ? t("Unknown") : `${row.speedMbps} Mbps`}</td>
                            <td className="px-3 py-3">{t(row.mode ? `network.${row.mode}` : "network.unassigned")}</td>
                            <td className="px-3 py-3">
                              {row.addressMode === "dhcp" ? <div>{t("networkPlan.dhcp")}</div> : row.address && <div className="font-mono">{row.address}</div>}
                              {row.vlan != null && <div>VLAN {row.vlan}</div>}
                              {row.mode === "trunk" && row.trunkVlans.length > 0 && <div>{t("networkPlan.trunkVlans")} {row.trunkVlans.join(", ")}</div>}
                              {!row.address && row.addressMode !== "dhcp" && row.vlan == null && !row.trunkVlans.length && "—"}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex gap-1">
                                <button type="button" className={action} title={t("network.edit")}
                                  aria-label={`${t("network.edit")} · ${row.label}`} aria-expanded={editing === key}
                                  onClick={() => setEditing(editing === key ? undefined : key)}><Pencil size={14} /></button>
                                <button type="button" className={action} title={t("network.locate")}
                                  aria-label={`${t("network.locate")} · ${row.label}`}
                                  onClick={() => onLocate(at, row.links.length === 1 ? row.links[0]?.cableId : undefined)}><ArrowUpRight size={14} /></button>
                              </div>
                            </td>
                          </tr>
                          {editing === key && <tr className="border-t border-border bg-muted/40"><td colSpan={8} className="p-3">
                            <PortEditor key={JSON.stringify(row)} {...props} networks={plan.networks} row={row} at={at} close={() => setEditing(undefined)} />
                          </td></tr>}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>}
          </section>
        ))}
        <PoePanel nodes={nodes} edges={edges} onEdit={props.onPoeOverride} />
      </div>
    </dialog>
  );
}
