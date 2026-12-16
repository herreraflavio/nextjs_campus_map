import { paintLabel, type LabelBox, type MapLabel } from "@/app/types/mapLabel";
import { gridFor, pickCell, type Paint, type PixelBoard, type XY } from "@/app/types/pixelGrid";

export type PixelEditing = { draft: XY[]; point: XY | null; selectedId?: string };

// usePixelBoard replaces the affected roof's paint object on every edit.
// Reuse decoded cells across camera frames without retaining old boards.
type Cell = { col: number; row: number; color: string };
const cellCache = new WeakMap<Paint, Cell[]>();
function paintedCells(paint: Paint): Cell[] {
  const cached = cellCache.get(paint);
  if (cached) return cached;
  const cells: Cell[] = [];
  for (const key in paint) {
    const [col, row] = key.split("_").map(Number);
    cells.push({ col, row, color: paint[key] });
  }
  cellCache.set(paint, cells);
  return cells;
}

// Snapshot the transform before an asynchronous export. Panning the live
// view while the PNG is encoded must not shift the artwork on the print.
export function pixelFrame(view: __esri.MapView) {
  const { width, height, resolution, center, rotation, extent } = view;
  if (!width || !height || !resolution || !center || !extent) return null;
  const screen = view.toScreen(center);
  if (!screen) return null;
  const { xmin, ymin, xmax, ymax } = extent;
  return {
    width, height, resolution, rotation, extent: { xmin, ymin, xmax, ymax },
    center: { x: center.x, y: center.y }, screen: { x: screen.x, y: screen.y },
  };
}

