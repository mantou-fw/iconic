import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { downloadBlob } from "@/lib/download";
import { useT } from "@/lib/i18n";
import type { ProjectFile } from "@/lib/project";
import type { ProjectSession, ProjectVersion } from "@/lib/project-store";
import { compareStored } from "@/lib/version-diff";
import {
  makeSidebarTemplate,
  parseSidebarTemplate,
  sidebarLogoSchema,
  sidebarModes,
  summarizeSidebarChanges,
  type SidebarContent,
  type SidebarRow,
  type SidebarSection,
} from "@/lib/sheet-sidebar";
import { sidebarRowDetail } from "@/lib/sheet-sidebar-layout";

const fieldClass = "min-w-0 w-full rounded border bg-background p-1.5";
const buttonClass = "rounded border px-2 py-1.5 disabled:opacity-40";
const companyFields = ["company", "address", "cityStateZip", "phone", "website"] as const;
const identityFields = [
  "drawingNumber", "title", "project", "projectNumber", "client", "rev",
  "date", "revised", "page", "scale", "drawnBy", "checkedBy", "projectManager",
  "description", "notice",
] as const;

type Props = {
  content: SidebarContent;
  width: number;
  locked: boolean;
  update: (edit: (current: SidebarContent) => SidebarContent) => void;
  applyTemplate: (width: number, content: SidebarContent) => void;
  copyLegacy?: () => void;
  session: ProjectSession;
  capture: () => ProjectFile;
};

