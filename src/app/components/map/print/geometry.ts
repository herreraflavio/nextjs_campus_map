import type { PixelBoard, XY } from "@/app/types/pixelGrid";
import { gridFor } from "@/app/types/pixelGrid";

export type Bounds = { xmin: number; ymin: number; xmax: number; ymax: number };
export type Point = { x: number; y: number };
export type Coverage = "whole" | "art" | "view";
export type LayerName = "base" | "tiles" | "features" | "drawings" | "labels" | "pixels" | "events";
export type Layers = Record<LayerName, boolean>;
export const layerNames: Record<LayerName, string> = {
  base: "Basemap", tiles: "Map tiles", pixels: "Pixel art", labels: "Labels",
  drawings: "Drawings", events: "Events", features: "Feature layers",
};

export const aspects = {
  panorama: ["Panorama · 2:1", 2], wide: ["Widescreen · 16:9", 16 / 9],
  photo: ["Photo · 3:2", 1.5], classic: ["Classic · 4:3", 4 / 3],
  letter: ["US Letter · 11:8.5", 11 / 8.5], a4: ["A series · √2:1", Math.SQRT2],
  square: ["Square · 1:1", 1],
} as const;
export type Aspect = keyof typeof aspects;
export type Layout = {
  aspect: Aspect; portrait: boolean; inches: number; dpi: number;
  coverage: Coverage; zoom: number; center: Point;
  layers: Layers; level: number | "finest" | null;
};
export type Frame = "none" | "gallery" | "pine" | "candy" | "snow" | "lights";
export type Design = {
  frame: Frame; caption: string; signature: string; color: string;
  ink: Point[][];
  captionAt: Point; signatureAt: Point; size: number;
};
export type PrintSource = {
  view: __esri.MapView;
  board: PixelBoard;
  basemap: string;
  template: string | null;
  extents: { whole: Bounds; art: Bounds | null; view: Bounds };
  available: Layers;
  graphics: Map<string, __esri.Graphic[]>;
};
export type Page = {
  width: number; height: number; border: number; credits: number;
  mapWidth: number; mapHeight: number; resolution: number; center: Point; bounds: Bounds;
};
export const WORLD = 2 * Math.PI * 6378137;
export const MAX_PIXELS = 36_000_000;
export const MAX_EDGE = 8192;
export const MAX_TILES = 1024;
export const MAX_LEVEL = 23;

export function midpoint(b: Bounds): Point {
  return { x: (b.xmin + b.xmax) / 2, y: (b.ymin + b.ymax) / 2 };
}

export function union(a: Bounds | null, b: Bounds): Bounds {
  return !a ? { xmin: b.xmin, ymin: b.ymin, xmax: b.xmax, ymax: b.ymax } : {
    xmin: Math.min(a.xmin, b.xmin), ymin: Math.min(a.ymin, b.ymin),
    xmax: Math.max(a.xmax, b.xmax), ymax: Math.max(a.ymax, b.ymax),
  };
}

export function artworkBounds(board: PixelBoard) {
  let bounds: Bounds | null = null;
  for (const area of board.areas) {
    const { left, bottom, right, top } = gridFor(area);
    bounds = union(bounds, { xmin: left, ymin: bottom, xmax: right, ymax: top });
  }
  return bounds;
}

export function defaultLayout(source: PrintSource): Layout {
  const { whole } = source.extents;
  const w = whole.xmax - whole.xmin, h = whole.ymax - whole.ymin;
  const ratio = Math.max(w / h, h / w);
  const aspect = (Object.keys(aspects) as Aspect[]).reduce((best, k) =>
    Math.abs(aspects[k][1] - ratio) < Math.abs(aspects[best][1] - ratio) ? k : best, "photo");
  return {
    aspect, portrait: h > w, inches: 12, dpi: 300, coverage: "whole",
    zoom: 0, center: midpoint(whole), layers: { ...source.available }, level: null,
  };
}

export const defaultDesign: Design = {
  frame: "none", caption: "", signature: "", ink: [], color: "#192f3d", size: 1,
  captionAt: { x: 0.5, y: 0.1 }, signatureAt: { x: 0.82, y: 0.91 },
};

// All dimensions include the frame and credits. Changing DPI changes the
// samples per map metre without changing the geographic composition.
export function pageFor(source: PrintSource, layout: Layout, frame: Frame, preview = false): Page {
  const bounds = source.extents[layout.coverage] ?? source.extents.whole;
  const longest = preview ? 1024 : Math.round(layout.inches * layout.dpi);
  const short = Math.round(longest / aspects[layout.aspect][1]);
  const [width, height] = layout.portrait ? [short, longest] : [longest, short];
  const border = frame === "none" ? 0 : Math.round(short * 0.055);
  const credits = Math.round(longest * (layout.portrait && width / height < .8 ? .045 : .026));
  const mapWidth = width - 2 * border, mapHeight = height - 2 * border - credits;
  const { center } = layout;
  const resolution = Math.max((bounds.xmax - bounds.xmin) / mapWidth,
    (bounds.ymax - bounds.ymin) / mapHeight) * (layout.coverage === "view" ? 1 : 1.05) / 2 ** layout.zoom;
  const halfX = resolution * mapWidth / 2, halfY = resolution * mapHeight / 2;
  return { width, height, border, credits, mapWidth, mapHeight, center, resolution,
    bounds: { xmin: center.x - halfX, ymin: center.y - halfY, xmax: center.x + halfX, ymax: center.y + halfY } };
}

export function sourceLevel(page: Page) {
  return Math.max(0, Math.min(MAX_LEVEL, Math.ceil(Math.log2(WORLD / (256 * page.resolution)))));
}

export function tileRange(page: Page, z: number) {
  const n = 2 ** z, span = WORLD / n;
  const { xmin, xmax, ymin, ymax } = page.bounds;
  const left = Math.max(0, Math.floor((xmin + WORLD / 2) / span));
  const right = Math.min(n - 1, Math.ceil((xmax + WORLD / 2) / span) - 1);
  const top = Math.max(0, Math.floor((WORLD / 2 - ymax) / span));
  const bottom = Math.min(n - 1, Math.ceil((WORLD / 2 - ymin) / span) - 1);
  const count = Math.max(0, right - left + 1) * Math.max(0, bottom - top + 1);
  return { left, top, right, bottom, span, count };
}

export function autoLevel(page: Page, finest = false) {
  let z = finest ? MAX_LEVEL : sourceLevel(page);
  while (z > 0 && tileRange(page, z).count > MAX_TILES) z--;
  return z;
}

export function tileLevel(page: Page, level: Layout["level"]) {
  return typeof level === "number" ? level : autoLevel(page, level === "finest");
}

export function pan(page: Page, [dx, dy]: XY) {
  const clamp = (x: number) => Math.max(-WORLD / 2, Math.min(WORLD / 2, x));
  return {
    x: clamp(page.center.x - dx * page.resolution),
    y: clamp(page.center.y + dy * page.resolution),
  };
}
