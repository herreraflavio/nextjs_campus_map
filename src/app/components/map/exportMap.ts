import { PRINT_PPI, withPrintDensity } from "@/app/helper/printPng";
import { drawAreaLabels, drawPixelLayer } from "./pixels/drawPixelLayer";
import { autoLevel, MAX_EDGE, MAX_PIXELS, MAX_TILES, pageFor, tileLevel, tileRange,
  type PrintSource, type Design, type Layout, type Page } from "./print/geometry";
import { stitchTiles, type Progress } from "./print/tiles";
import { renderSources, renderLabels } from "./print/arcgis";
import { finishSheet } from "./print/sheet";

export function mapFilename(title: string, dpi = PRINT_PPI) {
  const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim()
    .slice(0, 80).replace(/^[. ]+|[. ]+$/g, "");
  return (name || "map") + "-" + dpi + "ppi.png";
}

export function printError(page: Page, level: number | null) {
  if (page.width * page.height > MAX_PIXELS || Math.max(page.width, page.height) > MAX_EDGE) {
    return "Choose a smaller size or lower DPI. This export exceeds 36 megapixels or 8,192 pixels per side.";
  }
  if (level !== null && tileRange(page, level).count > MAX_TILES) {
    return "Choose Auto detail or zoom in to use fewer than 1,024 tiles.";
  }
  return "";
}

export type MapPlate = {
  canvas: HTMLCanvasElement; page: Page; credits: string; missing: number; total: number;
};

export async function renderMap(source: PrintSource, layout: Layout, page: Page, preview: boolean,
  signal: AbortSignal, progress: Progress): Promise<MapPlate> {
  const { mapWidth, mapHeight, bounds, resolution, center, border } = page;
  const canvas = document.createElement("canvas");
  canvas.width = page.width;
  canvas.height = page.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable. Try a smaller print.");
  const withTiles = layout.layers.tiles && source.template;
  const tileWeight = withTiles ? .62 : 0;
  const chosen = tileLevel(page, layout.level);
  const level = preview ? Math.min(chosen, autoLevel(page)) : chosen;
  let missing = 0, total = 0;
  try {
    ctx.save();
    ctx.translate(border, border);
    ctx.beginPath();
    ctx.rect(0, 0, mapWidth, mapHeight);
    ctx.clip();
    if (withTiles) {
      const result = await stitchTiles(ctx, withTiles, page, level, signal, (label, f) => progress(label, f * tileWeight));
      missing = result.missing;
      total = result.count;
    }
    signal.throwIfAborted();
    const attribution = await renderSources(ctx, source, layout, page, signal,
      (label, f) => progress(label, tileWeight + f * (.91 - tileWeight)));
    const credits = [source.board?.event?.credit, attribution].filter(Boolean).join(" · ");
    signal.throwIfAborted();
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, mapWidth, mapHeight);
    ctx.globalCompositeOperation = "source-over";
    progress("Pixel art and labels", .92);
    const frame = { center, resolution, rotation: 0, width: mapWidth, height: mapHeight,
      screen: { x: mapWidth / 2, y: mapHeight / 2 }, extent: bounds };
    const scale = Math.max(page.width, page.height) / (layout.inches * 96);
    if (layout.layers.pixels) drawPixelLayer(ctx, frame, source.board, { print: true, scale });
    if (layout.layers.labels) {
      drawAreaLabels(ctx, frame, source.board, scale);
      renderLabels(ctx, source, layout, page);
    }
    ctx.restore();
    return { canvas, page, credits, missing, total };
  } catch (error) {
    canvas.width = canvas.height = 0;
    throw error;
  }
}

// Reproject the last preview while a drag/zoom is in progress. Print output
// always starts from the sources and never copies this low-resolution preview.
export function drawPreview(canvas: HTMLCanvasElement, page: Page, design: Design, plate?: MapPlate) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  canvas.width = page.width;
  canvas.height = page.height;
  ctx.fillStyle = "#e6e9e7";
  ctx.fillRect(0, 0, page.width, page.height);
  if (plate) {
    const prev = plate.page, scale = prev.resolution / page.resolution;
    ctx.save();
    ctx.beginPath();
    ctx.rect(page.border, page.border, page.mapWidth, page.mapHeight);
    ctx.clip();
    ctx.drawImage(plate.canvas, prev.border, prev.border, prev.mapWidth, prev.mapHeight,
      page.border + (prev.bounds.xmin - page.bounds.xmin) / page.resolution,
      page.border + (page.bounds.ymax - prev.bounds.ymax) / page.resolution,
      prev.mapWidth * scale, prev.mapHeight * scale);
    ctx.restore();
  }
  return finishSheet(ctx, page, design, plate?.credits ?? "");
}

export async function exportMap(source: PrintSource, layout: Layout, design: Design, signal: AbortSignal, progress: Progress) {
  const page = pageFor(source, layout, design.frame);
  const problem = printError(page, source.template && layout.layers.tiles ? tileLevel(page, layout.level) : null);
  if (problem) throw new Error(problem);
  const { canvas, credits, missing, total } = await renderMap(source, layout, page, false, signal, progress);
  try {
    signal.throwIfAborted();
    finishSheet(canvas.getContext("2d")!, page, design, credits);
    progress("Encoding PNG", .97);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Try a smaller print size.")), "image/png");
    });
    signal.throwIfAborted();
    return { blob: await withPrintDensity(png, layout.dpi), missing, total };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
