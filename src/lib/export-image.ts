import { frame, pagePoints, paperSize, overflows, type Sheet } from "./sheet";
import { t } from "./i18n";
import { layoutSidebar } from "./sheet-sidebar-layout";
import { getNodesBounds, getViewportForBounds, type Node } from "@xyflow/react";
import { toBlob, toPng, toSvg } from "html-to-image";
import { downloadBlob, stamp } from "./download";
import { createFeatureLoader } from "./feature-loader";

const pdfFeature = createFeatureLoader(() => import("jspdf"));

export type ImageFormat = "png" | "svg" | "pdf";

/** Whitespace left around the drawing, in pixels at export scale. */
const MARGIN = 48;
/** Cap so a huge drawing cannot blow up browser memory. */
const MAX_EDGE = 8000;
const MAX_PIXELS = 24_000_000;
const MAX_PDF_POINTS = 14_400;

export function rasterPixelRatio(width: number, height: number, scale: number) {
  return Math.min(scale, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
}

/** Edge paths and labels can extend outside the boxes occupied by nodes. */
function drawingBounds(element: HTMLElement, nodes: Node[], zoom: number) {
  const bounds = getNodesBounds(nodes.filter(n => !n.parentId));
  // Measured DOM geometry includes nested devices, bends and rotated labels.
  // Use the node estimate only when the viewport has not mounted its nodes.
  const measured = element.querySelector(".react-flow__node");
  const origin = element.getBoundingClientRect();
  let left = measured ? Infinity : bounds.x;
  let top = measured ? Infinity : bounds.y;
  let right = measured ? -Infinity : bounds.x + bounds.width;
  let bottom = measured ? -Infinity : bounds.y + bounds.height;

  for (const part of element.querySelectorAll(
    ".react-flow__node, .react-flow__edge-path, .react-flow__edgelabel-renderer > *",
  )) {
    const rect = part.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    left = Math.min(left, (rect.left - origin.left) / zoom);
    top = Math.min(top, (rect.top - origin.top) / zoom);
    right = Math.max(right, (rect.right - origin.left) / zoom);
    bottom = Math.max(bottom, (rect.bottom - origin.top) / zoom);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Captures the flow viewport only — controls, minimap and panels are siblings
 * of it, so they are naturally excluded from the output.
 */
function viewportElement(): HTMLElement {
  const el = document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!el) throw new Error(t("Nothing to export — the canvas is not ready."));
  return el;
}

/** Page background, so a dark-theme drawing still prints on white. */
function sheetColor(transparent: boolean) {
  if (transparent) return undefined;
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--canvas")
      .trim() || "#ffffff"
  );
}

export function measureDrawing(nodes: Node[], zoom: number) {
  return nodes.length ? drawingBounds(viewportElement(), nodes, zoom) : { x:0, y:0, width:1000, height:700 };
}

type Options = {
  sheet?: Sheet;
  preview?: boolean;
  nodes: Node[];
  format: ImageFormat;
  zoom: number;
  /** Multiplier on the natural size; 2 gives a crisp print. */
  scale?: number;
  transparent?: boolean;
  filename?: string;
  /** A closed project or cancelled export must not trigger a late download. */
  signal?: AbortSignal;
};

export async function exportDrawing({
  nodes,
  format,
  zoom,
  sheet, preview,
  scale = 2,
  transparent = false,
  filename,
  signal,
}: Options) {
  if (signal?.aborted) return;
  if (!nodes.length && !sheet?.sidebarContent) {
    throw new Error(t("Nothing to export — the canvas is empty."));
  }

  const element = viewportElement();
  const bounds = nodes.length ? drawingBounds(element, nodes, zoom) : { x: 0, y: 0, width: 0, height: 0 };
  if (nodes.length && (!bounds.width || !bounds.height)) {
    throw new Error(t("Nothing to export — the canvas is empty."));
  }

  if (sheet && nodes.length && overflows(sheet, bounds)) {
    throw new Error(t("Drawing exceeds the printable area. Fit the drawing before export."));
  }
  const sidebar = sheet && !preview && layoutSidebar(sheet, t);
  if (sidebar && sidebar.overflow.length) {
    throw new Error(`${t("sheetSidebar.overflow")} ${sidebar.overflow.map((group) => t("sheetSidebar." + group)).join(", ")}`);
  }
  const page = sheet && frame(sheet);
  const mm = sheet && paperSize(sheet);
  const width = mm ? mm.width * 96/25.4 : Math.ceil(bounds.width + MARGIN * 2);
  const height = mm ? mm.height * 96/25.4 : Math.ceil(bounds.height + MARGIN * 2);
  const pixelRatio = rasterPixelRatio(width, height, preview ? Math.min(1, 1400/Math.max(width,height)) : scale);
  const factor = page ? width / page.width : 1;
  const viewport = page ? { x:-page.x*factor, y:-page.y*factor, zoom:factor }
    : getViewportForBounds(bounds, width, height, 1, 1, MARGIN);
  const style = {
    width: `${width}px`,
    height: `${height}px`,
    transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
  };
  const backgroundColor = sheetColor(transparent);
  const shared = {
    width,
    height,
    pixelRatio,
    skipAutoScale: true,
    style,
    // The edge-label layer is absolutely positioned and must come along.
    filter: (node: HTMLElement) =>
      !node.classList?.contains("react-flow__minimap") &&
      !node.classList?.contains("react-flow__controls"),
  };

  const name = filename ?? `av-schematic-${stamp()}`;

  if (format === "svg") {
    const dataUrl = await toSvg(element, shared);
    if (signal?.aborted) return;
    const xml = decodeURIComponent(dataUrl.slice(dataUrl.indexOf(",") + 1));
    if (!backgroundColor) {
      downloadBlob(new Blob([xml], { type: "image/svg+xml" }), `${name}.svg`, signal);
      return;
    }
    // Put the background on the sheet rather than on the translated viewport.
    const svg = new DOMParser().parseFromString(xml, "image/svg+xml").documentElement;
    const rect = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("width", "100%");
    rect.setAttribute("height", "100%");
    rect.setAttribute("fill", backgroundColor);
    svg.prepend(rect);
    downloadBlob(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }), `${name}.svg`, signal);
    return;
  }

  const raster = { ...shared, backgroundColor };
  if (preview) return toPng(element, raster);
  if (format === "png") {
    const blob = await toBlob(element, raster);
    if (signal?.aborted) return;
    if (!blob) throw new Error(t("Export failed."));
    downloadBlob(blob, `${name}.png`, signal);
    return;
  }
  // Start capture immediately after measuring the current view. Waiting for the
  // PDF chunk first could mix old nodes/zoom with a newly edited live DOM.
  const [dataUrl, pdfModule] = await Promise.all([
    toPng(element, raster),
    pdfFeature.load(),
  ]);
  if (signal?.aborted) return;

  // Fixed sheets use physical dimensions. Free canvas scales to the PDF page limit.
  const pointsPerUnit = Math.min(0.75, MAX_PDF_POINTS / Math.max(width, height));
  const physical = sheet && pagePoints(sheet);
  const pageWidth = physical?.width ?? width * pointsPerUnit;
  const pageHeight = physical?.height ?? height * pointsPerUnit;
  const orientation = width >= height ? "landscape" : "portrait";
  const pdf = new pdfModule.jsPDF({
    orientation,
    unit: "pt",
    format: [pageWidth, pageHeight],
    compress: true,
  });
  pdf.addImage(dataUrl, "PNG", 0, 0, pageWidth, pageHeight, undefined, "FAST");
  downloadBlob(pdf.output("blob"), `${name}.pdf`, signal);
}
