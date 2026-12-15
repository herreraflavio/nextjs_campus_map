import { MAX_TILES, tileRange, WORLD, type Page } from "./geometry";

export function tileUrl(template: string, z: number, x: number, y: number) {
  return template.replace(/\{(?:level|z)\}/gi, String(z))
    .replace(/\{(?:col|x)\}/gi, String(x)).replace(/\{(?:row|y)\}/gi, String(y))
    .replace(/\{subDomain\}/gi, ["a", "b", "c"][(x + y) % 3]);
}

export type Progress = (label: string, fraction: number) => void;

async function loadTile(url: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const request = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        credentials: "omit", mode: "cors", cache: "force-cache" });
      // Sparse campus tiles have no file outside their footprint. Object
      // storage can report those holes as either 403 or 404.
      if ([204, 403, 404, 410].includes(request.status)) return null;
      if (!request.ok) throw new Error("Tile request failed (" + request.status + ")");
      return await createImageBitmap(await request.blob());
    } catch (error) {
      signal.throwIfAborted();
      if (attempt) throw error;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
}

// Stream only intersecting tiles into the destination. Adjacent tiles share
// rounded edges, so there is no antialiased line between them.
export async function stitchTiles(ctx: CanvasRenderingContext2D, template: string, page: Page, level: number,
  signal: AbortSignal, progress: Progress) {
  const { left, right, top, count, span } = tileRange(page, level);
  if (count > MAX_TILES) throw new Error("Choose Auto detail or zoom in to request fewer tiles.");
  const { bounds, resolution } = page;
  const px = (i: number) => Math.round((i * span - WORLD / 2 - bounds.xmin) / resolution);
  const py = (j: number) => Math.round((bounds.ymax - WORLD / 2 + j * span) / resolution);
  let index = 0, done = 0, missing = 0;
  let failed = false;
  async function worker() {
    while (!failed && index < count) {
      const i = index++, col = left + i % (right - left + 1), row = top + Math.floor(i / (right - left + 1));
      const image = await loadTile(tileUrl(template, level, col, row), signal);
      try {
        signal.throwIfAborted();
        if (image) ctx.drawImage(image, px(col), py(row), px(col + 1) - px(col), py(row + 1) - py(row));
        else missing++;
      } finally {
        image?.close();
      }
      done++;
      progress("Map tiles · " + done + " / " + count, done / count);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(count, 8) }, worker));
  } catch {
    failed = true;
    signal.throwIfAborted();
    throw new Error("Some tiles could not be read. Retry or switch off Map tiles. The server must allow cross-origin images.");
  }
  return { missing, count };
}
