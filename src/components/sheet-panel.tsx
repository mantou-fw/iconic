import { useEffect, useMemo, useRef, useState } from "react";
import { useReactFlow, ViewportPortal } from "@xyflow/react";
import {
  defaultSheet,
  fitSheet,
  frame,
  overflows,
  paperSize,
  sheetSchema,
  sidebarBounds,
  sizes,
  type Bounds,
  type Sheet,
} from "@/lib/sheet";
import { imageExportFeature } from "@/lib/feature-imports";
import { useT } from "@/lib/i18n";
import { SheetSidebarEditor } from "./sheet-sidebar-editor";
import { newSidebar, type SidebarContent } from "@/lib/sheet-sidebar";
import { layoutSidebar } from "@/lib/sheet-sidebar-layout";
import { titleBlockSchema } from "@/lib/title-block-data";
import type { ProjectSession } from "@/lib/project-store";
import type { ProjectFile } from "@/lib/project";

export function SheetFrame({ sheet }: { sheet: Sheet }) {
  const t = useT();
  const f = frame(sheet);
  const bounds = sidebarBounds(sheet);
  const sidebar = useMemo(() => layoutSidebar(sheet, t), [sheet, t]);
  const stroke = Math.max(0.5, sheet.units * 0.3);
  return (
    <ViewportPortal>
      <div
        className="pointer-events-none absolute"
        style={{
          left: f.x,
          top: f.y,
          width: f.width,
          height: f.height,
          outline: "1px dashed var(--muted-foreground)",
        }}
        data-sheet-frame=""
      >
        <div
          className="absolute"
          style={{
            inset: f.margin,
            border: sheet.border ? stroke + "px solid currentColor" : undefined,
          }}
          aria-hidden
        />
        {bounds && <div
          className="absolute"
          style={{
            left: bounds.x - f.x,
            top: bounds.y - f.y,
            width: bounds.width,
            height: bounds.height,
            borderLeft: sidebar ? undefined : stroke + "px solid currentColor",
          }}
          dangerouslySetInnerHTML={sidebar ? { __html: sidebar.svg } : undefined}
        />}
      </div>
    </ViewportPortal>
  );
}

