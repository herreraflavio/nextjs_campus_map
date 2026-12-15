import { paintLabel } from "@/app/types/mapLabel";
import { WORLD, type Layout, type Page, type PrintSource } from "./geometry";
import type { Progress } from "./tiles";
import { toMeters } from "./source";

type SDK = {
  Map: typeof __esri.Map; MapView: typeof __esri.MapView;
  GraphicsLayer: typeof __esri.GraphicsLayer; TileLayer: typeof __esri.TileLayer;
};
// Keep the print camera at the requested scale, including when the page
// zooms beyond the last native raster level. Vector and pixel geometry can
// still be drawn at the exact output scale.
const lods = Array.from({ length: 33 }, (_, level) => {
  const resolution = WORLD / (256 * 2 ** level);
  return { level, resolution, scale: resolution * 96 / .0254 };
});
function loadSDK() {
  return new Promise<SDK>((resolve, reject) => {
    (window as any).require(["esri/Map", "esri/views/MapView", "esri/layers/GraphicsLayer", "esri/layers/TileLayer"],
      (Map: SDK["Map"], MapView: SDK["MapView"], GraphicsLayer: SDK["GraphicsLayer"], TileLayer: SDK["TileLayer"]) =>
        resolve({ Map, MapView, GraphicsLayer, TileLayer }), reject);
  });
}

function scaledGraphic(original: __esri.Graphic, factor: number) {
  const graphic = original.clone();
  const symbol = graphic.symbol as __esri.SimpleMarkerSymbol | __esri.SimpleLineSymbol |
    __esri.SimpleFillSymbol | __esri.PictureMarkerSymbol | null;
  if (!symbol) return graphic;
  if (symbol.type === "simple-marker") symbol.size *= factor;
  if (symbol.type === "simple-line") symbol.width *= factor;
  if ("outline" in symbol && symbol.outline) symbol.outline.width *= factor;
  if (symbol.type === "picture-marker") {
    symbol.width *= factor;
    symbol.height *= factor;
    symbol.xoffset *= factor;
    symbol.yoffset *= factor;
  }
  return graphic;
}

async function settle(view: __esri.MapView, signal: AbortSignal) {
  const deadline = performance.now() + 20000;
  let stable = 0;
  while (stable < 3) {
    signal.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, 45));
    if (performance.now() > deadline) throw new Error("Map layers are taking too long. Retry or disable a layer.");
    stable = view.ready && view.stationary && !view.updating && !view.suspended ? stable + 1 : 0;
  }
}

