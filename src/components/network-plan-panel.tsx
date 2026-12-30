import { ArrowUpRight, Pencil, Plus } from "lucide-react";
import { Fragment, useState } from "react";
import { useT } from "@/lib/i18n";
import type { InterfaceAssignment, NetworkDefinition, NetworkPlan } from "@/lib/network-plan";
import { portKey, type PortRef } from "@/lib/switch-schedule";
import { NetworkAssignmentFields, networkAction as action, networkControl as control, readNetworkAssignment } from "./network-assignment-fields";

function NetworkDefinitionForm({ network, onSave, onRemove, close }: {
  network?: NetworkDefinition;
  onSave: (value: Omit<NetworkDefinition, "id">) => void;
  onRemove?: () => void;
  close: () => void;
}) {
  const t = useT();
  return (
    <form className="grid gap-2 rounded-lg border border-border bg-background p-3 sm:grid-cols-2 lg:grid-cols-3"
      aria-label={t(network ? "networkPlan.editNetwork" : "networkPlan.add")} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const text = (key: string) => String(fields.get(key) ?? "").trim();
        if (!text("name") || !text("cidr")) return;
        onSave({ name: text("name"), cidr: text("cidr"), gateway: text("gateway") || undefined,
          vlan: text("vlan") ? Number(text("vlan")) : undefined, owner: text("owner") || undefined });
      }}>
      <label className="grid gap-1 text-xs text-muted-foreground">{t("networkPlan.name")}
        <input required name="name" className={control} defaultValue={network?.name} />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">{t("networkPlan.cidr")}
        <input required name="cidr" className={control} defaultValue={network?.cidr} placeholder="192.0.2.0/24" />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">{t("networkPlan.gateway")}
        <input name="gateway" className={control} defaultValue={network?.gateway} placeholder="192.0.2.1" />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">{t("networkPlan.owner")}
        <input name="owner" className={control} defaultValue={network?.owner} />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">VLAN
        <input name="vlan" type="number" min="1" max="4094" className={control} defaultValue={network?.vlan} />
      </label>
      <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-3">
        <button type="submit" className={action}>{t("Apply")}</button>
        <button type="button" className={action} onClick={close}>{t("Cancel")}</button>
        {onRemove && <button type="button" className={`${action} text-destructive`} onClick={onRemove}>{t("networkPlan.remove")}</button>}
      </div>
    </form>
  );
}

function NetworkIssues({ issues }: { issues: string[] }) {
  const t = useT();
  return issues.length ? <ul className="space-y-0.5 text-xs text-destructive">
    {issues.map(issue => <li key={issue}>{t(`networkPlan.issue.${issue}`)}</li>)}
  </ul> : null;
}