export function SheetPanel({
  initial,
  bounds,
  apply,
  close,
  preview,
  session,
  capture,
}: {
  initial?: Sheet;
  bounds: Bounds;
  apply: (s?: Sheet) => void;
  close: () => void;
  preview: (s?: Sheet) => void;
  session: ProjectSession;
  capture: () => ProjectFile;
}) {
  const t = useT();
  const flow = useReactFlow();
  const dialog = useRef<HTMLDialogElement>(null);
  const empty = !flow.getNodes().length;
  const [draft, set] = useState(
    () => initial ?? (empty ? defaultSheet : fitSheet(defaultSheet, bounds)),
  );
  const [sidebarEnabled, setSidebarEnabled] = useState(!!initial?.sidebarContent);
  const sheet = useMemo(() => sidebarEnabled ? draft : { ...draft, sidebarContent: undefined }, [draft, sidebarEnabled]);
  const [free, setFree] = useState(false);
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const valid = sheetSchema.safeParse(sheet).success;
  const overflow = !empty && valid && overflows(draft, bounds);
  const size = paperSize(draft);
  const sidebar = useMemo(() => valid ? layoutSidebar(sheet, t) : undefined, [sheet, t, valid]);
  const legacy = flow.getNodes().find((node) => node.type === "titleblock");
  const legacyTitle = titleBlockSchema.partial().safeParse(legacy?.data);
  const updateContent = (edit: (content: SidebarContent) => SidebarContent) =>
    set((current) => current.sidebarContent ? { ...current, sidebarContent: edit(current.sidebarContent) } : current);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    preview(valid && !free ? sheet : undefined);
    setImage("");
    setError("");
    if (!valid || free || overflow || (empty && !sheet.sidebarContent)) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const timer = setTimeout(async () => {
      try {
        const { exportDrawing } = await imageExportFeature.load();
        const data = await exportDrawing({
          nodes: flow.getNodes(),
          format: "png",
          zoom: flow.getZoom(),
          sheet,
          preview: true,
          signal,
        });
        if (!signal.aborted && data) setImage(data);
      } catch (e) {
        if (!signal.aborted)
          setError(e instanceof Error ? e.message : String(e));
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [sheet, valid, free, overflow, preview, flow, empty]);
  const number = (
    key: "width" | "height" | "margin" | "sidebar",
    label: string,
  ) => (
    <label className="grid gap-1">
      {t(label)}
      <input
        className="w-full rounded border p-1"
        type="number"
        min={key === "width" || key === "height" ? 10 : 0}
        step="any"
        value={draft[key] || ""}
        placeholder="0"
        onChange={(e) => set({ ...draft, [key]: Number(e.target.value) })}
      />
    </label>
  );
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
      aria-label={t("Drawing sheet")}
      className="m-auto max-h-[90vh] w-[min(94vw,960px)] overflow-auto rounded-xl border bg-background p-5 text-sm text-foreground shadow-xl backdrop:bg-black/40"
    >
      <header className="mb-4 flex justify-between">
        <strong>{t("Drawing sheet")}</strong>
        <button onClick={close}>{t("Cancel")}</button>
      </header>
      <div className="grid gap-5 md:grid-cols-[16rem_1fr]">
        <div className="space-y-3">
          <select
            aria-label={t("Drawing sheet")}
            className="w-full rounded border bg-background p-2"
            disabled={draft.locked}
            value={free ? "free" : draft.paper}
            onChange={(e) => {
              setFree(e.target.value === "free");
              if (e.target.value !== "free")
                set({ ...draft, paper: e.target.value as Sheet["paper"] });
            }}
          >
            <option value="free">{t("Free canvas")}</option>
            {Object.keys(sizes).map((p) => (
              <option key={p}>{p}</option>
            ))}
            <option value="custom">{t("Custom paper")}</option>
          </select>
          {!free && (
            <>
              <fieldset
                className="grid gap-3 disabled:opacity-60"
                disabled={draft.locked}
              >
                <select
                  className="rounded border bg-background p-2"
                  aria-label={t("Orientation")}
                  value={draft.landscape ? "landscape" : "portrait"}
                  onChange={(e) =>
                    set({ ...draft, landscape: e.target.value === "landscape" })
                  }
                >
                  <option value="landscape">{t("Landscape")}</option>
                  <option value="portrait">{t("Portrait")}</option>
                </select>
                {draft.paper === "custom" && (
                  <div className="grid grid-cols-2 gap-2">
                    {number("width", "Side A (mm)")}
                    {number("height", "Side B (mm)")}
                  </div>
                )}
                {number("margin", "Margins (mm)")}
                {number("sidebar", "Reserved sidebar (mm)")}
                <label>
                  <input
                    type="checkbox"
                    checked={draft.border}
                    onChange={(e) =>
                      set({ ...draft, border: e.target.checked })
                    }
                  />{" "}
                  {t("Drawing border")}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={sidebarEnabled}
                    onChange={(e) => {
                      const enabled = e.currentTarget.checked;
                      setSidebarEnabled(enabled);
                      if (enabled) set((current) => ({
                        ...current,
                        sidebar: current.sidebar || Math.min(65, Math.max(1, (size.width - current.margin * 2) * 0.35)),
                        sidebarContent: current.sidebarContent ?? newSidebar(),
                      }));
                    }}
                  />{" "}
                  {t("sheetSidebar.enable")}
                </label>
                <button
                  className="rounded border p-2"
                  disabled={!valid || empty}
                  onClick={() => set(fitSheet(draft, bounds))}
                >
                  {t("Fit drawing to sheet")}
                </button>
              </fieldset>
              <label className="block">
                <input
                  type="checkbox"
                  checked={draft.locked}
                  onChange={(e) => set({ ...draft, locked: e.target.checked })}
                />{" "}
                {t("Lock sheet layout")}
              </label>
            </>
          )}
        </div>
        <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg bg-muted p-4">
          {free ? (
            t("Free canvas")
          ) : (
            <>
              <strong>
                {t("Print preview")} · {size.width} × {size.height} mm
              </strong>
              {!valid ? (
                <p role="alert">{t("Check paper dimensions and margins.")}</p>
              ) : overflow ? (
                <p role="alert">
                  {t(
                    "Drawing exceeds the printable area. Fit the drawing before export.",
                  )}
                </p>
              ) : empty && !sheet.sidebarContent ? (
                <div
                  className="w-3/4 max-h-72 border bg-background"
                  style={{ aspectRatio: size.width / size.height }}
                />
              ) : image ? (
                <img
                  alt={t("Print preview")}
                  className="max-h-[55vh] max-w-full shadow"
                  src={image}
                />
              ) : (
                <p>{error || t("Print preview")}</p>
              )}
            </>
          )}
          {!free && !!sidebar?.overflow.length && <p role="alert" className="rounded bg-red-500/10 p-2">
            {t("sheetSidebar.overflow")} {sidebar.overflow.map((group) => t("sheetSidebar." + group)).join(", ")}
          </p>}
        </div>
      </div>
      {!free && sidebarEnabled && draft.sidebarContent && <SheetSidebarEditor
        content={draft.sidebarContent} width={draft.sidebar} locked={draft.locked} update={updateContent}
        applyTemplate={(sidebar, imported) => set((current) => {
          const revisions = current.sidebarContent?.sections.find((section) => section.kind === "revisions");
          return {
            ...current,
            sidebar: current.locked ? current.sidebar : sidebar,
            sidebarContent: {
              ...imported,
              sections: imported.sections.map((section) =>
                section.kind === "revisions" && revisions ? { ...section, rows: revisions.rows } : section),
            },
          };
        })}
        copyLegacy={legacyTitle.success ? () => updateContent((current) => ({
          ...current, title: { ...current.title, ...legacyTitle.data },
        })) : undefined}
        session={session} capture={capture}
      />}
      <footer className="mt-4 flex justify-end">
        <button
          className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-40"
          disabled={!free && !valid}
          onClick={() => apply(free ? undefined : sheet)}
        >
          {t("Apply")}
        </button>
      </footer>
    </dialog>
  );
}
