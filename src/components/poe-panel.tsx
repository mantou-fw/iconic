import { Zap } from "lucide-react";
import { useMemo, useState } from "react";
import type { Edge, Node } from "@xyflow/react";
import type { AVDeviceData } from "./nodes/av-device-node";
import { useLocale, useT } from "@/lib/i18n";
import { calculatePoe, readPoePort, type PoeWatts } from "@/lib/poe-budget";
import {
  poeBases, poeBudgetOverrideSchema, poePortOverrideSchema, poeRoles,
  type PoeOverrideEdit, type PoePortOverride,
} from "@/lib/poe-overrides";
import { findPort, portKey } from "@/lib/switch-schedule";

type EditorTarget = { deviceId: string; portId?: string; label: string; anchor?: string };
const button = "rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";
const input = "min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground";

function OverrideEditor({ target, node, onEdit, onClose }: {
  target: EditorTarget;
  node: Node;
  onEdit: (edit: PoeOverrideEdit) => void;
  onClose: () => void;
}) {
  const t = useT();
  const data = node.data as unknown as AVDeviceData;
  const port = target.portId === undefined ? undefined : findPort(node, target.portId);
  const override = port ? port.poeOverride : data.poeBudgetOverride;
  const baseRole = readPoePort(data, port).role.value;
  const [role, setRole] = useState<PoePortOverride["role"] | "">(port?.poeOverride?.role ?? baseRole ?? "");
  const [invalid, setInvalid] = useState(false);
  const editTarget = port ? { deviceId: target.deviceId, portId: port.id } : { deviceId: target.deviceId };

  return (
    <form className="grid gap-3 rounded-lg border border-border bg-muted/30 p-3" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const watts = String(fields.get("watts") ?? "");
      const value = {
        watts: watts === "" ? null : Number(watts), unit: "W", basis: fields.get("basis"), source: fields.get("source"),
      };
      if (port) {
        const parsed = poePortOverrideSchema.safeParse({ ...value, role });
        if (!parsed.success) { setInvalid(true); return; }
        onEdit({ deviceId: target.deviceId, portId: port.id, value: parsed.data });
      } else {
        const parsed = poeBudgetOverrideSchema.safeParse(value);
        if (!parsed.success) { setInvalid(true); return; }
        onEdit({ deviceId: target.deviceId, value: parsed.data });
      }
      onClose();
    }}>
      <h5 className="text-sm font-semibold">{t("poe.override")} · {target.label}</h5>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {port && <label className="grid gap-1 text-xs text-muted-foreground">
          {t("poe.role")}
          <select required className={input} value={role} onChange={event => setRole(event.target.value as PoePortOverride["role"] | "")}>
            <option value="">{t("Unknown")}</option>
            {poeRoles.map(value => <option key={value} value={value}>{t(`poe.role.${value}`)}</option>)}
          </select>
        </label>}
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t("poe.watts")}
          <input className={input} type="number" name="watts" disabled={role === "none"} min="0" max="1000000" step="any"
            placeholder={t("Unknown")} defaultValue={override?.watts ?? ""} />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t("poe.basis")}
          <select name="basis" className={input} defaultValue={override?.basis ?? "assumed"}>
            {poeBases.map(basis => <option key={basis} value={basis}>{t(`poe.basis.${basis}`)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          {t("poe.source")}
          <input name="source" className={input} required maxLength={2000} defaultValue={override?.source ?? ""} />
        </label>
      </div>
      {invalid && <p role="alert" className="text-sm text-destructive">{t("poe.invalidOverride")}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={button} type="submit">{t("Apply")}</button>
        {override && <button className={button} type="button" onClick={() => { onEdit(editTarget); onClose(); }}>{t("poe.clearOverride")}</button>}
        <button className={button} type="button" onClick={onClose}>{t("Cancel")}</button>
      </div>
    </form>
  );
}

function Source({ value }: { value: PoeWatts }) {
  const t = useT();
  if (value.origin === "unknown") return null;
  return (
    <div className="mt-0.5 max-w-56 break-words text-xs text-muted-foreground">
      {value.origin === "override" && <>{t("poe.override")} · </>}
      {t(`poe.basis.${value.basis}`)}{value.source && <> · {value.source}</>}
    </div>
  );
}

function Issues({ issues }: { issues: string[] }) {
  const t = useT();
  return (
    <ul className="flex flex-wrap gap-1.5">
      {issues.map(issue => {
        const uncertain = issue.startsWith("unknown");
        return <li key={issue} className={`rounded px-2 py-0.5 text-xs font-medium ${uncertain
          ? "bg-amber-500/15 text-amber-900 dark:text-amber-200" : "bg-destructive/10 text-destructive"}`}>
          {t(`poe.issue.${issue}`)}
        </li>;
      })}
    </ul>
  );
}

export function PoePanel({ nodes, edges, onEdit }: { nodes: Node[]; edges: Edge[]; onEdit: (edit: PoeOverrideEdit) => void }) {
  const t = useT();
  const locale = useLocale();
  const numberFormat = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 9 }), [locale]);
  const { switches } = useMemo(() => calculatePoe(nodes, edges), [nodes, edges]);
  const byId = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const [editor, setEditor] = useState<EditorTarget>();
  const watts = (value: number | null) => value === null ? t("Unknown") : `${numberFormat.format(value)} W`;
  const demand = (value: number, unknownLoadCount: number) => <>{watts(value)}
    {unknownLoadCount > 0 && <> + {t("poe.unknown")}</>}</>;
  const remaining = (value: number | null, knownRemaining: number | null) => <>
    {watts(value)}{value === null && knownRemaining !== null && (
      <span className="block text-xs font-normal text-muted-foreground">
        {t("poe.knownRemaining")} · {watts(knownRemaining)}
      </span>
    )}</>;
  const renderEditor = () => {
    const node = editor && byId.get(editor.deviceId);
    return editor && node && <OverrideEditor key={JSON.stringify([editor.deviceId, editor.portId])}
      target={editor} node={node} onEdit={onEdit} onClose={() => setEditor(undefined)} />;
  };
  const openEditor = (target: EditorTarget) => setEditor(current =>
    current?.deviceId === target.deviceId && current.portId === target.portId && current.anchor === target.anchor
      ? undefined : target);

  return (
    <section id="network-poe" aria-labelledby="network-poe-title" className="scroll-mt-20 space-y-3 border-t border-border pt-4">
      <h3 id="network-poe-title" className="flex items-center gap-2 text-sm font-semibold">
        <Zap size={17} aria-hidden="true" className="text-primary" />{t("poe.title")}
      </h3>
      {!switches.length && <p className="text-sm text-muted-foreground">{t("network.empty")}</p>}
      {switches.map(sw => {
        const label = sw.tag || sw.name || sw.deviceId;
        const switchEditor = editor?.deviceId === sw.deviceId && editor.portId === undefined;
        return <article key={sw.deviceId} className="overflow-hidden rounded-lg border border-border">
          <div className="space-y-3 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">{label}</h4>
              <button type="button" className={button} aria-expanded={switchEditor}
                onClick={() => openEditor({ deviceId: sw.deviceId, label })}>{t("poe.editBudget")}</button>
            </div>
            <dl className="grid grid-cols-1 gap-2 rounded-md bg-muted/50 px-3 py-2 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">{t("poe.budget")}</dt>
                <dd className="font-medium tabular-nums">{watts(sw.budget.watts)}<Source value={sw.budget} /></dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("poe.demand")}</dt>
                <dd className="font-medium tabular-nums">{demand(sw.knownDemandWatts, sw.unknownLoadCount)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("poe.remaining")}</dt>
                <dd className="font-medium tabular-nums">{remaining(sw.remainingWatts, sw.knownRemainingWatts)}</dd></div>
            </dl>
            {sw.issues.length > 0 && <Issues issues={sw.issues} />}
            {switchEditor && renderEditor()}
          </div>
          {sw.ports.length > 0 && <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm" aria-label={`${t("poe.title")} · ${label}`}>
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>{["network.localPort", "poe.endpoint", "poe.limit", "poe.demand", "poe.remaining", "poe.checks"].map(column =>
                  <th key={column} scope="col" className="whitespace-nowrap px-3 py-2">{t(column)}</th>,
                )}</tr>
              </thead>
              {sw.ports.map(port => {
                const portLabel = port.label || port.portId;
                const anchor = portKey({ deviceId: sw.deviceId, portId: port.portId });
                const portEditor = editor?.anchor === anchor;
                return <tbody key={port.portId}>
                  <tr className="border-t border-border align-top">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {portLabel}
                      <div className="mt-1"><button className={button} type="button" aria-label={`${t("poe.editPort")} · ${portLabel}`}
                        onClick={() => openEditor({ deviceId: sw.deviceId, portId: port.portId, label: portLabel, anchor })}>{t("poe.editPort")}</button></div>
                    </th>
                    <td className="px-3 py-2">
                      {port.connections.length ? port.connections.map(link => {
                        const peer = link.peer;
                        const endpoint = peer ? [peer.deviceLabel, peer.portLabel].filter(Boolean).join(" · ") : t("Unknown");
                        return <div key={link.cableId} className="mb-1 last:mb-0">
                          <div>{endpoint}{link.counted && <> · {watts(link.demand.watts)}</>}</div>
                          {link.counted && <Source value={link.demand} />}
                          {peer?.resolved && <button className={`${button} mt-1`} type="button"
                            aria-label={`${t("poe.editEndpoint")} · ${endpoint}`}
                            onClick={() => openEditor({ deviceId: peer.deviceId, portId: peer.portId, label: endpoint, anchor })}>{t("poe.editEndpoint")}</button>}
                        </div>;
                      }) : "—"}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {watts(port.limit.watts)}
                      {port.role.value && <div className="text-xs text-muted-foreground">{t(`poe.role.${port.role.value}`)}</div>}
                      <Source value={port.limit} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{demand(port.knownDemandWatts, port.unknownLoadCount)}</td>
                    <td className="px-3 py-2 tabular-nums">{remaining(port.remainingWatts, port.knownRemainingWatts)}</td>
                    <td className="px-3 py-2">{port.issues.length ? <Issues issues={port.issues} /> : "—"}</td>
                  </tr>
                  {portEditor && <tr><td className="px-3 pb-3" colSpan={6}>{renderEditor()}</td></tr>}
                </tbody>;
              })}
            </table>
          </div>}
        </article>;
      })}
    </section>
  );
}
