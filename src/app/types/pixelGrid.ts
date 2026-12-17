/** Coordinates use the map view's Web Mercator spatial reference (WKID 3857). */
export type XY = [number, number];
export type PixelArea = {
  id: string;
  name: string;
  vertices: XY[];
  pixelSize: number;
  cooldownSeconds: number;
  cooldownEnabled?: boolean;
  polygonId?: string;
  label?: import("./mapLabel").MapLabel | null;
  borderWidth?: number;
  // Computed from the current polygon. Never persisted as board configuration.
  needsSync?: boolean;
  locked?: boolean;
};
export type Paint = Record<string, string>;
export type PixelBoard = {
  allowGuests: boolean;
  showGridOnLoad: boolean;
  event?: import("./pixelEvent").PixelEvent;
  allowance?: import("./pixelEvent").Allowance;
  areas: PixelArea[];
  paint: Record<string, Paint>;
  nextAt: Record<string, number>;
  serverTime: number;
  canManage: boolean;
  configVersion: number;
};
export const DEFAULT_PIXEL_SIZE = 5;
export const DEFAULT_COOLDOWN = 60;
export const MAX_VERTICES = 128;
export const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const EARTH_RADIUS = 6378137;

// Sketch closes the ring by repeating its first point. The paint grid is
// always an open ring in Web Mercator. Never flatten islands or holes.
export function polygonVertices(geometry: { type?: string; rings?: number[][][];
  spatialReference?: { wkid?: number } } | null | undefined): XY[] | null {
  if (geometry?.type !== "polygon" || geometry.rings?.length !== 1) return null;
  const wkid = geometry.spatialReference?.wkid ?? 3857;
  if (![3857, 102100, 102113, 4326].includes(wkid)) return null;
  const points: XY[] = [];
  for (const p of geometry.rings[0]) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    const [x, y] = p;
    points.push(wkid === 4326 ? [x * Math.PI * EARTH_RADIUS / 180,
      Math.asinh(Math.tan(y * Math.PI / 180)) * EARTH_RADIUS] : [x, y]);
  }
  if (points.length && samePoint(points[0], points[points.length - 1])) points.pop();
  return points.length >= 3 && points.every(isPoint) ? points : null;
}

const samePoint = (a: XY, b: XY) => Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;
export function sameBoundary(a: XY[], b: XY[] | null) {
  if (!b || a.length !== b.length) return false;
  const start = b.findIndex(p => samePoint(p, a[0]));
  return start >= 0 && [1, -1].some(direction => a.every((p, i) =>
    samePoint(p, b[(start + i * direction + b.length) % b.length])));
}

// Older areas have only a duration, with zero meaning no wait.
export function cooldownSecondsFor(area: PixelArea) {
  return area.cooldownEnabled === false ? 0 : area.cooldownSeconds;
}

export function isPoint(value: unknown): value is XY {
  return Array.isArray(value) && value.length === 2 &&
    value.every(n => Number.isFinite(n) && Math.abs(n) <= Math.PI * EARTH_RADIUS);
}

// Correct the projected meter scale at the area's latitude. Grid origins never
// depend on the viewport, the participant's device, or the current zoom.
export function gridFor(area: PixelArea) {
  const xs = area.vertices.map(p => p[0]);
  const ys = area.vertices.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs);
  const bottom = Math.min(...ys), top = Math.max(...ys);
  const step = area.pixelSize * Math.cosh((top + bottom) / (2 * EARTH_RADIUS));
  return { left, bottom, right, top, step };
}

export function cellAt(area: PixelArea, point: XY) {
  const { left, bottom, step } = gridFor(area);
  const col = Math.floor((point[0] - left) / step);
  const row = Math.floor((point[1] - bottom) / step);
  const center: XY = [left + (col + 0.5) * step, bottom + (row + 0.5) * step];
  return { key: col + "_" + row, col, row, center, step };
}

function cross(a: XY, b: XY, c: XY) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
}

function onSegment(a: XY, b: XY, p: XY) {
  return Math.abs(cross(a, b, p)) < 1e-7 &&
    p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}

