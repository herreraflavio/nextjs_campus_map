// Stored polygon sizes are ArcGIS points. Editors and offsets use CSS pixels.
// Positive X moves right, positive Y moves up, and rotation is clockwise.
export type LabelPlacement = {
  offsetX?: number; offsetY?: number; rotation?: number;
  // When present, sizes and offsets are measured at this many projected
  // map units per CSS pixel. Older labels use fixed screen/print units.
  // Null explicitly returns a scaled label to fixed size on save.
  referenceResolution?: number | null;
};
export type MapLabel = LabelPlacement & {
  text: string; fontSize: number;
  color?: number[]; haloColor?: number[]; haloSize?: number;
  showAtZoom?: number | null; hideAtZoom?: number | null;
};
export const pointsPerPixel = 72 / 96;
export function validPlacement(value: LabelPlacement) {
  const ref = value.referenceResolution;
  if (ref != null && (!Number.isFinite(ref) || ref < 1e-6 || ref > 200000)) return false;
  return (["offsetX", "offsetY", "rotation"] as const).every(key => {
    const n = value[key];
    return n === undefined || (Number.isFinite(n) && Math.abs(n) <= (key === "rotation" ? 360 : 2000));
  });
}

// An export's resolution already accounts for its pixel dimensions and DPI.
// Only fixed-size labels need the separate CSS-to-print conversion.
function placement(label: MapLabel, resolution?: number, rotation = 0, printScale = 1) {
  const x = label.offsetX ?? 0, y = label.offsetY ?? 0, angle = label.rotation ?? 0;
  if (!label.referenceResolution || !resolution) return { x, y, angle, scale: printScale };
  const radians = rotation * Math.PI / 180;
  return {
    x: x * Math.cos(radians) + y * Math.sin(radians),
    y: y * Math.cos(radians) - x * Math.sin(radians),
    angle: angle + rotation, scale: label.referenceResolution / resolution,
  };
}

export function labelSymbol(label: MapLabel, resolution?: number, rotation = 0) {
  const pos = placement(label, resolution, rotation);
  return {
    type: "text" as const, text: label.text,
    color: label.color ?? [0, 0, 0, 1], haloColor: label.haloColor ?? [255, 255, 255, 1],
    haloSize: (label.haloSize ?? 2) * pos.scale,
    angle: pos.angle,
    xoffset: pos.x * pointsPerPixel * pos.scale,
    yoffset: pos.y * pointsPerPixel * pos.scale,
    horizontalAlignment: "center" as const, verticalAlignment: "middle" as const,
    font: { size: (label.fontSize ?? 12) * pos.scale, family: "sans-serif", weight: "bold" as const },
  };
}

function rgba(values: number[] | undefined, fallback: string) {
  return Array.isArray(values) ? "rgba(" + values.join(",") + ")" : fallback;
}

export type LabelBox = { x: number; y: number; angle: number; width: number; height: number };

export function hitsLabel(box: LabelBox, x: number, y: number) {
  const dx = x - box.x, dy = y - box.y;
  const c = Math.cos(box.angle), s = Math.sin(box.angle);
  return Math.abs(dx * c + dy * s) <= box.width / 2 &&
    Math.abs(dy * c - dx * s) <= box.height / 2;
}

export function paintLabel(ctx: CanvasRenderingContext2D, label: MapLabel, x: number, y: number,
  printScale: number, resolution?: number, rotation = 0, measure?: (box: LabelBox) => void) {
  if (!label.text) return;
  const pos = placement(label, resolution, rotation, printScale);
  const pt = pos.scale / pointsPerPixel;
  ctx.save();
  const cx = x + pos.x * pos.scale, cy = y - pos.y * pos.scale;
  const angle = pos.angle * Math.PI / 180;
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.font = "bold " + (label.fontSize ?? 12) * pt + "px Arial, sans-serif";
  if (measure) {
    const pad = 4 + (label.haloSize ?? 2) * pt * 2;
    measure({ x: cx, y: cy, angle, width: ctx.measureText(label.text).width + pad,
      height: (label.fontSize ?? 12) * pt + pad });
  }
  ctx.fillStyle = rgba(label.color, "#111");
  ctx.strokeStyle = rgba(label.haloColor, "#fff");
  if (label.haloSize ?? 2) {
    ctx.lineWidth = (label.haloSize ?? 2) * pt * 2;
    ctx.strokeText(label.text, 0, 0);
  }
  ctx.fillText(label.text, 0, 0);
  ctx.restore();
}