// Render the ArcGIS sources into their own north-up Web Mercator print view.
// Each section is rendered at 1:1 output resolution with an overlap for line
// joins and symbols. Nothing is sampled from the interactive map's framebuffer.
export async function renderSources(ctx: CanvasRenderingContext2D, source: PrintSource, layout: Layout,
  page: Page, signal: AbortSignal, progress: Progress) {
  const { layers } = layout;
  const { mapWidth, mapHeight, resolution, bounds } = page;
  const sdk = await loadSDK();
  signal.throwIfAborted();
  if (!source.view.map) throw new Error("The map has closed.");
  const lower: __esri.Layer[] = [], upper: __esri.Layer[] = [];
  let aboveTiles = !source.template;
  const factor = Math.max(page.width, page.height) / (96 * layout.inches);
  for (const layer of source.view.map.layers.toArray()) {
    if (!layer.visible || layer.id === "editing" || layer.id === "labels") continue;
    if (layer.id === "campus-xyz") { aboveTiles = true; continue; }
    if (layer.id === "campus-tiles" && layers.tiles) {
      lower.push(new sdk.TileLayer({ url: (layer as __esri.TileLayer).url, opacity: layer.opacity }));
    } else if (layer.type === "feature" && layers.features) {
      (aboveTiles ? upper : lower).push((layer as __esri.FeatureLayer).clone());
    } else if (layer.type === "graphics" && (layer.id === "events-layer" ? layers.events : layers.drawings)) {
      const graphics = source.graphics.get(layer.id);
      if (graphics?.length) upper.push(new sdk.GraphicsLayer({
        graphics: graphics.map(g => scaledGraphic(g, factor)), opacity: layer.opacity,
      }));
    }
  }
  if (!layers.base && !lower.length && !upper.length) return "";
  // Construct independent vector tile sources. Cloned basemaps can share
  // resources that ArcGIS releases when a previous preview is destroyed.
  const map = new sdk.Map({ ...(layers.base ? { basemap: source.basemap } : {}), layers: [...lower, ...upper] });
  const basemap = map.basemap;
  const gutter = 48;
  const edge = Math.floor(3200 / Math.min(2, window.devicePixelRatio || 1)) - gutter * 2;
  const nx = Math.ceil(mapWidth / edge), ny = Math.ceil(mapHeight / edge);
  const w = Math.ceil(mapWidth / nx), h = Math.ceil(mapHeight / ny);
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  Object.assign(host.style, { position: "fixed", top: "0", left: "0", zIndex: "-1", opacity: "0",
    pointerEvents: "none", width: (w + 2 * gutter) + "px", height: (h + 2 * gutter) + "px" });
  document.body.appendChild(host);
  const center = (i: number, j: number) => {
    const p = source.view.center.clone();
    p.x = bounds.xmin + (i + .5) * w * resolution;
    p.y = bounds.ymax - (j + .5) * h * resolution;
    return p;
  };
  let view: __esri.MapView | undefined;
  const part = document.createElement("canvas");
  try {
    view = new sdk.MapView({ map, container: host, spatialReference: { wkid: 3857 },
      center: center(0, 0), scale: resolution * 96 / .0254,
      constraints: { lods, snapToZoom: false, minScale: 0, maxScale: 0, rotationEnabled: false },
      popupEnabled: false, ui: { components: ["attribution"] } });
    const printView = view;
    let failedLayer = "";
    printView.on("layerview-create-error", ({ layer }) => {
      failedLayer = layer.title || "Map layer";
    });
    const credits = new Set<string>();
    const buffers = part.getContext("2d");
    if (!buffers) throw new Error("Print surface unavailable.");
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      signal.throwIfAborted();
      const n = j * nx + i + 1;
      progress("Map layers · " + n + " / " + nx * ny, (n - 1) / (nx * ny));
      if (i || j) printView.center = center(i, j);
      await settle(printView, signal);
      signal.throwIfAborted();
      if (failedLayer || (layers.base && (!basemap?.baseLayers.length || basemap.loadStatus === "failed"))) {
        throw new Error((failedLayer || "Basemap") + " failed to load. Retry or disable the layer.");
      }
      if (Math.abs(printView.resolution / resolution - 1) > .001) {
        throw new Error("This scale is outside the basemap’s range. Adjust the zoom or disable Basemap.");
      }
      const credit = (printView.ui.find("attribution") as __esri.Attribution | null)?.attributionText ||
        host.querySelector(".esri-attribution__sources")?.textContent;
      if (credit) credits.add(credit.trim());
      const x = i * w, y = j * h;
      const sw = Math.min(w, mapWidth - x), sh = Math.min(h, mapHeight - y);
      const renderPass = async (pass: __esri.Layer[], behind: boolean) => {
        if (!pass.length) return;
        const { data } = await printView.takeScreenshot({
          layers: pass, format: "png", ignoreBackground: true, ignorePadding: true,
          area: { x: gutter, y: gutter, width: sw, height: sh },
        });
        signal.throwIfAborted();
        if (data.width !== sw || data.height !== sh) throw new Error("Unexpected print section size.");
        part.width = sw;
        part.height = sh;
        buffers.putImageData(data, 0, 0);
        ctx.save();
        ctx.globalCompositeOperation = behind ? "destination-over" : "source-over";
        ctx.drawImage(part, x, y);
        ctx.restore();
      };
      await renderPass([...(basemap?.baseLayers.toArray() ?? []), ...lower], true);
      await renderPass([...upper, ...(basemap?.referenceLayers.toArray() ?? [])], false);
    }
    return [...credits, "Powered by Esri"].join(" · ");
  } finally {
    part.width = part.height = 0;
    view?.destroy();
    if (!view) map.destroy();
    host.remove();
  }
}

export function renderLabels(ctx: CanvasRenderingContext2D, source: PrintSource, layout: Layout, page: Page) {
  const parents = new Set(source.graphics.get("finalized")?.map(g => g.attributes?.id));
  const scale = Math.max(page.width, page.height) / (layout.inches * 72);
  const zoom = source.view.zoom + Math.log2(source.view.resolution / (page.resolution * scale * .75));
  for (const g of source.graphics.get("labels") ?? []) {
    const attr = g.attributes;
    if ((attr.parentId && !parents.has(attr.parentId)) ||
        zoom < (attr.showAtZoom ?? -Infinity) || zoom > (attr.hideAtZoom ?? Infinity)) continue;
    const p = g.geometry as __esri.Point;
    const pt = toMeters(p.x, p.y, p.spatialReference.isGeographic);
    const x = (pt.x - page.bounds.xmin) / page.resolution, y = (page.bounds.ymax - pt.y) / page.resolution;
    paintLabel(ctx, attr as import("@/app/types/mapLabel").MapLabel, x, y, scale * .75, page.resolution);
  }
}
