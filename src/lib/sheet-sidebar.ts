import { z } from "zod";
import { makeTitleBlockData, titleBlockSchema } from "./title-block-data";
import type { Change } from "./version-diff";

export const sidebarSections = ["legend", "schedules", "notes", "revisions"] as const;
export const sidebarModes = ["auto", "expanded", "collapsed", "hidden"] as const;

const text = z.string().max(8000);
const counts = z.object({
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  changed: z.number().int().nonnegative(),
  layout: z.number().int().nonnegative(),
});

export const sidebarLogoSchema = z.string().max(700_000).regex(
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/,
);

const row = z.object({
  id: z.string().min(1).max(128),
  label: text,
  detail: text,
  counts: counts.optional(),
});

const section = z.object({
  kind: z.enum(sidebarSections),
  mode: z.enum(sidebarModes),
  rows: z.array(row).max(100),
}).refine((value) => new Set(value.rows.map((row) => row.id)).size === value.rows.length,
  { message: "Duplicate sidebar row IDs.", path: ["rows"] });

export const sidebarContentSchema = z.object({
  title: titleBlockSchema.extend({ drawingNumber: text }),
  logo: sidebarLogoSchema.optional(),
  sections: z.array(section).length(sidebarSections.length).refine(
    (entries) => new Set(entries.map(({ kind }) => kind)).size === sidebarSections.length,
    { message: "Each sidebar section must appear once." },
  ),
});
export type SidebarContent = z.infer<typeof sidebarContentSchema>;
export type SidebarSection = SidebarContent["sections"][number];
export type SidebarRow = SidebarSection["rows"][number];

export function newSidebar(title?: Partial<SidebarContent["title"]>): SidebarContent {
  return {
    title: { ...makeTitleBlockData(), drawingNumber: "", ...title },
    sections: sidebarSections.map((kind) => ({ kind, mode: "auto", rows: [] })),
  };
}

const templateSchema = z.object({
  kind: z.literal("iconic-sheet-sidebar"),
  version: z.literal(1),
  width: z.number().positive().max(5000),
  content: sidebarContentSchema,
});

export function makeSidebarTemplate(width: number, content: SidebarContent) {
  return templateSchema.parse({
    kind: "iconic-sheet-sidebar",
    version: 1,
    width,
    content: {
      ...content,
      sections: content.sections.map((section) =>
        section.kind === "revisions" ? { ...section, rows: [] } : section),
    },
  });
}

export function parseSidebarTemplate(raw: string) {
  const { width, content } = templateSchema.parse(JSON.parse(raw));
  return makeSidebarTemplate(width, content);
}

export function summarizeSidebarChanges(changes: Change[]): NonNullable<SidebarRow["counts"]> {
  const summary = { added: 0, removed: 0, changed: 0, layout: 0 };
  const action = { Added: "added", Removed: "removed", Changed: "changed", "Layout only": "layout" } as const;
  for (const change of changes) {
    // Adding the summary is itself a sheet edit. Exclude sidebar-only changes.
    if (change.kind === "settings" && change.fields.every(({ key, before, after }) => {
      if (key !== "sheet") return false;
      function geometry(value: unknown) {
        if (!value || typeof value !== "object") return value;
        const { sidebarContent: _content, ...rest } = value as Record<string, unknown>;
        return rest;
      }
      return JSON.stringify(geometry(before)) === JSON.stringify(geometry(after));
    })) continue;
    summary[action[change.action]]++;
  }
  return summary;
}
