"use client";

import { useEffect, useRef } from "react";
import { gridFor, pickCell, type PixelBoard, type XY } from "@/app/types/pixelGrid";
import { MapViewRef } from "../arcgisRefs";
import styles from "./MapCommunity.module.css";

type Props = {
  board: PixelBoard;
  painting: boolean;
  draft: XY[];
  point: XY | null;
  selectedId?: string;
  onPick: ((point: XY) => void) | null;
};

// Draw in map coordinates, using the view's current translation, scale and
// rotation. The canvas does not consume drag, wheel or touch navigation.
function render(canvas: HTMLCanvasElement, view: __esri.MapView, props: Props) {
  const ctx = canvas.getContext("2d");
  const { width, height, resolution, center, rotation } = view;
  if (!ctx || !width || !height || !resolution || !center) return;
  const screen = view.toScreen(center);
  if (!screen) return;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(screen.x, screen.y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.scale(1 / resolution, -1 / resolution);
  // Subtract the center before drawing for sub-meter precision at high zoom.
  const path = (vertices: XY[]) => {
    ctx.beginPath();
    vertices.forEach(([x, y], index) => {
      if (!index) ctx.moveTo(x - center.x, y - center.y);
      else ctx.lineTo(x - center.x, y - center.y);
    });
    if (vertices.length >= 3) ctx.closePath();
  };

  for (const area of props.board.areas) {
    const paint = props.board.paint[area.id];
    if (!paint && !props.painting) continue;
    const { left, bottom, right, top, step } = gridFor(area);
    const extent = view.extent;
    if (!extent || left > extent.xmax || right < extent.xmin || top < extent.ymin || bottom > extent.ymax) continue;
    const x = left - center.x, y = bottom - center.y;
    ctx.save();
    path(area.vertices);
    ctx.clip();
    if (props.painting) {
      ctx.fillStyle = area.id === props.selectedId ? "#1469db18" : "#1469db0d";
      ctx.fill();
    }
    for (const key in paint) {
      const [col, row] = key.split("_").map(Number);
      ctx.fillStyle = paint[key];
      ctx.fillRect(x + col * step, y + row * step, step, step);
    }
    if (props.painting && step / resolution >= 7) {
      ctx.beginPath();
      for (let i = Math.max(0, Math.floor((extent.xmin - left) / step)); left + i * step < Math.min(extent.xmax, right); i++) {
        ctx.moveTo(x + i * step, y);
        ctx.lineTo(x + i * step, top - center.y);
      }
      for (let i = Math.max(0, Math.floor((extent.ymin - bottom) / step)); bottom + i * step < Math.min(extent.ymax, top); i++) {
        ctx.moveTo(x, y + i * step);
        ctx.lineTo(right - center.x, y + i * step);
      }
      ctx.lineWidth = resolution;
      ctx.strokeStyle = "#153f6850";
      ctx.stroke();
    }
    if (props.point && area.id === props.selectedId) {
      const selected = pickCell(area, props.point);
      if (selected) {
        for (const [width, color] of [[4, "#102642"], [2, "white"]] as const) {
          ctx.lineWidth = resolution * width;
          ctx.strokeStyle = color;
          ctx.strokeRect(x + selected.col * step, y + selected.row * step, step, step);
        }
      }
    }
    ctx.restore();
    if (props.painting) {
      path(area.vertices);
      ctx.strokeStyle = "#145fc4";
      ctx.lineWidth = resolution * 2;
      ctx.stroke();
    }
  }
  if (props.draft.length) {
    path(props.draft);
    ctx.fillStyle = "#0b827f30";
    ctx.fill();
    ctx.strokeStyle = "#006e68";
    ctx.lineWidth = resolution * 2.5;
    ctx.stroke();
    for (const [x, y] of props.draft) {
      ctx.beginPath();
      ctx.arc(x - center.x, y - center.y, resolution * 5, 0, Math.PI * 2);
      ctx.fillStyle = "white";
      ctx.fill();
      ctx.stroke();
    }
  }
}

export default function PixelCanvas(props: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const picking = !!props.onPick;
  useEffect(() => {
    latest.current = props;
    const view = MapViewRef.current;
    if (ref.current && view) render(ref.current, view, props);
  }, [props]);
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    if (!view) return;
    const handle = view.watch(["extent", "rotation", "size"], () => {
      if (ref.current) render(ref.current, view, latest.current);
    });
    return () => handle.remove();
  }, []);
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    if (!view || !picking) return;
    const popupEnabled = view.popupEnabled;
    view.closePopup();
    view.popupEnabled = false;
    const handle = view.on("click", event => {
      const point = event.mapPoint;
      if (!point) return;
      event.stopPropagation();
      latest.current.onPick?.([point.x, point.y]);
    });
    return () => {
      handle.remove();
      if (!view.destroyed) view.popupEnabled = popupEnabled;
    };
  }, [picking]);

  return <canvas className={styles.canvas} ref={ref} aria-hidden="true" />;
}