export function NetworkPlanPanel({ plan, focus, onChangeNetworks, onAssignment, onLocate, getAssignment }: {
  plan: NetworkPlan;
  focus?: PortRef;
  onChangeNetworks: (update: (current: NetworkDefinition[]) => NetworkDefinition[]) => void;
  onAssignment: (at: PortRef, assignment: InterfaceAssignment | undefined) => void;
  onLocate: (at: PortRef, cableId?: string) => void;
  getAssignment: (at: PortRef) => InterfaceAssignment | undefined;
}) {
  const t = useT();
  const { networks, interfaces } = plan;
  const [editingNetwork, setEditingNetwork] = useState<{ id?: string }>();
  const currentNetwork = networks.find(item => item.id === editingNetwork?.id);
  const focused = focus && interfaces.find(row => portKey(row) === portKey(focus));
  const [editingPort, setEditingPort] = useState(focused ? portKey(focused) : undefined);
  const networkById = new Map(networks.map(item => [item.id, item]));
  const usedNetworks = new Set(interfaces.map(row => row.networkId));

  return (
    <section aria-label={t("networkPlan.title")} className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("networkPlan.title")}</h3>
        <button type="button" className={`${action} flex items-center gap-1.5`} onClick={() => setEditingNetwork({})}>
          <Plus size={14} aria-hidden="true" />{t("networkPlan.add")}
        </button>
      </div>
      {networks.length > 0 && <div className="overflow-x-auto rounded-md border border-border bg-background">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2">{t("networkPlan.name")}</th>
              <th scope="col" className="px-3 py-2">{t("networkPlan.cidr")}</th>
              <th scope="col" className="px-3 py-2">{t("networkPlan.gateway")}</th>
              <th scope="col" className="px-3 py-2">VLAN</th>
              <th scope="col" className="px-3 py-2">{t("networkPlan.owner")}</th>
              <th scope="col" className="px-3 py-2">{t("networkPlan.nextFree")}</th>
              <th scope="col" className="px-3 py-2">{t("network.actions")}</th>
            </tr>
          </thead>
          <tbody>
            {networks.map(network => <tr key={network.id} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-2 font-medium">{network.name}<NetworkIssues issues={network.issues} /></th>
              <td className="px-3 py-2 font-mono">{network.cidr}</td>
              <td className="px-3 py-2 font-mono">{network.gateway || "—"}</td>
              <td className="px-3 py-2 tabular-nums">{network.vlan ?? "—"}</td>
              <td className="px-3 py-2">{network.owner || "—"}</td>
              <td className="px-3 py-2 font-mono">{network.nextFreeAddress ?? "—"}</td>
              <td className="px-3 py-2">
                <button type="button" className={action} aria-label={`${t("networkPlan.editNetwork")} · ${network.name}`}
                  onClick={() => setEditingNetwork({ id: network.id })}><Pencil size={14} aria-hidden="true" /></button>
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      {editingNetwork && <NetworkDefinitionForm key={currentNetwork?.id ?? ""} network={currentNetwork}
        close={() => setEditingNetwork(undefined)} onSave={fields => {
          const networkId = currentNetwork?.id ?? crypto.randomUUID();
          onChangeNetworks(current => currentNetwork
            ? current.map(item => item.id === networkId ? { ...item, ...fields } : item)
            : [...current, { ...fields, id: networkId }]);
          setEditingNetwork(undefined);
        }} onRemove={currentNetwork && !usedNetworks.has(currentNetwork.id) ? () => {
          onChangeNetworks(current => current.filter(item => item.id !== currentNetwork.id));
          setEditingNetwork(undefined);
        } : undefined} />}
      <details open={focused ? true : undefined} className="space-y-2">
        <summary className="cursor-pointer text-sm font-medium">
          {t("networkPlan.interfaces")} <span className="text-muted-foreground">({interfaces.length})</span>
        </summary>
        {!interfaces.length ? <p className="text-sm text-muted-foreground">{t("networkPlan.noInterfaces")}</p> : (
          <div className="overflow-x-auto rounded-md border border-border bg-background">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  {["interface", "network", "addressMode", "membership", "checks"].map(column =>
                    <th scope="col" key={column} className="px-3 py-2">{t(`networkPlan.${column}`)}</th>)}
                  <th scope="col" className="px-3 py-2">{t("network.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {interfaces.map(row => {
                  const key = portKey(row);
                  const network = row.networkId ? networkById.get(row.networkId) : undefined;
                  const vlanText = row.mode === "trunk" ? row.trunkVlans.join(", ") : row.vlan;
                  const assignment = getAssignment(row);
                  return <Fragment key={key}>
                    <tr data-network-focus={focused && key === portKey(focused) ? "" : undefined}
                      className={`border-t border-border align-top ${focused && key === portKey(focused) ? "bg-primary/10" : ""}`}>
                      <th scope="row" className="px-3 py-2 font-medium">{row.deviceLabel} · {row.portLabel}</th>
                      <td className="px-3 py-2">{network?.name ?? (row.networkId ? t("Unknown") : "—")}</td>
                      <td className="px-3 py-2">
                        {row.addressMode ? t(`networkPlan.${row.addressMode}`) : "—"}
                        {row.address && <span className="block font-mono">{row.address}</span>}
                      </td>
                      <td className="px-3 py-2">
                        {row.mode ? t(`network.${row.mode}`) : "—"}{vlanText && <span className="block">VLAN {vlanText}</span>}
                      </td>
                      <td className="px-3 py-2"><NetworkIssues issues={row.issues} /></td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          <button type="button" className={action} aria-label={`${t("networkPlan.editInterface")} · ${row.deviceLabel} · ${row.portLabel}`}
                            aria-expanded={editingPort === key} onClick={() => setEditingPort(editingPort === key ? undefined : key)}>
                            <Pencil size={14} aria-hidden="true" />
                          </button>
                          <button type="button" className={action} aria-label={`${t("network.locate")} · ${row.deviceLabel} · ${row.portLabel}`}
                            onClick={() => onLocate(row, row.links.length === 1 ? row.links[0]?.cableId : undefined)}>
                            <ArrowUpRight size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {editingPort === key && <tr className="border-t border-border"><td colSpan={6} className="p-3">
                      <form key={JSON.stringify(assignment)} className="grid gap-2" aria-label={t("networkPlan.editInterface")}
                        onSubmit={event => {
                          event.preventDefault();
                          onAssignment(row, readNetworkAssignment(event.currentTarget, assignment));
                          setEditingPort(undefined);
                        }}>
                        <NetworkAssignmentFields assignment={assignment} networks={networks} />
                        <div className="flex gap-2">
                          <button className={action} type="submit">{t("Apply")}</button>
                          <button className={action} type="button" onClick={() => setEditingPort(undefined)}>{t("Cancel")}</button>
                        </div>
                      </form>
                    </td></tr>}
                  </Fragment>;
                })}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}
