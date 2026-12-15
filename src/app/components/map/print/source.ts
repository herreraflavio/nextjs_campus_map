import type { PixelBoard } from "@/app/types/pixelGrid";
import { settingsRef } from "../arcgisRefs";
import { artworkBounds, union, WORLD, type Bounds, type Layers, type PrintSource } from "./geometry";

export function toMeters(x: number, y: number, geographic: boolean) {
  if (!geographic) return { x, y };
  const lat = Math.max(-85.051129, Math.min(85.051129, y));
  return { x: x * WORLD / 360, y: Math.asinh(Math.tan(lat * Math.PI / 180)) * WORLD / (2 * Math.PI) };
}

function projectExtent(b: Bounds, geographic: boolean): Bounds {
  const min = toMeters(b.xmin, b.ymin, geographic);
  const max = toMeters(b.xmax, b.ymax, geographic);
  return { xmin: min.x, ymin: min.y, xmax: max.x, ymax: max.y };
}

function graphicBounds(g: __esri.Graphic) {
  const geo = g.geometry;
  if (!geo) return null;
  const geographic = geo.spatialReference?.isGeographic ?? false;
  if (geo.type === "point") {
    const { x, y } = geo as __esri.Point;
    return projectExtent({ xmin: x, xmax: x, ymin: y, ymax: y }, geographic);
  }
  return geo.extent ? projectExtent(geo.extent, geographic) : null;
}

export function snapshot(view: __esri.MapView, board: PixelBoard): PrintSource {
  if (!view.map) throw new Error("Map is unavailable.");
  const settings = settingsRef.current;
  const template = view.map.findLayerById("campus-xyz")?.visible ? settings.mapTile : null;
  const graphics = new Map<string, __esri.Graphic[]>();
  const art = artworkBounds(board);
  let content = art;
  const available: Layers = {
    base: !!view.map.basemap, tiles: !!template || !!view.map.findLayerById("campus-tiles")?.visible,
    drawings: false, pixels: !!art, labels: board.areas.some(a => !!a.label?.text), events: false, features: false,
  };
  // Clone visible map graphics once. This excludes UI, unfinished edits and the
  // location tracker, even if the user has an editor open or is moving.
  for (const layer of view.map.layers.toArray()) {
    if (!layer.visible || layer.id === "editing") continue;
    if (layer.type === "feature") available.features = true;
    if (layer.type !== "graphics") continue;
    const items = (layer as __esri.GraphicsLayer).graphics.toArray()
      .filter(g => g.visible || layer.id === "labels").map(g => g.clone());
    if (!items.length) continue;
    graphics.set(layer.id, items);
    if (layer.id === "labels") available.labels = true;
    else if (layer.id === "events-layer") available.events = true;
    else available.drawings = true;
    if (layer.id === "labels") continue;
    for (const item of items) {
      const bounds = graphicBounds(item);
      if (bounds && Object.values(bounds).every(Number.isFinite)) content = union(content, bounds);
    }
  }
  const viewport = projectExtent(view.extent, false);
  const limit = settings.constraints;
  let whole: Bounds;
  if (limit && limit.xmin < limit.xmax && limit.ymin < limit.ymax) {
    // MapSettingsPanel stores the constraint geometry in view coordinates.
    whole = projectExtent(limit, false);
    if (content) whole = union(whole, content);
  } else if (content && (content.xmax > content.xmin || content.ymax > content.ymin)) {
    whole = content;
  } else {
    const saved = settings.center;
    const p = content ? { x: content.xmin, y: content.ymin } :
      toMeters(saved.x, saved.y, Math.abs(saved.x) <= 180 && Math.abs(saved.y) <= 90);
    const res = view.resolution * 2 ** (view.zoom - settings.zoom);
    whole = { xmin: p.x - res * 600, xmax: p.x + res * 600, ymin: p.y - res * 400, ymax: p.y + res * 400 };
  }
  const basemap = view.map.basemap?.style?.id ?? settings.baseMap ?? "arcgis/nova";
  return { view, graphics, template, board, basemap,
    extents: { whole, art, view: viewport }, available };
}