export function contains(vertices: XY[], p: XY) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[j], b = vertices[i];
    if (onSegment(a, b, p)) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) &&
        p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function pickCell(area: PixelArea, p: XY) {
  if (!contains(area.vertices, p)) return null;
  const cell = cellAt(area, p);
  return contains(area.vertices, cell.center) ? cell : null;
}

function intersects(a: XY, b: XY, c: XY, d: XY) {
  return (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) ||
    onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

function touches(first: XY[], second: XY[]) {
  return contains(first, second[0]) || contains(second, first[0]) ||
    first.some((a, i) => second.some((b, j) =>
      intersects(a, first[(i + 1) % first.length], b, second[(j + 1) % second.length])));
}

// Require at least one usable cell. Test scanline intervals rather than every cell.
function hasCell(area: PixelArea) {
  const { left, bottom, top, step } = gridFor(area);
  const points = area.vertices;
  for (let y = bottom + step / 2; y <= top; y += step) {
    const cuts: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if ((a[1] > y) !== (b[1] > y)) cuts.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
    }
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const col = Math.ceil((cuts[i] - left) / step - 0.5);
      if (left + (col + 0.5) * step <= cuts[i + 1]) return true;
    }
  }
  return false;
}

export function areaError(area: PixelArea, others: PixelArea[]): string | null {
  if (area.borderWidth !== undefined && (!Number.isFinite(area.borderWidth) || area.borderWidth < 0 || area.borderWidth > 12)) return "Use a border width from 0 to 12 px.";
  if (typeof area.name !== "string" || !area.name.trim() || area.name.length > 64) return "Give the area a name of up to 64 characters.";
  if (!Number.isFinite(area.pixelSize) || area.pixelSize < 0.1 || area.pixelSize > 10000) return "Use a pixel size between 0.1 and 10,000 meters.";
  if (!Number.isInteger(area.cooldownSeconds) || area.cooldownSeconds < 0 || area.cooldownSeconds > 604800) return "Use a whole number of seconds from 0 to 604800.";
  if (area.cooldownEnabled !== undefined && typeof area.cooldownEnabled !== "boolean") return "Choose whether to enable the cooldown.";
  if (area.cooldownEnabled && !area.cooldownSeconds) return "Set a wait of at least one second or turn off the cooldown.";
  const v = area.vertices;
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_VERTICES || !v.every(isPoint)) return "Choose 3 to 128 corners on the map.";
  const n = v.length;
  for (let i = 0; i < n; i++) {
    const a = v[i], b = v[(i + 1) % n];
    if (a[0] === b[0] && a[1] === b[1]) return "Remove duplicate corners.";
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersects(a, b, v[j], v[(j + 1) % n])) return "Draw a boundary without crossing its edges.";
    }
  }
  if (v.every(point => Math.abs(cross(v[0], v[1], point)) < 1e-7)) {
    return "Draw an area with corners that do not all lie on one line.";
  }
  const { left, right, top, bottom, step } = gridFor(area);
  if (Math.max(right - left, top - bottom) / step > 10000) return "Use larger pixels or draw a smaller area.";
  if (!hasCell(area)) return "The area needs room for a pixel center. Enlarge it or reduce the pixel size.";
  if (others.some(other => other.id !== area.id && touches(v, other.vertices))) return "Leave a gap between areas so each pixel has one cooldown.";
  return null;
}

// Reproject existing cell centers when an owner changes the size. Each key
// represents one occupied cell, even when several centers land in a larger one.
export function resizePaint(previous: PixelArea, next: PixelArea, paint: Paint): Paint {
  const oldGrid = gridFor(previous);
  const result: Paint = {};
  for (const [key, color] of Object.entries(paint)) {
    const [col, row] = key.split("_").map(Number);
    const cell = pickCell(next, [
      oldGrid.left + (col + 0.5) * oldGrid.step,
      oldGrid.bottom + (row + 0.5) * oldGrid.step,
    ]);
    if (cell) result[cell.key] = color;
  }
  return result;
}
