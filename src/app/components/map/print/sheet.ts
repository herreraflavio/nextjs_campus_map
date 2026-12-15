import type { Design, Page, Point } from "./geometry";
import { drawFrame } from "./frames";

type Brush = CanvasRenderingContext2D;
export type TextItem = "captionAt" | "signatureAt";
type HitBox = { key: TextItem; x: number; y: number; w: number; h: number };

export function drawInk(c: Brush, ink: Point[][], width: number, height: number, color: string, halo?: string) {
  c.save();
  c.lineJoin = c.lineCap = "round";
  const pen = Math.max(1.6, width / 140);
  c.beginPath();
  for (const stroke of ink) {
    stroke.forEach((p, index) => {
      if (index === 0) c.moveTo(p.x * width, p.y * height);
      else c.lineTo(p.x * width, p.y * height);
    });
    if (stroke.length === 1) c.lineTo(stroke[0].x * width, stroke[0].y * height);
  }
  if (halo) {
    c.strokeStyle = halo;
    c.lineWidth = pen * 2.2;
    c.stroke();
  }
  c.strokeStyle = color;
  c.lineWidth = pen;
  c.stroke();
  c.restore();
}

function lettering(c: Brush, page: Page, design: Design, key: TextItem): HitBox | null {
  const signature = key === "signatureAt";
  const { mapWidth: w, mapHeight: h, border } = page;
  const text = (signature ? design.signature : design.caption).trim();
  const handwritten = signature && design.ink.length > 0;
  if (!text && !handwritten) return null;
  const min = Math.min(w, h);
  const fontSize = min * (signature ? .054 : .074) * design.size;
  c.save();
  c.font = signature
    ? "italic 600 " + fontSize + 'px "Snell Roundhand", "Segoe Script", "Apple Chancery", cursive'
    : "700 " + fontSize + 'px Georgia, "Apple Color Emoji", "Segoe UI Emoji", serif';
  c.textAlign = "center";
  c.textBaseline = "middle";
  const width = Math.min(w * .94, handwritten ? min * .35 * design.size : c.measureText(text).width);
  const height = handwritten ? width / 3 : fontSize * 1.35;
  const px = Math.max(width / 2 + w * .02, Math.min(w - width / 2 - w * .02, w * design[key].x));
  const py = Math.max(height / 2 + h * .01, Math.min(h - height / 2 - h * .01, h * design[key].y));
  c.translate(border + px, border + py);
  const dark = parseInt(design.color.slice(1, 3), 16) * .299 +
    parseInt(design.color.slice(3, 5), 16) * .587 + parseInt(design.color.slice(5), 16) * .114 < 145;
  c.lineJoin = "round";
  c.lineWidth = fontSize * .1;
  c.fillStyle = design.color;
  c.strokeStyle = dark ? "#fffdf2eb" : "#122336ce";
  if (handwritten) {
    c.translate(-width / 2, -height / 2);
    drawInk(c, design.ink, width, height, design.color, c.strokeStyle);
  } else {
    c.strokeText(text, 0, 0, width);
    c.fillText(text, 0, 0, width);
  }
  c.restore();
  return { key, x: border + px, y: border + py, w: width, h: height };
}

export function finishSheet(ctx: Brush, page: Page, design: Design, credit: string) {
  const { width, height, border, mapHeight, mapWidth, credits } = page;
  drawFrame(ctx, design.frame, width, height, border);
  ctx.save();
  const top = border + mapHeight;
  ctx.fillStyle = "#fff";
  ctx.fillRect(border, top, mapWidth, credits);
  if (credit) {
    const inset = mapWidth * .009;
    const lineHeight = Math.min(credits * .45, Math.max(width, height) * .009);
    const n = Math.floor(credits / lineHeight);
    ctx.font = lineHeight * .81 + "px Arial, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#485764";
    const lines: string[] = [];
    let line = "";
    for (const word of credit.split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (line && lines.length < n - 1 && ctx.measureText(next).width > mapWidth - 2 * inset) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
    lines.forEach((s, i) => ctx.fillText(s, border + inset,
      top + credits / 2 + (i - (lines.length - 1) / 2) * lineHeight, mapWidth - 2 * inset));
  }
  ctx.restore();
  return [lettering(ctx, page, design, "captionAt"), lettering(ctx, page, design, "signatureAt")]
    .filter((item): item is HitBox => item !== null);
}
