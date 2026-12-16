//ArcGISMap.tsx
"use client";

import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { labelSymbol } from "@/app/types/mapLabel";
import MapLocationTarget from "./map/MapLocationTarget";
import PopupSharing from "./map/PopupSharing";
import MapCommunity, { type CommunityPanel } from "./map/pixels/MapCommunity";
import { normalizeMapIcons, type MapIcons } from "@/app/types/mapIcons";
import { useApiSources } from "./map/apiSourceStore";
import { hydrateGraphics } from "./map/hydrateGraphics";
import type { MapLoadTrace } from "./map/mapLoadTrace";
import {
  editingLayerRef,
  MapViewRef,
  finalizedLayerRef,
  GraphicRef,
  setFinalizedLayer,
  setLabelsLayer,
  eventsLayerRef,
  eventsStore,
  spriteLayerRef,
  settingsEvents,
  settingsRef,
  type CampusEvent,
  resortByZ,
} from "./map/arcgisRefs";
import styles from "./ArcGISMap.module.css";
import EventCalendarOverlay from "./map/MapControls/EventCalendarOverlay";
import DynamicEventLoader from "./map/MapControls/DynamicEventLoader";
import TurnByTurnOverlay from "./map/MapControls/TurnByTurnOverlay";
import { rebuildBuckets } from "./map/bucketManager";
import {
  applyMapVisibility,
  isItemEffectivelyVisibleById,
  isGraphicEffectivelyVisible,
} from "./map/categories/categoryVisibility";
import { toGraphic as toEventGraphic } from "./map/MapControls/eventsLayer";
import type {
  DrawingExport,
  EventPoint,
  FeatureLayerConfig,
  Label,
  MapCategory,
  PolylineAnimation,
} from "@/app/types/myTypes";
import { normalizePolylineAnimation } from "@/app/types/myTypes";
import type { RoofExtent } from "@/app/types/pixelEvent";

/* ─────────────────────────────────────────
 * Types
 * ───────────────────────────────────── */

type ArcGISMapProps = {
  title: string;
  initialPixelExtent?: RoofExtent;
  isPrivate: boolean;
  builder: boolean;
  onInitialReady?: () => void;
  onInitialError?: (error: unknown) => void;
  onSavedDataReady?: () => void;
  loadTrace?: MapLoadTrace;
  polygons: DrawingExport[];
  labels: Label[];
  events?: EventPoint[];
  categories?: MapCategory[];
  eventSources?: string[];
  settings: {
    zoom: number;
    center: [x: number, y: number];
    constraints: {
      xmin: number;
      ymin: number;
      xmax: number;
      ymax: number;
    } | null;
    featureLayers: FeatureLayerConfig[] | null;
    mapTile: string | null;
    mapTileVisible: boolean;
    mapIcons: MapIcons;
    baseMap: string | null;
    apiSources: string[];
  };
};

type FacingDirection = "up" | "down" | "left" | "right";

type PictureMarkerAutocast = __esri.PictureMarkerSymbolProperties & {
  type: "picture-marker";
};

type RuntimeNode = {
  point: __esri.Point;
  originalVertexIndex: number;
};

type SpriteScheduleItem =
  | {
      kind: "pause";
      durationMs: number;
      point: __esri.Point;
      facing: FacingDirection;
      originalVertexIndex: number;
    }
  | {
      kind: "move";
      durationMs: number;
      from: __esri.Point;
      to: __esri.Point;
      facing: FacingDirection;
      originalSegmentIndex: number;
    };

type SpriteRuntime = {
  graphic: __esri.Graphic;
  highlightGraphic: __esri.Graphic;
  sourceDrawingId: string;
  animation: PolylineAnimation;
  schedule: SpriteScheduleItem[];
  cycleDurationMs: number;
  cycleOffsetMs: number;
  lastUrl: string;
};

const DEFAULT_FACING: FacingDirection = "down";
const SPRITE_BASE_SIZE_PX = 42;
const DEFAULT_BASEMAP = "arcgis/nova";

/* ─────────────────────────────────────────
 * Component
 * ───────────────────────────────────── */

