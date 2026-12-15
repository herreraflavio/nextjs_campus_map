"use client";

import { useEffect, useRef } from "react";
import type { PixelBoard, XY } from "@/app/types/pixelGrid";
import { drawAreaLabels, drawPixelLayer, pixelFrame, type PixelEditing } from "./drawPixelLayer";
import { hitsLabel, type LabelBox, type MapLabel } from "@/app/types/mapLabel";
import { labelsLayerRef, MapViewRef } from "../arcgisRefs";
import { openBuildingPopup } from "../sidebar/useMapDrawings";
import { watchRoofZoom } from "./roofZoom";
import styles from "./MapCommunity.module.css";

type Props = PixelEditing & {
  board: PixelBoard;
  eventGrid: boolean;
  painting: boolean;
  labelClicks?: boolean;
  onPick: ((point: XY) => void) | null;
};

// Draw in map coordinates, using the view's current translation, scale and
// rotation. The canvas does not consume drag, wheel or touch navigation.
type Target = { id: string; box: LabelBox };
function render(canvas: HTMLCanvasElement, view: __esri.MapView, props: Props, targets: Target[]) {
  targets.length = 0;
  const ctx = canvas.getContext("2d");
  const frame = pixelFrame(view);
  if (!ctx || !frame) return;
  const { width, height } = frame;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  drawPixelLayer(ctx, frame, props.board, { eventGrid: props.eventGrid, editing: props.painting ? props : undefined });
  // Linked labels must sit above the opaque cells, using the polygon's own anchor.
  const ids = new Set(props.board.areas.flatMap(a => a.polygonId ? [a.polygonId] : []));
  const linked = new Map<string, { point: XY; label: MapLabel }>();
  if (ids.size) for (const graphic of labelsLayerRef.current?.graphics?.items ?? []) {
    const label = graphic.attributes, point = graphic.geometry;
    if (point && ids.has(label?.parentId) && view.zoom >= (label.showAtZoom ?? -Infinity) &&
        view.zoom <= (label.hideAtZoom ?? Infinity)) {
      linked.set(label.parentId, { label, point: [point.x, point.y] });
    }
  }
  drawAreaLabels(ctx, frame, props.board, 1, linked,
    props.labelClicks ? (id, box) => targets.push({ id, box }) : undefined);
}

export default function PixelCanvas(props: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const targets = useRef<Target[]>([]);
  const picking = !!props.onPick;
  const labels = !!props.labelClicks;
  const eventMode = !!props.board.event;
  const browsing = eventMode && labels && !props.painting;
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    if (!view || !browsing) return;
    return watchRoofZoom(view, () => latest.current.board.areas, openBuildingPopup);
  }, [browsing]);
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    const popup = view?.popup;
    if (!eventMode || !popup) return;
    const previous = popup.dockOptions;
    const docked = popup.dockEnabled;
    const resize = () => {
      const compact = view.height < 500 || view.width < 480;
      // The desktop palette floats on the right. On phones it sits below the map.
      const besidePalette = props.painting && window.matchMedia("(min-width: 769px)").matches;
      popup.dockOptions = besidePalette ? { position: "bottom-left", breakpoint: false }
        : compact ? { position: "bottom-center", breakpoint: false } : previous;
      popup.dockEnabled = besidePalette || compact || docked;
    };
    resize();
    const handle = view.watch("size", resize);
    return () => {
      handle.remove();
      if (!view.destroyed) {
        popup.dockOptions = previous;
        popup.dockEnabled = docked;
      }
    };
  }, [eventMode, props.painting]);
  useEffect(() => {
    latest.current = props;
    const view = MapViewRef.current;
    if (ref.current && view) render(ref.current, view, props, targets.current);
  }, [props]);
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    if (!view) return;
    const handle = view.watch(["extent", "rotation", "size"], () => {
      if (ref.current) render(ref.current, view, latest.current, targets.current);
    });
    return () => handle.remove();
  }, []);
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    if (!view || (!picking && !labels)) return;
    const popupEnabled = view.popupEnabled;
    if (picking) {
      view.closePopup();
      view.popupEnabled = false;
    }
    const target = (x: number, y: number) => targets.current.find(t => hitsLabel(t.box, x, y));
    const host = view.container as HTMLElement;
    const hover = labels ? view.on("pointer-move", event => {
      host.style.cursor = target(event.x, event.y) ? "pointer" : "";
    }) : null;
    const handle = view.on("click", event => {
      const hit = labels && target(event.x, event.y);
      if (hit && openBuildingPopup(hit.id)) {
        event.stopPropagation();
        return;
      }
      const point = event.mapPoint;
      if (!point || !picking) return;
      event.stopPropagation();
      if (view.popup?.visible) view.closePopup();
      latest.current.onPick?.([point.x, point.y]);
    });
    return () => {
      handle.remove();
      hover?.remove();
      if (labels && host) host.style.cursor = "";
      if (picking && !view.destroyed) view.popupEnabled = popupEnabled;
    };
  }, [picking, labels]);

  return <canvas className={styles.canvas} data-event={eventMode} ref={ref} aria-hidden="true" />;
}
