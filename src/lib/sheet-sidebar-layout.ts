import { sidebarBounds, type Sheet } from "./sheet";
import { sidebarLogoSchema, type SidebarRow, type SidebarSection } from "./sheet-sidebar";

type Translate = (key: string) => string;
type Block = { height: number; svg: string };
type Group = "company" | "identity" | SidebarSection["kind"];
const PX_PER_MM = 96 / 25.4;
const FONT = 10;
const LEADING = 14;
const INSET = 8;
const RULE = "#a8b3c3";
const ink = "#182b44";
const indent = (x: number, y: number, html: string) =>
  `<g transform="translate(${x} ${y})">${html}</g>`;
const escape = (value: string) => value.replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function wrap(value: string, width: number, font: number, maxLines: number) {
  const capacity = Math.max(1, width / font);
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const token of value.trim().split(/([^\S\n]+|\n)/u)) {
    if (!token) continue;
    if (token === "\n") {
      lines.push(line);
      line = "";
      used = 0;
    } else {
      const chars = Array.from(segmenter.segment(token), ({ segment }) =>
        ({ segment, width: /^[\x20-\x7e]$/u.test(segment) ? 0.62 : 1.1 }));
      const tokenWidth = chars.reduce((sum, char) => sum + char.width, 0);
      if (used && used + tokenWidth > capacity && tokenWidth <= capacity) {
        lines.push(line.trimEnd());
        line = "";
        used = 0;
      }
      for (const char of chars) {
        if (!line && !char.segment.trim()) continue;
        if (line && used + char.width > capacity) {
          lines.push(line.trimEnd());
          line = "";
          used = 0;
        }
        if (lines.length >= maxLines) return lines;
        line += char.segment;
        used += char.width;
      }
    }
    if (lines.length >= maxLines) return lines;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

function textBlock(value: string, width: number, maxLines: number, bold = false, font = FONT): Block {
  const lines = wrap(value, width, font, maxLines);
  const leading = font === FONT ? LEADING : font + 4;
  return {
    height: lines.length * leading,
    svg: lines.map((line, i) =>
      `<text y="${i * leading + font}" fill="${ink}" font-family="monospace" font-size="${font}"${bold ? ' font-weight="bold"' : ""}>${escape(line)}</text>`).join(""),
  };
}

export function sidebarRowDetail(row: SidebarRow, t: Translate) {
  if (!row.counts) return row.detail;
  const counts = Object.entries(row.counts).map(([key, count]) => `${t("sheetSidebar." + key)} ${count}`).join(" · ");
  return [row.detail, counts].filter(Boolean).join("\n");
}

export function visibleSidebarSections(sections: SidebarSection[]) {
  return sections.filter(({ mode, rows }) => mode !== "hidden" &&
    (mode !== "auto" || rows.some(({ label, detail, counts }) => label.trim() || detail.trim() || counts)));
}

/** All layout is in physical CSS units. Resizing or fitting the canvas preserves print type sizes. */
export function layoutSidebar(sheet: Sheet, t: Translate) {
  const bounds = sidebarBounds(sheet);
  const content = sheet.sidebarContent;
  if (!bounds || !content) return;
  const width = bounds.width / sheet.units * PX_PER_MM;
  const height = bounds.height / sheet.units * PX_PER_MM;
  const inner = Math.max(1, width - INSET * 2);
  const maxLines = Math.ceil(height / LEADING) + 2;
  const overflow = new Set<Group>();
  const msg = (key: string) => t("sheetSidebar." + key);
  const title = content.title;
  const text = (value: string, w = inner, bold = false, font = FONT) =>
    textBlock(value, w, maxLines, bold, font);
  const heading = (value: string): Block => {
    const block = text(value, inner, true);
    return {
      height: block.height + 9,
      svg: `<rect width="${width}" height="${block.height + 9}" fill="#e9eff7"/>${indent(INSET, 4, block.svg)}`,
    };
  };
  const row = (values: string[], stacked = false): Block => {
    const top = text(values[0] ?? "", stacked ? inner : inner * 0.36, true);
    const bottom = text(values[1] ?? "", stacked ? inner : inner * 0.64 - 6);
    const rowHeight = 5 + (stacked ? top.height + bottom.height : Math.max(top.height, bottom.height));
    return {
      height: rowHeight,
      svg: indent(INSET, 2, top.svg) +
        indent(INSET + (stacked ? 0 : inner * 0.36 + 6), stacked ? top.height + 2 : 2, bottom.svg) +
        `<path d="M${INSET},${rowHeight} H${width - INSET}" stroke="${RULE}" stroke-width=".5"/>`,
    };
  };

  const identity = [heading(msg("identity"))];
  if (title.drawingNumber.trim()) identity.push(row([msg("drawingNumber"), title.drawingNumber]));
  if (title.title.trim()) {
    const name = text(title.title, inner, true, 13);
    identity.push({ height: name.height + 6, svg: indent(INSET, 3, name.svg) });
  }
  const identityFields = [
    "project", "projectNumber", "client", "rev", "date", "revised", "page",
    "scale", "drawnBy", "checkedBy", "projectManager", "description", "notice",
  ] as const;
  for (const field of identityFields) {
    if (title[field].trim()) identity.push(row([msg(field), title[field]], field === "notice"));
  }
  const desired = identity.reduce((total, block) => total + block.height, INSET);
  // Keep the identity attached to the bottom even when earlier sections are empty.
  // On unusually short pages it may use the entire sheet before being flagged.
  const identityY = height - Math.min(desired, Math.max(height * 0.62, Math.min(height, 250)));
  let svg = "";
  function place(block: Block, y: number, limit: number, group: Group) {
    if (y + block.height > limit || width < 66) {
      overflow.add(group);
      return undefined;
    }
    svg += indent(0, y, block.svg);
    return y + block.height;
  }

  let top = INSET;
  const company: Block[] = [];
  if (sidebarLogoSchema.safeParse(content.logo).success) {
    const logoHeight = Math.min(56, inner * 0.45);
    company.push({
      height: logoHeight + 7,
      svg: `<image x="${INSET}" width="${inner}" height="${logoHeight}" href="${content.logo}" preserveAspectRatio="xMinYMid meet"/>`,
    });
  }
  for (const field of ["company", "address", "cityStateZip", "phone", "website"] as const) {
    if (!title[field].trim()) continue;
    const block = text(title[field], inner, field === "company");
    company.push({ ...block, svg: indent(INSET, 0, block.svg) });
  }

  const sections = visibleSidebarSections(content.sections);
  const drawTop = (blocks: Iterable<Block>, group: Group) => {
    for (const block of blocks) {
      const next = place(block, top, identityY - INSET, group);
      if (next === undefined) break;
      top = next;
    }
    top += INSET;
  };

  if (company.length) drawTop(company, "company");
  for (const section of sections) {
    const label = msg(section.kind);
    const rows = function* () {
      yield heading(section.mode === "collapsed" ? `▸ ${label}` : label);
      if (section.mode === "collapsed") return;
      for (const item of section.rows) {
        if (!item.label.trim() && !item.detail.trim() && !item.counts) continue;
        yield row([item.label, sidebarRowDetail(item, t)], section.kind === "notes" || section.kind === "revisions");
      }
    };
    drawTop(rows(), section.kind);
  }

  let bottom = identityY;
  for (const block of identity) {
    const next = place(block, bottom, height - INSET + 0.01, "identity");
    if (next === undefined) break;
    bottom = next;
  }

  const warning = overflow.size ? `<rect x="1" y="1" width="${Math.max(0, width - 2)}" height="${Math.max(0, height - 2)}" fill="none" stroke="#be2920" stroke-width="2"/>
    <rect x="${Math.max(0, width - 22)}" width="${Math.min(22, width)}" height="${Math.min(height, 18)}" fill="#be2920"/>
    <text x="${Math.max(0, width - 14)}" y="13" font-family="sans-serif" font-size="12" font-weight="bold" fill="white">!</text>
    <desc>${escape(msg("overflow"))} ${escape([...overflow].map(msg).join(", "))}</desc>` : "";
  return {
    overflow: [...overflow],
    svg: `<svg xmlns="http://www.w3.org/2000/svg" data-sheet-sidebar="" role="img" aria-label="${escape(msg("title"))}" x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" viewBox="0 0 ${width} ${height}" style="display:block;overflow:hidden">
    <title>${escape(msg("title"))}</title>
    <rect width="${width}" height="${height}" fill="#fff"/>
    ${sheet.border
      ? `<rect x=".5" y=".5" width="${Math.max(0, width - 1)}" height="${Math.max(0, height - 1)}" fill="none" stroke="${ink}"/>`
      : `<path d="M.5,0 V${height}" stroke="${ink}"/>`}
    ${svg}${warning}</svg>`,
  };
}
