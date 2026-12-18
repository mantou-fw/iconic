import { compareVersions } from "@/lib/version-diff";
import { useT } from "@/lib/i18n";
import type { ProjectFile } from "@/lib/project";

export function ProjectVersionPreview({ project, current }: { project: ProjectFile; current: ProjectFile }) {
  const t = useT();
  const changes = compareVersions(project, current);
  const highlights = new Map<string,string>();
  for (const change of changes) {
    const key = change.owner || change.id;
    if (change.owner && highlights.has(key)) continue;
    highlights.set(key, { Added: "#16a34a", Removed: "#dc2626", Changed: "#d97706", "Layout only": "#2563eb" }[change.action]);
  }
  const drawing = { ...current,
    nodes: current.nodes.concat(project.nodes.filter(n => !current.nodes.some(other => n.id === other.id))),
    edges: current.edges.concat(project.edges.filter(e => !current.edges.some(other => e.id === other.id))),
  };
  const byId = new Map(drawing.nodes.map(node => [node.id, node]));
  const placed = drawing.nodes.map(node => {
    let { x, y } = node.position;
    let parent = node.parentId;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const owner = byId.get(parent);
      if (!owner) break;
      x += owner.position.x;
      y += owner.position.y;
      parent = owner.parentId;
    }
    return { id: node.id, type: node.type, x, y, w: node.width ?? 100, h: node.height ?? 60 };
  });
  const positions = new Map(placed.map(node => [node.id, node]));
  const left = placed.reduce((bound, node) => Math.min(bound, node.x), Infinity);
  const top = placed.reduce((bound, node) => Math.min(bound, node.y), Infinity);
  const right = placed.reduce((bound, node) => Math.max(bound, node.x + node.w), -Infinity);
  const bottom = placed.reduce((bound, node) => Math.max(bound, node.y + node.h), -Infinity);
  const metrics = [
    ["Devices", project.nodes.filter(node => node.type === "database").length, current.nodes.filter(node => node.type === "database").length],
    ["Cables", project.edges.length, current.edges.length],
    ["Room objects", project.roomItems?.length ?? 0, current.roomItems?.length ?? 0],
  ] as const;
  return <div className="mt-2 space-y-2 border-t border-[var(--hairline)] pt-2">
    {!!placed.length && <svg aria-label={t("Version thumbnail")} role="img" className="h-28 w-full rounded bg-[var(--canvas)]"
      viewBox={`${left - 20} ${top - 20} ${right - left + 40} ${bottom - top + 40}`}>
      {placed.filter(node => node.type === "zone").map(node => <rect key={node.id} x={node.x} y={node.y} width={node.w} height={node.h} fill="var(--muted)" stroke={highlights.get(node.id) ?? "currentColor"} opacity={0.65} />)}
      {drawing.edges.map(edge => {
        const from = positions.get(edge.source), to = positions.get(edge.target);
        return from && to && <line key={edge.id} x1={from.x + from.w / 2} y1={from.y + from.h / 2} x2={to.x + to.w / 2} y2={to.y + to.h / 2} stroke={highlights.get(edge.id) ?? "currentColor"} strokeWidth={highlights.has(edge.id) ? 3 : 1} vectorEffect="non-scaling-stroke" />;
      })}
      {placed.filter(node => node.type !== "zone").map(node => <rect key={node.id} x={node.x} y={node.y} width={node.w} height={node.h}
        rx={6} fill="var(--background)" stroke={highlights.get(node.id) ?? "currentColor"} strokeWidth={highlights.has(node.id) ? 3 : 1} vectorEffect="non-scaling-stroke" />)}
    </svg>}
    <table className="w-full text-left text-xs">
      <thead><tr><th scope="col">{t("Drawing contents")}</th><th scope="col">{t("Compare with")}</th><th scope="col">{t("Selected version")}</th></tr></thead>
      <tbody>{metrics.map(([label, before, after]) => <tr key={label}><th className="font-normal" scope="row">{t(label)}</th><td>{after}</td><td>{before}</td></tr>)}</tbody>
    </table>
    {changes.length === 0 && <p className="text-xs">{t("No changes")}</p>}
    {(["Added", "Removed", "Changed", "Layout only"] as const).map(action => {
      const group = changes.filter(change => change.action === action);
      if (!group.length) return null;
      return <section key={action} className="my-2 text-xs">
        <h4 className="font-semibold">{t(action)} ({group.length})</h4>
        {group.map(change => <details key={JSON.stringify([change.kind, change.owner, change.id])} className="mt-1 break-all">
          <summary className="cursor-pointer">{change.name} · {change.id}</summary>
          {change.fields.map(field => <p className="ml-2 font-mono" key={field.key}>
            {field.key} · {JSON.stringify(field.before) ?? "—"} → {JSON.stringify(field.after) ?? "—"}
          </p>)}
        </details>)}
      </section>;
    })}
  </div>;
}