export default function ArcGISMap({
  title,
  initialPixelExtent,
  isPrivate,
  builder,
  polygons,
  labels,
  events,
  categories,
  eventSources,
  settings,
  onInitialReady,
  onInitialError,
  onSavedDataReady,
  loadTrace,
}: ArcGISMapProps) {
  // Parent readiness/header renders must not destroy the current MapView.
  const mapData = useMemo(
    () => ({ polygons, labels, events, categories, eventSources, settings, initialPixelExtent }),
    [polygons, labels, events, categories, eventSources, settings, initialPixelExtent],
  );
  const callbacks = useRef({ onInitialReady, onInitialError, onSavedDataReady, loadTrace });
  useEffect(() => {
    callbacks.current = { onInitialReady, onInitialError, onSavedDataReady, loadTrace };
  }, [onInitialReady, onInitialError, onSavedDataReady, loadTrace]);
  const mapDiv = useRef<HTMLDivElement>(null);

  type ActiveOverlay = "calendar" | "turn" | CommunityPanel;
  const [activeOverlay, setActiveOverlay] = useState<ActiveOverlay>(null);
  const [icons, setIcons] = useState(settings.mapIcons);
  useEffect(() => {
    const update = () => {
      const next = normalizeMapIcons(settingsRef.current.mapIcons);
      setIcons(next);
      setActiveOverlay(current => (current === "calendar" && !next.calendar) ||
        (current === "turn" && !next.directions) ? null : current);
    };
    settingsEvents.addEventListener("change", update);
    return () => settingsEvents.removeEventListener("change", update);
  }, []);
  const [viewReady, setViewReady] = useState(false);
  const [drawingsReady, setDrawingsReady] = useState(false);
  const [defaultDestinationId, setDefaultDestinationId] = useState<string | null>(null);
  const { sources: liveApiSources } = useApiSources();

  const storeListenerRef = useRef<EventListener | null>(null);
  const spriteAnimRef = useRef<number | null>(null);

  useEffect(() => {
    let destroyed = false;
    let viewRef: __esri.MapView | null = null;
    let pollId: number | null = null;
    const controller = new AbortController();
    const trace = callbacks.current.loadTrace;
    trace?.mark("sdk-request");
    const reportError = (error: unknown) => {
      if (destroyed) return;
      console.error("Failed to initialize map:", error);
      callbacks.current.onInitialError?.(error);
    };

    setViewReady(false);
    setDrawingsReady(false);

    const startArcGIS = () => {
      if (destroyed) return;

      const amd = (window as any).require;
      if (!amd) return;

      amd(
        [
          "esri/config",
          "esri/Map",
          "esri/views/MapView",
          "esri/Graphic",
          "esri/layers/GraphicsLayer",
          "esri/geometry/Extent",
          "esri/geometry/Point",
          "esri/geometry/Polygon",
          "esri/geometry/Polyline",
          "esri/geometry/support/webMercatorUtils",
          "esri/geometry/geometryEngine",
          "esri/layers/FeatureLayer",
          "esri/layers/WebTileLayer",
          "esri/widgets/Locate",
          "esri/widgets/Track",
          "esri/layers/TileLayer",
          "esri/core/reactiveUtils", // <--- ADD THIS
        ],
        (
          esriConfig: any,
          EsriMap: any,
          MapView: any,
          Graphic: any,
          GraphicsLayer: any,
          Extent: any,
          Point: typeof __esri.Point,
          Polygon: typeof __esri.Polygon,
          Polyline: typeof __esri.Polyline,
          webMercatorUtils: any,
          geometryEngine: any,
          FeatureLayer: any,
          WebTileLayer: any,
          Locate: any,
          Track: any,
          TileLayer: any,
          reactiveUtils: any,
        ) => {
          if (destroyed) return;
          trace?.mark("sdk-ready");
          try {

          const isLonLat = (x: number, y: number) =>
            Math.abs(x) <= 180 && Math.abs(y) <= 90;

          const toViewSR = (geom: __esri.Geometry | any): __esri.Geometry => {
            const wkid = geom?.spatialReference?.wkid;

            if (wkid === 3857 || wkid === 102100) return geom;

            if (wkid === 4326) {
              return webMercatorUtils.geographicToWebMercator(geom);
            }

            if (
              geom?.x !== undefined &&
              geom?.y !== undefined &&
              isLonLat(geom.x, geom.y)
            ) {
              return webMercatorUtils.geographicToWebMercator(
                new Point({
                  x: geom.x,
                  y: geom.y,
                  spatialReference: { wkid: 4326 },
                }),
              );
            }

            return geom;
          };

          const computeLabelPoint = (poly: __esri.Polygon): __esri.Point => {
            try {
              const p = geometryEngine.labelPoints(poly);
              if (p) {
                return new Point({
                  x: p.x,
                  y: p.y,
                  spatialReference: { wkid: 3857 },
                });
              }
            } catch {}

            const c1 = (poly as any).centroid;
            if (c1) {
              return new Point({
                x: c1.x,
                y: c1.y,
                spatialReference: { wkid: 3857 },
              });
            }

            if (poly.extent?.center) {
              return new Point({
                x: poly.extent.center.x,
                y: poly.extent.center.y,
                spatialReference: { wkid: 3857 },
              });
            }

            const ring = poly.rings?.[0] ?? [];
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;

            for (const [x, y] of ring) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }

            return new Point({
              x: (minX + maxX) / 2,
              y: (minY + maxY) / 2,
              spatialReference: { wkid: 3857 },
            });
          };

          const getFacing = (
            a: __esri.Point,
            b: __esri.Point,
          ): FacingDirection => {
            const dx = b.x - a.x;
            const dy = b.y - a.y;

            if (Math.abs(dx) >= Math.abs(dy)) {
              return dx >= 0 ? "right" : "left";
            }

            return dy >= 0 ? "up" : "down";
          };

          const lerpPoint = (
            a: __esri.Point,
            b: __esri.Point,
            t: number,
          ): __esri.Point =>
            new Point({
              x: a.x + (b.x - a.x) * t,
              y: a.y + (b.y - a.y) * t,
              spatialReference: { wkid: 3857 },
            });

          const getDirectionalFrames = (
            animation: PolylineAnimation,
            facing: FacingDirection,
          ): string[] => {
            const frames = animation.sprite.directionalFrames;
            const primary = frames[facing];

            if (Array.isArray(primary) && primary.length > 0) {
              return primary;
            }

            const fallbacks = [
              frames.down,
              frames.up,
              frames.left,
              frames.right,
            ].filter(
              (arr): arr is string[] => Array.isArray(arr) && arr.length > 0,
            );

            return fallbacks[0] ?? [];
          };

          const createSpriteSymbol = (
            url: string,
            animation: PolylineAnimation,
          ): PictureMarkerAutocast => {
            const sizePx = Math.max(
              1,
              SPRITE_BASE_SIZE_PX * animation.sprite.scale,
            );

            const xoffset = animation.sprite.offsetPxX;
            const yoffset =
              (animation.sprite.anchor === "bottom" ? sizePx / 2 : 0) +
              animation.sprite.offsetPxY;

            return {
              type: "picture-marker",
              url,
              width: `${sizePx}px`,
              height: `${sizePx}px`,
              xoffset: `${xoffset}px`,
              yoffset: `${yoffset}px`,
            };
          };

          const isHiddenSegment = (
            originalSegmentIndex: number,
            animation: PolylineAnimation,
          ): boolean => {
            return animation.behavior.hiddenSegments.some(
              (range) =>
                originalSegmentIndex >= range.startSegmentIndex &&
                originalSegmentIndex <= range.endSegmentIndex,
            );
          };

          const buildSpriteRuntime = (
            lineGraphic: __esri.Graphic,
            spriteLayer: __esri.GraphicsLayer,
          ): SpriteRuntime | null => {
            if (lineGraphic.geometry?.type !== "polyline") return null;
            const sourceDrawingId =
              typeof lineGraphic.attributes?.id === "string"
                ? lineGraphic.attributes.id
                : null;
            if (!sourceDrawingId) return null;

            const animation = normalizePolylineAnimation(
              lineGraphic.attributes?.animation,
            );

            if (!animation.enabled) return null;

            const anyFrames =
              animation.sprite.directionalFrames.up.length +
                animation.sprite.directionalFrames.down.length +
                animation.sprite.directionalFrames.left.length +
                animation.sprite.directionalFrames.right.length >
              0;

            if (!anyFrames) return null;

            const line = lineGraphic.geometry as __esri.Polyline;
            if (!Array.isArray(line.paths) || line.paths.length === 0)
              return null;

            const originalPath = line.paths[0];
            if (!Array.isArray(originalPath) || originalPath.length < 2)
              return null;

            const originalNodes = originalPath.map(
              (coords) =>
                new Point({
                  x: coords[0],
                  y: coords[1],
                  spatialReference: line.spatialReference,
                }),
            );

            const reversed = animation.motion.reverse === true;

            const displayNodes: RuntimeNode[] = reversed
              ? [...originalNodes].reverse().map((point, reversedIndex) => ({
                  point,
                  originalVertexIndex: originalNodes.length - 1 - reversedIndex,
                }))
              : originalNodes.map((point, originalIndex) => ({
                  point,
                  originalVertexIndex: originalIndex,
                }));

            const segmentLengths: number[] = [];
            let totalLength = 0;

            for (let i = 0; i < displayNodes.length - 1; i++) {
              const a = displayNodes[i].point;
              const b = displayNodes[i + 1].point;
              const len = Math.hypot(b.x - a.x, b.y - a.y);
              segmentLengths.push(len);
              totalLength += len;
            }

            if (totalLength <= 0) return null;

            const pauseByVertex = new Map<number, number>();
            for (const pause of animation.behavior.vertexPauses) {
              pauseByVertex.set(
                pause.vertexIndex,
                (pauseByVertex.get(pause.vertexIndex) ?? 0) +
                  Math.max(0, pause.durationMs),
              );
            }

            const schedule: SpriteScheduleItem[] = [];

            const initialPause =
              pauseByVertex.get(displayNodes[0].originalVertexIndex) ?? 0;
            const initialFacing =
              displayNodes.length > 1
                ? getFacing(displayNodes[0].point, displayNodes[1].point)
                : DEFAULT_FACING;

            if (initialPause > 0) {
              schedule.push({
                kind: "pause",
                durationMs: initialPause,
                point: displayNodes[0].point,
                facing: initialFacing,
                originalVertexIndex: displayNodes[0].originalVertexIndex,
              });
            }

            const motionDurationMs = Math.max(0, animation.motion.durationMs);

            for (let i = 0; i < displayNodes.length - 1; i++) {
              const fromNode = displayNodes[i];
              const toNode = displayNodes[i + 1];
              const segmentLength = segmentLengths[i];
              const moveDurationMs =
                totalLength > 0
                  ? (motionDurationMs * segmentLength) / totalLength
                  : 0;

              const originalSegmentIndex = reversed
                ? originalNodes.length - 2 - i
                : i;

              const facing = getFacing(fromNode.point, toNode.point);

              schedule.push({
                kind: "move",
                durationMs: moveDurationMs,
                from: fromNode.point,
                to: toNode.point,
                facing,
                originalSegmentIndex,
              });

              const pauseAfter =
                pauseByVertex.get(toNode.originalVertexIndex) ?? 0;

              if (pauseAfter > 0) {
                schedule.push({
                  kind: "pause",
                  durationMs: pauseAfter,
                  point: toNode.point,
                  facing,
                  originalVertexIndex: toNode.originalVertexIndex,
                });
              }
            }

            const cycleDurationMs = schedule.reduce(
              (sum, item) => sum + Math.max(0, item.durationMs),
              0,
            );

            if (schedule.length === 0) return null;

            const cycleOffsetMs =
              Math.min(1, Math.max(0, animation.motion.startProgress)) *
              Math.max(0, cycleDurationMs);

            const initialFrames = getDirectionalFrames(
              animation,
              initialFacing,
            );
            const initialUrl = initialFrames[0];
            if (!initialUrl) return null;

            // --- SPRITE AND HIGHLIGHT CREATION ---
            const sizePx = Math.max(
              1,
              SPRITE_BASE_SIZE_PX * animation.sprite.scale,
            );
            const xoffsetPx = animation.sprite.offsetPxX;
            const yoffsetPx =
              (animation.sprite.anchor === "bottom" ? sizePx / 2 : 0) +
              animation.sprite.offsetPxY;

            const highlightGraphic = new Graphic({
              geometry: displayNodes[0].point,
              symbol: {
                type: "simple-marker",
                style: "circle",
                color: [0, 0, 0, 0], // Transparent fill
                outline: {
                  color: [39, 117, 255, 1], // Blue outline
                  width: 3,
                },
                size: `${sizePx + 8}px`,
                xoffset: `${xoffsetPx}px`,
                yoffset: `${yoffsetPx}px`,
              },
              visible: false,
              attributes: {
                ...lineGraphic.attributes,
                sourceDrawingId,
                runtimeKind: "highlight",
                runtimeBaseVisible: false,
              },
              popupTemplate: lineGraphic.popupTemplate,
            });

            const spriteGraphic = new Graphic({
              geometry: displayNodes[0].point,
              symbol: createSpriteSymbol(initialUrl, animation),
              visible: true,
              attributes: {
                ...lineGraphic.attributes,
                sourceDrawingId,
                runtimeKind: "sprite",
                runtimeBaseVisible: true,
              },
              popupTemplate: lineGraphic.popupTemplate,
            });

            spriteLayer.addMany([highlightGraphic, spriteGraphic]);

            return {
              graphic: spriteGraphic,
              highlightGraphic: highlightGraphic,
              sourceDrawingId,
              animation,
              schedule,
              cycleDurationMs,
              cycleOffsetMs,
              lastUrl: initialUrl,
            };
          };

          const resolveRuntimeState = (
            runtime: SpriteRuntime,
            elapsedMs: number,
          ): {
            point: __esri.Point;
            facing: FacingDirection;
            visible: boolean;
            finished: boolean;
          } => {
            const cycleDurationMs = Math.max(0, runtime.cycleDurationMs);
            const rawTime = Math.max(0, elapsedMs + runtime.cycleOffsetMs);

            let timelineMs = rawTime;
            let finished = false;

            if (runtime.animation.motion.loop) {
              timelineMs = cycleDurationMs > 0 ? rawTime % cycleDurationMs : 0;
            } else if (rawTime >= cycleDurationMs) {
              timelineMs = cycleDurationMs;
              finished = true;
            }

            if (runtime.schedule.length === 0) {
              return {
                point: runtime.graphic.geometry as __esri.Point,
                facing: DEFAULT_FACING,
                visible: true,
                finished: true,
              };
            }

            if (cycleDurationMs === 0) {
              const first = runtime.schedule[0];
              if (first.kind === "pause") {
                return {
                  point: first.point,
                  facing: first.facing,
                  visible: true,
                  finished,
                };
              }

              return {
                point: first.to,
                facing: first.facing,
                visible: !isHiddenSegment(
                  first.originalSegmentIndex,
                  runtime.animation,
                ),
                finished,
              };
            }

            let remaining = timelineMs;

            for (let i = 0; i < runtime.schedule.length; i++) {
              const item = runtime.schedule[i];
              const isLast = i === runtime.schedule.length - 1;

              if (remaining <= item.durationMs || isLast) {
                if (item.kind === "pause") {
                  return {
                    point: item.point,
                    facing: item.facing,
                    visible: true,
                    finished,
                  };
                }

                const t =
                  item.durationMs <= 0
                    ? 1
                    : Math.max(0, Math.min(1, remaining / item.durationMs));

                return {
                  point: lerpPoint(item.from, item.to, t),
                  facing: item.facing,
                  visible: !isHiddenSegment(
                    item.originalSegmentIndex,
                    runtime.animation,
                  ),
                  finished,
                };
              }

              remaining -= item.durationMs;
            }

            const lastItem = runtime.schedule[runtime.schedule.length - 1];
            if (lastItem.kind === "pause") {
              return {
                point: lastItem.point,
                facing: lastItem.facing,
                visible: true,
                finished: true,
              };
            }

            return {
              point: lastItem.to,
              facing: lastItem.facing,
              visible: !isHiddenSegment(
                lastItem.originalSegmentIndex,
                runtime.animation,
              ),
              finished: true,
            };
          };

          const resolveFrameUrl = (
            animation: PolylineAnimation,
            facing: FacingDirection,
            ts: number,
          ): string | null => {
            const frames = getDirectionalFrames(animation, facing);
            if (frames.length === 0) return null;

            const frameMs = Math.max(1, animation.sprite.frameMs);
            const frameIndex = Math.floor(ts / frameMs) % frames.length;
            return frames[frameIndex] ?? frames[0] ?? null;
          };

          esriConfig.apiKey =
            (window as any).__ARCGIS_API_KEY__ ||
            process.env.NEXT_PUBLIC_ARCGIS_API_KEY;

          const map = new EsriMap({
            basemap: mapData.settings.baseMap ?? DEFAULT_BASEMAP,
          });

          const [cx, cy] = mapData.settings.center;
          const centerPoint =
            Math.abs(cx) <= 180 && Math.abs(cy) <= 90
              ? webMercatorUtils.geographicToWebMercator(
                  new Point({
                    x: cx,
                    y: cy,
                    spatialReference: { wkid: 4326 },
                  }),
                )
              : new Point({ x: cx, y: cy, spatialReference: { wkid: 3857 } });
          const query = new URLSearchParams(window.location.search);
          const opening = query.has("location") || query.has("event") ? undefined : mapData.initialPixelExtent;
          trace?.mark("view-create");
          const view: __esri.MapView = new MapView({
            container: mapDiv.current as HTMLDivElement,
            map,
            spatialReference: { wkid: 3857 },
            ...(opening
              ? { extent: new Extent({ ...opening, spatialReference: { wkid: 3857 } }) }
              : { center: centerPoint, zoom: mapData.settings.zoom }),

            ...(mapData.settings.constraints
              ? {
                  constraints: {
                    geometry: new Extent({
                      xmin: mapData.settings.constraints.xmin,
                      ymin: mapData.settings.constraints.ymin,
                      xmax: mapData.settings.constraints.xmax,
                      ymax: mapData.settings.constraints.ymax,
                      spatialReference: { wkid: 3857 },
                    }),
                  },
                }
              : {}),
          });

          viewRef = view;
          MapViewRef.current = view;

          // --- TRACK ACTIVE POPUP SELECTION ---
          let activeSelectedId: string | null = null;

          const popup = view.popup;
          if (popup) {
            // Use modern reactiveUtils instead of popup.watch()
            reactiveUtils.watch(
              () => popup.selectedFeature,
              (feature: any) => {
                activeSelectedId = feature?.attributes?.id ?? null;
              },
            );

            // Disable docking
            popup.dockEnabled = false;
            popup.dockOptions = { breakpoint: false };
          }

          view.ui.move("zoom", "bottom-right");

          const locateWidget = new Locate({ view });
          locateWidget.goToOverride = (view: __esri.MapView, options: any) => {
            options.target.scale = 1500;
            return view.goTo(options.target);
          };
          view.ui.add(locateWidget, "bottom-left");

          const trackWidget = new Track({
            view,
            graphic: new Graphic({
              symbol: {
                type: "simple-marker",
                size: "12px",
                color: "green",
                outline: {
                  color: "#efefef",
                  width: "1.5px",
                },
              },
            }),
            useHeadingEnabled: true,
          });
          view.ui.add(trackWidget, "bottom-left");

          const editingLayer = new GraphicsLayer({ id: "editing" });
          const finalizedLayer = new GraphicsLayer({ id: "finalized" });
          const labelsLayer = new GraphicsLayer({ id: "labels" });
          const eventsLayer = new GraphicsLayer({
            id: "events-layer",
            title: "Campus Events",
            listMode: "show",
          });
          const spriteLayer = new GraphicsLayer({
            id: "sprite-layer",
            title: "Animated Sprites",
            listMode: "hide",
          });

          eventsLayerRef.current = eventsLayer;
          eventsLayerRef.events.dispatchEvent(new Event("change"));
          eventsLayer.graphics.on("change", () => {
            applyMapVisibility(view.zoom);
            eventsLayerRef.events.dispatchEvent(new Event("change"));
          });
          spriteLayerRef.current = spriteLayer;

          const createTileLayer = (url: string | null, visible: boolean): __esri.Layer | null => {
            if (!url) return null;
            const layer = /\/MapServer\/?$/i.test(url)
              ? new TileLayer({ url, id: "campus-tiles", visible })
              : new WebTileLayer({ urlTemplate: url, id: "campus-xyz", visible });
            layer.z = 15;
            return layer;
          };
          let tileUrl = mapData.settings.mapTile;
          let tileDefault = mapData.settings.mapTileVisible;
          let campusTiles = createTileLayer(tileUrl, tileDefault);

          (finalizedLayer as any).z = 30;
          (editingLayer as any).z = 40;
          (spriteLayer as any).z = 65;
          (eventsLayer as any).z = 75;
          (labelsLayer as any).z = 80;

          const createFeatureLayers = () => {
            const layers: any[] = [];
            if (!mapData.settings.featureLayers?.length) return layers;

            mapData.settings.featureLayers.forEach((config, index) => {
              try {
                const fl = new FeatureLayer({
                  url: config.url,
                  index: config.index,
                  outFields: config.outFields || ["*"],
                  popupEnabled: config.popupEnabled !== false,
                  popupTemplate: config.popupTemplate || undefined,
                });
                (fl as any).z = fl.index ?? 0;
                fl.id = `feature:${index}`;
                layers.push(fl);
              } catch (e) {
                console.error("Error creating feature layer", index, e);
              }
            });

            return layers;
          };

          const featureLayers = createFeatureLayers();

          const allLayers = [
            ...(campusTiles ? [campusTiles] : []),
            ...featureLayers,
            finalizedLayer,
            editingLayer,
            eventsLayer,
            spriteLayer,
            labelsLayer,
          ].filter(Boolean);

          map.addMany(allLayers);
          trace?.mark("layers-created");
          resortByZ(map);
          (map.layers as any).on("change", () => resortByZ(map));

          // Replace only the overlay so applying settings keeps the current view and drawings.
          settingsEvents.addEventListener("change", () => {
            const nextUrl = settingsRef.current.mapTile;
            const nextDefault = settingsRef.current.mapTileVisible !== false;
            if (nextUrl === tileUrl) {
              // An unrelated save should preserve a viewer's temporary toggle.
              if (campusTiles && nextDefault !== tileDefault) campusTiles.visible = nextDefault;
              tileDefault = nextDefault;
              return;
            }
            if (campusTiles) {
              map.remove(campusTiles);
              campusTiles.destroy();
            }
            tileUrl = nextUrl;
            tileDefault = nextDefault;
            campusTiles = createTileLayer(tileUrl, tileDefault);
            if (campusTiles) map.add(campusTiles);
          }, { signal: controller.signal });

          const createPolygonLabel = (polyG: any, savedLabelMap: globalThis.Map<string, Label>) => {
            if (polyG.geometry?.type !== "polygon") return null;
            const poly3857 = toViewSR(polyG.geometry) as __esri.Polygon;
            const pt = computeLabelPoint(poly3857);
            const saved = savedLabelMap.get(polyG.attributes?.id);

            const attrs = {
              parentId: polyG.attributes?.id,
              text:
                saved?.attributes.text ?? polyG.attributes?.name ?? "Polygon",
              showAtZoom: saved?.attributes.showAtZoom ?? null,
              hideAtZoom: saved?.attributes.hideAtZoom ?? null,
              fontSize: saved?.attributes.fontSize ?? 12,
              offsetX: saved?.attributes.offsetX ?? 0,
              offsetY: saved?.attributes.offsetY ?? 0,
              rotation: saved?.attributes.rotation ?? 0,
              referenceResolution: saved?.attributes.referenceResolution,
              color: saved?.attributes.color ?? [0, 0, 0, 1],
              haloColor: saved?.attributes.haloColor ?? [255, 255, 255, 1],
              haloSize: saved?.attributes.haloSize ?? 2,
            };

            const labelGraphic = new Graphic({
              geometry: pt,
              symbol: labelSymbol(attrs, view.resolution, view.rotation),
              attributes: attrs,
            });
            labelGraphic.visible = polyG.visible &&
              view.zoom >= (attrs.showAtZoom ?? -Infinity) &&
              view.zoom <= (attrs.hideAtZoom ?? Infinity);
            return labelGraphic;
          };

          const rebuildAllLabelsFromPolygons = (
            savedLabelMap: globalThis.Map<string, Label>,
          ) => {
            labelsLayer.removeAll();
            const labels = finalizedLayer.graphics.toArray()
              .map((graphic: __esri.Graphic) => createPolygonLabel(graphic, savedLabelMap))
              .filter(Boolean);
            labelsLayer.addMany(labels);

            rebuildBuckets(labelsLayer);
            applyMapVisibility(view.zoom);
          };

          const startDynamicSprites = () => {
            spriteLayer.removeAll();

            if (spriteAnimRef.current !== null) {
              window.cancelAnimationFrame(spriteAnimRef.current);
              spriteAnimRef.current = null;
            }

            const runtimes: SpriteRuntime[] = [];

            finalizedLayer.graphics.toArray().forEach((g: any) => {
              if (g.geometry?.type !== "polyline") return;

              const runtime = buildSpriteRuntime(g, spriteLayer);
              if (!runtime) return;

              const initialState = resolveRuntimeState(runtime, 0);
              const sourceVisible = isItemEffectivelyVisibleById(
                runtime.sourceDrawingId,
              );
              runtime.graphic.attributes.runtimeBaseVisible =
                initialState.visible;
              runtime.graphic.geometry = initialState.point;
              runtime.graphic.visible = sourceVisible && initialState.visible;

              const initialUrl = resolveFrameUrl(
                runtime.animation,
                initialState.facing,
                performance.now(),
              );

              if (initialUrl) {
                runtime.graphic.symbol = createSpriteSymbol(
                  initialUrl,
                  runtime.animation,
                );
                runtime.lastUrl = initialUrl;
              }

              runtimes.push(runtime);
            });

            if (runtimes.length === 0) return;

            const animatedRuntimes = runtimes.filter(
              (runtime) => runtime.animation.motion.autoPlay,
            );

            if (animatedRuntimes.length === 0) return;

            let startTs: number | null = null;

            const frame = (ts: number) => {
              if (destroyed) return;
              if (startTs === null) startTs = ts;

              const elapsed = ts - startTs;
              let shouldContinue = false;

              for (const runtime of animatedRuntimes) {
                const state = resolveRuntimeState(runtime, elapsed);
                const sourceVisible = isItemEffectivelyVisibleById(
                  runtime.sourceDrawingId,
                );

                // --- CHECK POPUP STATE ---
                const isSelected = !!(
                  activeSelectedId &&
                  activeSelectedId === runtime.graphic.attributes?.id
                );

                // Update sprite graphic
                runtime.graphic.geometry = state.point;
                runtime.graphic.attributes.runtimeBaseVisible = state.visible;
                runtime.graphic.visible = sourceVisible && state.visible;

                // Update highlight graphic
                runtime.highlightGraphic.geometry = state.point;
                runtime.highlightGraphic.attributes.runtimeBaseVisible =
                  state.visible && isSelected;
                runtime.highlightGraphic.visible =
                  sourceVisible && state.visible && isSelected;

                const nextUrl = resolveFrameUrl(
                  runtime.animation,
                  state.facing,
                  ts,
                );

                if (nextUrl && nextUrl !== runtime.lastUrl) {
                  runtime.graphic.symbol = createSpriteSymbol(
                    nextUrl,
                    runtime.animation,
                  );
                  runtime.lastUrl = nextUrl;
                }

                if (
                  runtime.animation.motion.loop ||
                  elapsed + runtime.cycleOffsetMs < runtime.cycleDurationMs
                ) {
                  shouldContinue = true;
                }
              }

              if (shouldContinue) {
                spriteAnimRef.current = window.requestAnimationFrame(frame);
              } else {
                spriteAnimRef.current = null;
              }
            };

            spriteAnimRef.current = window.requestAnimationFrame(frame);
          };

          const data = {
            polygons: mapData.polygons || [],
            labels: mapData.labels || [],
            events: mapData.events || [],
          };
          const savedLabelMap = new globalThis.Map<string, Label>();
          for (const label of data.labels) {
            if (label?.attributes?.parentId) savedLabelMap.set(label.attributes.parentId, label);
          }
          let savedGraphicsReady = false;
          const hydrateDrawings = async () => {
            await hydrateGraphics(data.polygons, (p) => {
              try {
                let rawGeom: __esri.Geometry;

                if (p.geometry.type === "polyline") {
                  rawGeom = Polyline.fromJSON(p.geometry as any);
                } else if (p.geometry.type === "polygon") {
                  rawGeom = Polygon.fromJSON(p.geometry as any);
                } else {
                  rawGeom = new Point({
                    x: p.geometry.x,
                    y: p.geometry.y,
                    spatialReference: p.geometry.spatialReference,
                  });
                }

                const projectedGeom = toViewSR(rawGeom) as __esri.Geometry;

                const attributes =
                  p.geometry.type === "polyline"
                    ? {
                        ...p.attributes,
                        animation:
                          p.attributes?.animation != null
                            ? normalizePolylineAnimation(p.attributes.animation)
                            : p.attributes?.animation,
                      }
                    : p.attributes;

                const graphic = new Graphic({
                  geometry: projectedGeom,
                  symbol: p.symbol,
                  attributes,
                  popupTemplate: {
                    title: p.attributes.name,
                    content: p.attributes.description,
                  },
                });

                graphic.visible = isGraphicEffectivelyVisible(graphic);
                return graphic;
              } catch (e) {
                console.error("Failed to load drawing:", p, e);
                return null;
              }
            }, (batch) => {
              finalizedLayer.addMany(batch);
              const labels = batch.map(graphic => createPolygonLabel(graphic, savedLabelMap)).filter(Boolean);
              labelsLayer.addMany(labels);
              // Sidebar items become available along with each graphic batch.
              finalizedLayerRef.events.dispatchEvent(new Event("change"));
            }, controller.signal);
            trace?.mark("polygons-loaded");
            // Diagnostic only: drawing never gates the basemap or save readiness.
            void view.whenLayerView(finalizedLayer).then(async (layerView) => {
              await reactiveUtils.whenOnce(() => !layerView.updating, { signal: controller.signal });
              if (!destroyed) trace?.mark("polygons-rendered");
            }).catch(() => {});
            rebuildBuckets(labelsLayer);
            trace?.mark("labels-loaded");
          };

          const savedEventIds = new Set<string>();
          const hydrateEvents = async () => {
            await hydrateGraphics(data.events, (ev) => {
              try {
                if (ev.attributes.id && savedEventIds.has(ev.attributes.id)) return null;
                const srcPt = new Point({
                  x: ev.geometry.x,
                  y: ev.geometry.y,
                  spatialReference: {
                    wkid: 4326,
                  },
                });

                const pt3857 = toViewSR(srcPt) as __esri.Point;

                const ce: CampusEvent = {
                  id: ev.attributes.id || `evt-${Date.now()}`,
                  event_name: ev.attributes.event_name || "Event",
                  description: ev.attributes.description ?? undefined,
                  date: ev.attributes.date ?? undefined,
                  startAt: ev.attributes.startAt ?? undefined,
                  endAt: ev.attributes.endAt ?? undefined,
                  locationTag:
                    (ev.attributes.fullLocationTag ||
                      ev.attributes.location_at) ??
                    undefined,
                  location: ev.attributes.location ?? undefined,
                  location_at: ev.attributes.location_at ?? undefined,
                  names: ev.attributes.names ?? undefined,
                  original: ev.attributes.original ?? undefined,
                  geometry: { x: pt3857.x, y: pt3857.y, wkid: 3857 },
                  fromUser: ev.attributes.fromUser ?? false,
                  iconSize: ev.attributes.iconSize ?? 36,
                  iconUrl: ev.attributes.iconUrl ?? "/icons/event-pin.png",
                  poster_url: ev.attributes.poster_url ?? undefined,
              };

              savedEventIds.add(ce.id);
              return toEventGraphic(Graphic, ce);
            } catch (e) {
              console.error("Failed to load event:", ev, e);
              return null;
            }
          }, (batch) => {
            eventsLayer.addMany(batch);
            eventsLayerRef.events.dispatchEvent(new Event("change"));
          }, controller.signal);
          trace?.mark("events-loaded");
          };
          finalizedLayerRef.events.dispatchEvent(new Event("change"));

          editingLayerRef.current = editingLayer;
          setFinalizedLayer(finalizedLayer);
          setLabelsLayer(labelsLayer);
          GraphicRef.current = Graphic;

          for (const ev of eventsStore.items) {
            let finalEv = ev;

            try {
              if (ev.geometry.wkid === 4326) {
                const pt = new Point({
                  x: ev.geometry.x,
                  y: ev.geometry.y,
                  spatialReference: { wkid: 4326 },
                });

                const proj = toViewSR(pt) as __esri.Point;
                finalEv = {
                  ...ev,
                  geometry: { x: proj.x, y: proj.y, wkid: 3857 },
                };
              }

              if (!eventsLayer.graphics.some((g: __esri.Graphic) => g.attributes?.id === ev.id)) {
                savedEventIds.add(ev.id);
                eventsLayer.add(toEventGraphic(Graphic, finalEv));
              }
            } catch (e) {
              console.error("Error loading store event", e);
            }
          }

          const onEventAdded = (e: Event) => {
            const custom = e as CustomEvent<CampusEvent>;
            const ev = custom.detail;
            if (!ev) return;
            if (savedEventIds.has(ev.id)) return;

            try {
              let finalEv = ev;

              if (ev.geometry.wkid === 4326) {
                const pt = new Point({
                  x: ev.geometry.x,
                  y: ev.geometry.y,
                  spatialReference: { wkid: 4326 },
                });

                const proj = toViewSR(pt) as __esri.Point;
                finalEv = {
                  ...ev,
                  geometry: { x: proj.x, y: proj.y, wkid: 3857 },
                };
              }

              eventsLayer.add(toEventGraphic(Graphic, finalEv));
              savedEventIds.add(ev.id);
            } catch (err) {
              console.error("Error adding dynamic event to map:", err);
            }
          };

          eventsStore.events.addEventListener("added", onEventAdded);
          storeListenerRef.current = onEventAdded;

          view.watch(["resolution", "rotation"], () => {
            applyMapVisibility(view.zoom);
            if (finalizedLayerRef.beforeSketch) {
              editingLayer.graphics.forEach((g: __esri.Graphic) => {
                if (g.symbol?.type === "text" && g.attributes?.referenceResolution) {
                  g.symbol = labelSymbol(g.attributes, view.resolution, view.rotation);
                }
              });
            }
          });

          finalizedLayer.graphics.on("change", () => {
            // Initial batches create their own labels; full rebuilds are for edits.
            if (!savedGraphicsReady || finalizedLayerRef.beforeSketch) return;
            const savedLabelMap2 = new globalThis.Map<string, Label>();

            labelsLayer.graphics.toArray().forEach((lbl: any) => {
              const att = lbl.attributes;
              if (att?.parentId) {
                savedLabelMap2.set(att.parentId, {
                  attributes: att,
                  geometry: {
                    type: "point",
                    x: lbl.geometry.x,
                    y: lbl.geometry.y,
                    spatialReference: { wkid: 3857, latestWkid: 3857 },
                  },
                } as Label);
              }
            });

            rebuildAllLabelsFromPolygons(savedLabelMap2);
            startDynamicSprites();
            applyMapVisibility(view.zoom);
          });
          // Reveal the configured basemap at SDK readiness. Operational layers,
          // saved graphics and live feeds continue independently on this view.
          view.when(() => {
            if (destroyed) return;
            trace?.mark("view-ready");
            // Observe basemap drawing independently of operational layers.
            Promise.allSettled(map.basemap.baseLayers.toArray().map((layer: __esri.Layer) => view.whenLayerView(layer)))
              .then(async (results) => {
                const layerViews = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
                await reactiveUtils.whenOnce(() => layerViews.every(layerView => !layerView.updating), { signal: controller.signal });
                if (!destroyed) trace?.mark("first-basemap-render");
              }).catch(() => {});
            applyMapVisibility(view.zoom);
            setViewReady(true);
            callbacks.current.onInitialReady?.();
            void Promise.all([hydrateDrawings(), hydrateEvents()]).then(() => {
              if (destroyed) return;
              savedGraphicsReady = true;
              setDrawingsReady(true);
              applyMapVisibility(view.zoom);
              startDynamicSprites();
              trace?.mark("saved-data-ready");
              callbacks.current.onSavedDataReady?.();
            }).catch(reportError);
          }).catch(reportError);
          } catch (error) {
            reportError(error);
          }
        },
        reportError,
      );
    };

    if ((window as any).require) {
      startArcGIS();
    } else {
      let tries = 0;

      pollId = window.setInterval(() => {
        if (destroyed) {
          if (pollId !== null) {
            window.clearInterval(pollId);
            pollId = null;
          }
          return;
        }

        if ((window as any).require) {
          if (pollId !== null) {
            window.clearInterval(pollId);
            pollId = null;
          }
          startArcGIS();
        } else if (tries++ > 200) {
          if (pollId !== null) {
            window.clearInterval(pollId);
            pollId = null;
          }
          reportError(new Error("ArcGIS AMD loader not available after waiting."));
        }
      }, 100) as unknown as number;
    }

    return () => {
      destroyed = true;
      controller.abort();

      if (pollId !== null) {
        window.clearInterval(pollId);
        pollId = null;
      }

      if (spriteAnimRef.current !== null) {
        window.cancelAnimationFrame(spriteAnimRef.current);
        spriteAnimRef.current = null;
      }

      if (storeListenerRef.current) {
        eventsStore.events.removeEventListener(
          "added",
          storeListenerRef.current,
        );
        storeListenerRef.current = null;
      }

      if (viewRef) {
        viewRef.destroy();
        viewRef = null;
        MapViewRef.current = null as any;
        eventsLayerRef.current = null as any;
        spriteLayerRef.current = null as any;
        GraphicRef.current = null as any;
        editingLayerRef.current = null;
        setFinalizedLayer(null);
        setLabelsLayer(null);
        setViewReady(false);
      }
    };
  }, [mapData]);

  const toggleCalendar = () => {
    setActiveOverlay((cur) => (cur === "calendar" ? null : "calendar"));
  };

  const toggleTurn = () => {
    setActiveOverlay((cur) => (cur === "turn" ? null : "turn"));
  };

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <PopupSharing viewReady={viewReady} />
      <Suspense fallback={null}>
        <MapLocationTarget
          drawings={polygons}
          viewReady={viewReady}
          drawingsReady={drawingsReady}
          onDestinationChange={setDefaultDestinationId}
        />
      </Suspense>
      <div
        ref={mapDiv}
        className={styles.mapView}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
        }}
      />

      {viewReady && (
        <DynamicEventLoader eventSources={liveApiSources} loadTrace={loadTrace} />
      )}

      {viewReady && <MapCommunity
        title={title}
        isPrivate={isPrivate}
        drawingsReady={drawingsReady}
        builder={builder}
        panel={activeOverlay === "account" || activeOverlay === "pixels" ? activeOverlay : null}
        open={setActiveOverlay}
      />}

      <div style={dockWrap}>
        {icons.calendar && <button
          type="button"
          aria-label="Calendar filters"
          title="Calendar filters"
          aria-pressed={activeOverlay === "calendar"}
          onClick={toggleCalendar}
          style={{
            ...launcherBase,
            ...(activeOverlay === "calendar" ? launcherActive : null),
          }}
        >
          📅
        </button>}

        {icons.directions && <button
          type="button"
          aria-label="Turn-by-turn directions"
          title="Turn-by-turn directions"
          aria-pressed={activeOverlay === "turn"}
          onClick={toggleTurn}
          style={{
            ...launcherBase,
            ...(activeOverlay === "turn" ? launcherActive : null),
          }}
        >
          🧭
        </button>}
      </div>

      {icons.calendar && <EventCalendarOverlay
        expanded={activeOverlay === "calendar"}
        onClose={() => setActiveOverlay(null)}
      />}

      {icons.directions && <div
        style={{
          ...turnWrap,
          display: activeOverlay === "turn" ? "block" : "none",
          pointerEvents: activeOverlay === "turn" ? "auto" : "none",
        }}
      >
        <TurnByTurnOverlay viewReady={viewReady} expanded={activeOverlay === "turn"} defaultDestinationId={defaultDestinationId} />
        <div style={{ position: "absolute", top: 5, right: 5, zIndex: 9999 }}>
          <button
            onClick={() => setActiveOverlay(null)}
            style={closeTurnBtn}
            title="Close"
          >
            ⤫
          </button>
        </div>
      </div>}
    </div>
  );
}

/* ───────── Styles ───────── */

const dockWrap: CSSProperties = {
  gap: 11,
  position: "absolute",
  top: 5,
  left: 5,
  zIndex: 2000,
  pointerEvents: "auto",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
};

const launcherBase: CSSProperties = {
  width: 44,
  height: 44,
  borderRadius: "50%",
  border: "4px solid #000000ff",
  background: "white",
  boxShadow: "0 6px 16px rgba(0,0,0,0.18)",
  cursor: "pointer",
  fontSize: 20,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const launcherActive: CSSProperties = {
  borderColor: "#2775ff",
  boxShadow: "0 0 0 3px rgba(39,117,255,0.25), 0 8px 22px rgba(0,0,0,0.22)",
};

const turnWrap: CSSProperties = {
  position: "absolute",
  top: 5,
  left: 55,
  zIndex: 1000,
  pointerEvents: "auto",
};

const closeTurnBtn: CSSProperties = {
  border: "none",
  background: "#fff",
  borderRadius: 8,
  cursor: "pointer",
  padding: "4px 8px",
  fontWeight: 700,
};
