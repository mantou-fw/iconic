import { useState } from "react";
import { useT } from "@/lib/i18n";
import { addressModes, type InterfaceAssignment, type NetworkPlan } from "@/lib/network-plan";
import { networkModes } from "@/lib/switch-schedule";

export const networkControl = "min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground";
export const networkAction = "rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";

type Networks = NetworkPlan["networks"];

function trunkValues(value: string) {
  return value.trim() ? value.split(",").map(item => item.trim()) : [];
}

export function readNetworkAssignment(form: HTMLFormElement, existing?: InterfaceAssignment): InterfaceAssignment | undefined {
  const fields = new FormData(form);
  const value = (key: string) => String(fields.get(key) ?? "").trim();
  const addressMode = value("addressMode") as InterfaceAssignment["addressMode"] | "";
  const mode = value("mode") as InterfaceAssignment["mode"] | "";
  const trunks = fields.has("trunkVlans") ? [...new Set(trunkValues(value("trunkVlans")).map(Number))].sort((a, b) => a - b)
    : existing?.trunkVlans;
  const next = {
    ...existing,
    mode: mode || undefined,
    networkId: value("networkId") || undefined,
    addressMode: addressMode || undefined,
    address: addressMode === "dhcp" ? undefined : value("address") || undefined,
    vlan: value("vlan") ? Number(value("vlan")) : undefined,
    trunkVlans: mode === "trunk" && trunks?.length ? trunks : undefined,
  };
  return Object.values(next).some(value => value !== undefined) ? next : undefined;
}

export function NetworkAssignmentFields({ assignment, networks }: { assignment?: InterfaceAssignment; networks: Networks }) {
  const t = useT();
  const [networkId, setNetworkId] = useState(assignment?.networkId ?? "");
  const [mode, setMode] = useState(assignment?.mode ?? "");
  const [addressMode, setAddressMode] = useState(assignment?.addressMode ?? (assignment?.address ? "static" : ""));
  const [address, setAddress] = useState(assignment?.address ?? "");
  const [trunks, setTrunks] = useState(assignment?.trunkVlans?.join(", ") ?? "");
  const network = networks.find(item => item.id === networkId);
  const field = "grid gap-1 text-xs text-muted-foreground";

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className={field}>{t("networkPlan.network")}
        <select aria-label={t("networkPlan.network")} name="networkId" className={networkControl} value={networkId} onChange={event => setNetworkId(event.target.value)}>
          <option value="">{t("network.unassigned")}</option>
          {networkId && !network && <option value={networkId}>{t("Unknown")} · {networkId}</option>}
          {networks.map(item => <option key={item.id} value={item.id}>{item.name} · {item.cidr}</option>)}
        </select>
      </label>
      <label className={field}>{t("network.mode")}
        <select aria-label={t("network.mode")} name="mode" className={networkControl} value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
          <option value="">{t("network.unassigned")}</option>
          {networkModes.map(value => <option value={value} key={value}>{t(`network.${value}`)}</option>)}
        </select>
      </label>
      <label className={field}>VLAN
        <input name="vlan" type="number" min="1" max="4094" className={networkControl}
          defaultValue={assignment?.vlan ?? ""} placeholder={mode === "access" ? String(network?.vlan ?? "") : undefined} />
      </label>
      {mode === "trunk" && <label className={field}>{t("networkPlan.trunkVlans")}
        <input name="trunkVlans" className={networkControl} value={trunks} onChange={event => {
          const value = event.target.value;
          const invalid = trunkValues(value).some(item => !/^\d{1,4}$/.test(item) || Number(item) < 1 || Number(item) > 4094);
          event.target.setCustomValidity(invalid ? t("networkPlan.issue.invalidVlan") : "");
          setTrunks(value);
        }} placeholder="10, 20, 30" />
      </label>}
      <label className={field}>{t("networkPlan.addressMode")}
        <select aria-label={t("networkPlan.addressMode")} name="addressMode" className={networkControl} value={addressMode} onChange={event => setAddressMode(event.target.value as typeof addressMode)}>
          <option value="">{t("network.unassigned")}</option>
          {addressModes.map(value => <option key={value} value={value}>{t(`networkPlan.${value}`)}</option>)}
        </select>
      </label>
      <label className={field}>{t("Project IP address")}
        <input name="address" className={networkControl} value={addressMode === "dhcp" ? "" : address} disabled={addressMode === "dhcp"}
          onChange={event => setAddress(event.target.value)} placeholder="192.0.2.10" />
      </label>
      {network?.nextFreeAddress && addressMode !== "dhcp" && (
        <div className="sm:col-span-2">
          <button type="button" className={networkAction} onClick={() => {
            setAddressMode("static");
            setAddress(network.nextFreeAddress!);
          }}>{t("networkPlan.useNext")} · <span className="font-mono">{network.nextFreeAddress}</span></button>
        </div>
      )}
    </div>
  );
}