export function drawPixelLayer(
  ctx: CanvasRenderingContext2D,
  frame: NonNullable<ReturnType<typeof pixelFrame>>,
  board: PixelBoard,
  options: { editing?: PixelEditing; eventGrid?: boolean; print?: boolean; scale?: number } = {},
) {
  const { print, scale = 1 } = options;
  // Neither the print preview nor the final PNG should include play controls.
  const { editing, eventGrid } = print ? {} : options;
  const { center, screen, rotation, resolution, extent } = frame;
  ctx.save();
  ctx.translate(screen.x, screen.y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.scale(1 / resolution, -1 / resolution);
  // Align both sides of adjacent cells to the same output pixel on north-up
  // prints. Fractional rectangles otherwise leave faint seams through the art.
  const matrix = print && rotation === 0 ? ctx.getTransform() : null;
  const snapX = (x: number) => matrix ? (Math.round(x * matrix.a + matrix.e) - matrix.e) / matrix.a : x;
  const snapY = (y: number) => matrix ? (Math.round(y * matrix.d + matrix.f) - matrix.f) / matrix.d : y;

  // Subtract the center before drawing for sub-meter precision at high zoom.
  const path = (vertices: XY[]) => {
    ctx.beginPath();
    vertices.forEach(([x, y], index) => {
      if (!index) ctx.moveTo(x - center.x, y - center.y);
      else ctx.lineTo(x - center.x, y - center.y);
    });
    if (vertices.length >= 3) ctx.closePath();
  };

  for (const area of board.areas) {
    const paint = board.paint[area.id];
    const border = area.borderWidth ?? 1;
    const highlight = !area.locked && (editing || eventGrid);
    if (!paint && !highlight && !border) continue;
    const { left, bottom, right, top, step } = gridFor(area);
    if (!extent || left > extent.xmax || right < extent.xmin || top < extent.ymin || bottom > extent.ymax) continue;
    const snap = matrix && step * matrix.a >= 1;
    const x = left - center.x, y = bottom - center.y;
    ctx.save();
    path(area.vertices);
    ctx.clip();
    if (editing && !area.locked) {
      ctx.fillStyle = area.id === editing.selectedId ? "#1469db18" : "#1469db0d";
      ctx.fill();
    }
    for (const { col, row, color } of paint ? paintedCells(paint) : []) {
      const x0 = x + col * step, y0 = y + row * step;
      if (!print && (x0 + step < extent.xmin - center.x || x0 > extent.xmax - center.x ||
          y0 + step < extent.ymin - center.y || y0 > extent.ymax - center.y)) continue;
      ctx.fillStyle = color;
      if (snap) {
        const left = snapX(x0), bottom = snapY(y0);
        ctx.fillRect(left, bottom, snapX(x0 + step) - left, snapY(y0 + step) - bottom);
      } else {
        ctx.fillRect(x0, y0, step, step);
      }
    }
    // Wider opening views fit more unlocked roofs. When individual cells
    // become too small, keep every second, fourth, etc. real grid line.
    const cellSize = step / resolution;
    if (highlight && (eventGrid || cellSize >= 7)) {
      const stride = 2 ** Math.max(0, Math.ceil(Math.log2(1.5 / cellSize)));
      const gap = step * stride;
      ctx.beginPath();
      for (let i = Math.max(0, Math.floor((extent.xmin - left) / gap)); left + i * gap < Math.min(extent.xmax, right); i++) {
        ctx.moveTo(x + i * gap, y);
        ctx.lineTo(x + i * gap, top - center.y);
      }
      for (let i = Math.max(0, Math.floor((extent.ymin - bottom) / gap)); bottom + i * gap < Math.min(extent.ymax, top); i++) {
        ctx.moveTo(x, y + i * gap);
        ctx.lineTo(right - center.x, y + i * gap);
      }
      ctx.lineWidth = eventGrid ? Math.min(resolution, gap * .18) : resolution;
      ctx.strokeStyle = eventGrid ? (editing ? "#0861dfaa" : "#1264d678") : "#153f6850";
      ctx.stroke();
    }
    if (editing?.point && area.id === editing.selectedId) {
      const selected = pickCell(area, editing.point);
      if (selected) {
        for (const [width, color] of [[4, "#102642"], [2, "white"]] as const) {
          ctx.lineWidth = resolution * width;
          ctx.strokeStyle = color;
          ctx.strokeRect(x + selected.col * step, y + selected.row * step, step, step);
        }
      }
    }
    ctx.restore();
    if (highlight || border) {
      path(area.vertices);
      ctx.lineJoin = "round";
      ctx.lineWidth = resolution * (highlight ? (editing ? 2.5 : 1.75) : border * scale);
      ctx.strokeStyle = area.locked ? "#33415577" : highlight ? "#145fc4" : "#000";
      ctx.stroke();
    }
  }
  if (editing?.draft.length) {
    path(editing.draft);
    ctx.fillStyle = "#0b827f30";
    ctx.fill();
    ctx.strokeStyle = "#006e68";
    ctx.lineWidth = resolution * 2.5;
    ctx.stroke();
    for (const [x, y] of editing.draft) {
      ctx.beginPath();
      ctx.arc(x - center.x, y - center.y, resolution * 5, 0, Math.PI * 2);
      ctx.fillStyle = "white";
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Anchor labels in the widest interior span across the middle of the area.
function interiorPoint(vertices: XY[], y: number): XY {
  const cuts: number[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i], b = vertices[(i + 1) % vertices.length];
    if ((a[1] > y) !== (b[1] > y)) cuts.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
  }
  cuts.sort((a, b) => a - b);
  let width = 0, x = vertices[0][0];
  for (let i = 0; i + 1 < cuts.length; i += 2) {
    if (cuts[i + 1] - cuts[i] > width) {
      width = cuts[i + 1] - cuts[i];
      x = (cuts[i] + cuts[i + 1]) / 2;
    }
  }
  return [x, y];
}

export function drawAreaLabels(ctx: CanvasRenderingContext2D, frame: NonNullable<ReturnType<typeof pixelFrame>>,
  board: PixelBoard, scale = 1, linked?: Map<string, { point: XY; label: MapLabel }>,
  capture?: (polygonId: string, box: LabelBox) => void) {
  const { center, screen, rotation, resolution } = frame;
  const a = rotation * Math.PI / 180;
  for (const area of board.areas) {
    const source = area.polygonId ? linked?.get(area.polygonId) : undefined;
    const label = source?.label ?? area.label;
    if (!label?.text) continue;
    const { bottom, top } = gridFor(area);
    const [x, y] = source?.point ?? interiorPoint(area.vertices, (bottom + top) / 2);
    const dx = (x - center.x) / resolution, dy = (center.y - y) / resolution;
    const id = area.polygonId;
    paintLabel(ctx, label, screen.x + dx * Math.cos(a) - dy * Math.sin(a),
      screen.y + dy * Math.cos(a) + dx * Math.sin(a), scale, resolution, rotation,
      capture && id ? box => capture(id, box) : undefined);
  }
}