export function SheetSidebarEditor({ content, width, locked, update, applyTemplate, copyLegacy, session, capture }: Props) {
  const t = useT();
  const msg = (key: string) => t("sheetSidebar." + key);
  const templateInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [baseVersion, setBaseVersion] = useState("");
  const [comparing, setComparing] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void session.versions().then((items) => {
      if (!cancelled) setVersions(items);
    }).catch(() => {
      if (!cancelled) setError("comparisonError");
    });
    return () => { cancelled = true; };
  }, [session]);

  const applySection = (kind: SidebarSection["kind"], edit: (section: SidebarSection) => SidebarSection) =>
    update((current) => ({ ...current, sections: current.sections.map((section) => section.kind === kind ? edit(section) : section) }));
  const applyRow = (kind: SidebarSection["kind"], id: string, edit: Partial<SidebarRow>) =>
    applySection(kind, (section) => ({ ...section, rows: section.rows.map((row) => row.id === id ? { ...row, ...edit } : row) }));
  const moveSection = (kind: SidebarSection["kind"], delta: number) =>
    update((current) => {
      const sections = [...current.sections];
      const index = sections.findIndex((section) => section.kind === kind);
      const destination = index + delta;
      if (destination < 0 || destination >= sections.length) return current;
      [sections[index], sections[destination]] = [sections[destination]!, sections[index]!];
      return { ...current, sections };
    });

  async function loadFile(file: File, kind: "logo" | "template") {
    setError("");
    setNotice("");
    setLoadingFiles(true);
    try {
      if (kind === "template") {
        if (file.size > 32_000_000) throw new Error();
        const template = parseSidebarTemplate(await file.text());
        applyTemplate(template.width, template.content);
        if (locked && template.width !== width) setNotice("lockedWidth");
      } else {
        if (file.size > 512_000) throw new Error();
        const source = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        sidebarLogoSchema.parse(source);
        const image = new Image();
        image.src = source;
        await image.decode();
        update((current) => ({ ...current, logo: source }));
      }
    } catch {
      setError(kind === "logo" ? "logoError" : "templateError");
    } finally {
      setLoadingFiles(false);
    }
  }

  function saveTemplate() {
    setError("");
    try {
      const template = makeSidebarTemplate(width, content);
      downloadBlob(new Blob([JSON.stringify(template, null, 2)], { type: "application/json" }),
        "iconic-sheet-sidebar.json");
    } catch {
      setError("templateError");
    }
  }

  async function addComparison() {
    setComparing(true);
    setError("");
    try {
      const current = capture();
      const source = versions.find((version) => version.id === baseVersion);
      if (!source) throw new Error();
      const comparison = await compareStored(session, current, source.id);
      if (!comparison.changes) throw new Error();
      const counts = summarizeSidebarChanges(comparison.changes);
      const entry: SidebarRow = {
        id: crypto.randomUUID(),
        label: source.label || `#${source.number}`,
        detail: "",
        counts,
      };
      applySection("revisions", (section) => ({
        ...section, rows: section.rows.length < 100 ? [...section.rows, entry] : section.rows,
      }));
    } catch {
      setError("comparisonError");
    } finally {
      setComparing(false);
    }
  }

  function titleField(key: keyof SidebarContent["title"]) {
    const props = {
      className: fieldClass,
      value: content.title[key],
      maxLength: 8000,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const value = e.currentTarget.value;
        update((current) => ({ ...current, title: { ...current.title, [key]: value } }));
      },
    };
    return <label key={key} className="grid gap-1">
      {msg(key === "title" ? "drawingTitle" : key === "company" ? "companyName" : key)}
      {key === "notice" || key === "description" ? <textarea {...props} rows={2} /> : <input {...props} />}
    </label>;
  }

  return <section aria-label={msg("title")} className="mt-4 space-y-3 rounded-lg border p-3">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto font-semibold">{msg("title")}</h2>
      {copyLegacy && <button className={buttonClass} onClick={copyLegacy}>{msg("copyLegacy")}</button>}
      <button className={buttonClass} disabled={loadingFiles} onClick={() => templateInput.current?.click()}>{msg("loadTemplate")}</button>
      <button className={buttonClass} disabled={width <= 0 || loadingFiles} onClick={saveTemplate}>{msg("saveTemplate")}</button>
      <input hidden ref={templateInput} type="file" accept=".json,application/json" onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file) void loadFile(file, "template");
      }} />
    </div>
    {error && <p role="alert" className="rounded bg-red-500/10 p-2">{msg(error)}</p>}
    {notice && <p role="status" className="rounded bg-muted p-2">{msg(notice)}</p>}
    <details className="rounded border p-2">
      <summary className="cursor-pointer font-medium">{msg("company")}</summary>
      <div className="mt-2 flex items-center gap-2">
        {content.logo && <img className="h-10 max-w-24 object-contain" alt={msg("logo")} src={content.logo} />}
        <button className={buttonClass} disabled={loadingFiles} onClick={() => logoInput.current?.click()}>{msg("loadLogo")}</button>
        {content.logo && <button className={buttonClass} onClick={() =>
          update((current) => ({ ...current, logo: undefined }))}>{msg("removeLogo")}</button>}
        <input hidden ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void loadFile(file, "logo");
        }} />
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{companyFields.map(titleField)}</div>
    </details>
    <details className="rounded border p-2">
      <summary className="cursor-pointer font-medium">{msg("identity")}</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{identityFields.map(titleField)}</div>
    </details>
    <div className="grid gap-2">
      {content.sections.map(({ kind, mode, rows }, index) => <div key={kind} className="rounded border p-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto font-medium">{msg(kind)}</span>
          <select aria-label={`${msg(kind)} · ${msg("visibility")}`} className="rounded border bg-background p-1" value={mode}
            onChange={(e) => {
              const mode = e.currentTarget.value as SidebarSection["mode"];
              applySection(kind, (section) => ({ ...section, mode }));
            }}>
            {sidebarModes.map((state) => <option key={state} value={state}>{msg(state)}</option>)}
          </select>
          <button className={buttonClass} aria-label={`${msg("moveUp")} · ${msg(kind)}`} disabled={index === 0}
            onClick={() => moveSection(kind, -1)}><ArrowUp size={14} /></button>
          <button className={buttonClass} aria-label={`${msg("moveDown")} · ${msg(kind)}`} disabled={index === content.sections.length - 1}
            onClick={() => moveSection(kind, 1)}><ArrowDown size={14} /></button>
        </div>
        <details className="mt-1">
          <summary className="cursor-pointer text-sm">{msg("editRows")} ({rows.length})</summary>
          <div className="mt-2 grid gap-2">
            {rows.map((row) => <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-start gap-2" key={row.id}>
              <input aria-label={msg("rowLabel")} placeholder={msg("rowLabel")} className={fieldClass} value={row.label} maxLength={8000}
                onChange={(e) => applyRow(kind, row.id, { label: e.currentTarget.value })} />
              <div>
                <textarea aria-label={msg("rowDetail")} placeholder={msg("rowDetail")} className={fieldClass} rows={2} value={row.detail} maxLength={8000}
                  onChange={(e) => applyRow(kind, row.id, { detail: e.currentTarget.value })} />
                {row.counts && <p className="break-words text-xs text-muted-foreground">{sidebarRowDetail({ ...row, detail: "" }, t)}</p>}
              </div>
              <button className={buttonClass} aria-label={msg("removeRow")} onClick={() =>
                applySection(kind, (section) => ({ ...section, rows: section.rows.filter((entry) => entry.id !== row.id) }))}><Trash2 size={14} /></button>
            </div>)}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button className={buttonClass} disabled={rows.length >= 100} onClick={() => {
              const entry = { id: crypto.randomUUID(), label: "", detail: "" };
              applySection(kind, (section) => ({ ...section, rows: [...section.rows, entry] }));
            }}>{msg("addRow")}</button>
            {kind === "revisions" && versions.length > 0 && <>
              <select aria-label={msg("compareVersion")} className="min-w-0 max-w-60 rounded border bg-background p-1" value={baseVersion}
                onChange={(e) => setBaseVersion(e.currentTarget.value)}>
                <option value="">{msg("compareVersion")}</option>
                {versions.map((version) => <option key={version.id} value={version.id}>#{version.number} · {version.label}</option>)}
              </select>
              <button className={buttonClass} disabled={!baseVersion || comparing || rows.length >= 100}
                onClick={() => void addComparison()}>{msg("addComparison")}</button>
            </>}
          </div>
        </details>
      </div>)}
    </div>
  </section>;
}
