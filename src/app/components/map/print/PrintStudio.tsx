"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Dialog } from "@mui/material";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import RestartAlt from "@mui/icons-material/RestartAlt";
import type { PixelBoard } from "@/app/types/pixelGrid";
import { trackPixelLossDownload } from "@/app/helper/pixelLossAnalytics";
import { drawPreview, exportMap, mapFilename, printError, renderMap, type MapPlate } from "../exportMap";
import { snapshot } from "./source";
import { aspects, autoLevel, defaultDesign, defaultLayout, layerNames, MAX_LEVEL, MAX_TILES, midpoint, pageFor, pan, WORLD,
  tileLevel, tileRange, type Aspect, type Coverage, type Design, type LayerName, type Layout } from "./geometry";
import type { TextItem } from "./sheet";
import DesignTools from "./DesignTools";
import s from "./PrintStudio.module.css";

type Props = { view: __esri.MapView; board: PixelBoard; title: string; close: () => void };
type Result = { url: string; missing: number; total: number };
const layerKeys = Object.keys(layerNames) as LayerName[];
const clampZoom = (value: number) => Math.max(-2, Math.min(8, Math.round(value * 100) / 100));
const message = (error: unknown) => error instanceof Error ? error.message : "Unable to render map. Try again.";
const tileCount = (n: number) => n.toLocaleString("en-US") + (n === 1 ? " tile" : " tiles");

export default function PrintStudio({ view, board, title, close }: Props) {
  const [source] = useState(() => snapshot(view, board));
  const [layout, setLayout] = useState(() => defaultLayout(source));
  const [design, setDesign] = useState(defaultDesign);
  const [tab, setTab] = useState("Layout");
  const [plate, setPlate] = useState<MapPlate>();
  const [previewing, setPreviewing] = useState(true);
  const [previewError, setPreviewError] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Result>();
  const [progress, setProgress] = useState<{ text: string; fraction: number }>();
  const [exportError, setExportError] = useState("");
  const job = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const boxes = useRef<ReturnType<typeof drawPreview>>([]);
  const grab = useRef<{ x: number; y: number; key?: TextItem; layout: Layout; design: Design } | null>(null);
  const preview = useMemo(() => pageFor(source, layout, design.frame, true), [source, layout, design.frame]);
  const page = pageFor(source, layout, design.frame);
  const level = tileLevel(page, layout.level);
  const tiled = !!source.template && layout.layers.tiles;
  const count = tiled ? tileRange(page, level).count : 0;
  const problem = printError(page, tiled ? level : null);
  const busy = !!progress;
  const issue = problem || exportError || (result ? "" : previewError);
  const fit = (coverage: Coverage) => {
    const extent = source.extents[coverage] ?? source.extents.whole;
    patch({ center: midpoint(extent), coverage, zoom: 0 });
  };
  const invalidate = () => { setResult(undefined); setExportError(""); };
  function patch(changes: Partial<Layout>) {
    if (busy) return;
    invalidate();
    setLayout(current => ({ ...current, ...changes }));
  }
  function edit(changes: Partial<Design>) {
    if (busy) return;
    invalidate();
    setDesign(current => ({ ...current, ...changes }));
  }

  // Re-render the geographic layers after gestures settle. Moving lettering
  // and changing ink are synchronous and never request tiles.
  useEffect(() => {
    const controller = new AbortController();
    setPreviewing(true);
    setPreviewError("");
    const timer = window.setTimeout(async () => {
      try {
        const next = await renderMap(source, layout, preview, true, controller.signal, () => {});
        if (!controller.signal.aborted) setPlate(next);
      } catch (error) {
        if (!controller.signal.aborted) setPreviewError(message(error));
      } finally {
        if (!controller.signal.aborted) setPreviewing(false);
      }
    }, 240);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [layout, preview, source, retry]);

  useEffect(() => {
    const sheet = canvas.current;
    if (!sheet) return;
    boxes.current = drawPreview(sheet, preview, design, plate);
    if (!result) return;
    // Show the finished print including resolution-specific basemap labels.
    const proof = new Image();
    proof.onload = () => sheet.getContext("2d")?.drawImage(proof, 0, 0, sheet.width, sheet.height);
    proof.src = result.url;
    return () => { proof.onload = null; };
  }, [preview, design, plate, result]);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url); }, [result]);

  async function prepare() {
    if (job.current || problem) return;
    const controller = new AbortController();
    job.current = controller;
    setExportError("");
    setProgress({ text: "Preparing layers", fraction: 0 });
    try {
      const image = await exportMap(source, layout, design, controller.signal, (text, fraction) => {
        if (!controller.signal.aborted) setProgress({ text, fraction });
      });
      if (!controller.signal.aborted) setResult({ url: URL.createObjectURL(image.blob),
        missing: image.missing, total: image.total });
    } catch (error) {
      if (!controller.signal.aborted) setExportError(message(error));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setProgress(undefined);
      }
    }
  }

  function position(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width * preview.width,
      y: (event.clientY - rect.top) / rect.height * preview.height };
  }
  function dragStart(event: PointerEvent<HTMLCanvasElement>) {
    if (busy || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { x, y } = position(event);
    const hit = boxes.current.find(box =>
      Math.abs(x - box.x) <= box.w / 2 + 10 && Math.abs(y - box.y) <= box.h / 2 + 10);
    grab.current = { x, y, layout, design, key: hit?.key };
  }
  function drag(event: PointerEvent<HTMLCanvasElement>) {
    const start = grab.current;
    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const next = position(event);
    const dx = next.x - start.x, dy = next.y - start.y;
    if (start.key) {
      const p = start.design[start.key];
      edit({ [start.key]: { x: Math.min(1, Math.max(0, p.x + dx / preview.mapWidth)),
        y: Math.min(1, Math.max(0, p.y + dy / preview.mapHeight)) } });
    } else {
      patch({ center: pan({ ...preview, center: start.layout.center }, [dx, dy]) });
    }
  }

  const zoom = (by: number) => patch({ zoom: clampZoom(layout.zoom + by) });
  const automatic = autoLevel(page);
  const finest = autoLevel(page, true);
  const possible = Array.from({ length: finest + 1 }, (_, i) => i).filter(z => z >= automatic - 3);
  const paperSize = (n: number) => +(n / layout.dpi).toFixed(2);
  const empty = result && result.total && result.missing === result.total;
  return (
    <Dialog open onClose={close} aria-labelledby="export-heading" maxWidth={false} sx={{ zIndex: 2100 }}
      slotProps={{ paper: { className: s.studio } }}>
      <header className={s.header}>
        <h2 id="export-heading">Export map</h2><span>{title}</span>
        <button type="button" aria-label="Close export" onClick={close}><CloseRounded /></button>
      </header>
      <div className={s.workspace}>
        <main className={s.stage}>
          <div className={s.sheetArea}>
            <canvas ref={canvas} className={s.sheet} tabIndex={0} aria-label="Print preview. Drag to reposition or use the arrow keys."
              onPointerDown={dragStart} onPointerMove={drag} onLostPointerCapture={() => { grab.current = null; }}
              onKeyDown={event => {
                const delta = { ArrowLeft: [-30, 0], ArrowRight: [30, 0], ArrowUp: [0, -30], ArrowDown: [0, 30] }[event.key];
                if (delta) { event.preventDefault(); patch({ center: pan(preview, [delta[0], delta[1]]) }); }
              }} />
            {previewing && <span className={s.status} role="status">Rendering preview…</span>}
          </div>
          <div className={s.zoom}>
            <button type="button" aria-label="Zoom out on print" onClick={() => zoom(-.25)} disabled={busy}>−</button>
            <input aria-label="Print zoom" type="range" min={-2} max={8} step={.05} value={layout.zoom}
              disabled={busy} onChange={e => patch({ zoom: Number(e.target.value) })} />
            <button type="button" aria-label="Zoom in on print" onClick={() => zoom(.25)} disabled={busy}>+</button>
            <output>{Math.round(100 * 2 ** layout.zoom)}%</output>
            <button type="button" title="Reset placement" aria-label="Reset placement" disabled={busy}
              onClick={() => fit(layout.coverage)}><RestartAlt fontSize="small" /></button>
          </div>
        </main>
        <aside className={s.tools}>
          <div className={s.tabs}>
            {["Layout", "Layers", "Design"].map(name =>
              <button type="button" aria-pressed={name === tab} key={name} onClick={() => setTab(name)}>{name}</button>)}
          </div>
          <fieldset className={s.controls} key={tab} disabled={busy}>
            {tab === "Layout" && <>
              <h3>Map area</h3>
              <div className={s.options}>
                {(["whole", "art", "view"] as Coverage[]).map(k =>
                  <button type="button" key={k} disabled={!source.extents[k]} aria-pressed={layout.coverage === k}
                    onClick={() => fit(k)}>{{ whole: "Whole map", art: "Artwork", view: "Current view" }[k]}</button>)}
              </div>
              <p>Drag the map to position it. Use the slider to adjust the zoom.</p>
              <label className={s.field}>Aspect ratio
                <select value={layout.aspect} onChange={e => patch({ aspect: e.target.value as Aspect })}>
                  {Object.entries(aspects).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              {layout.aspect !== "square" && <div className={s.options}>
                {[false, true].map(p => <button type="button" key={String(p)} onClick={() => patch({ portrait: p })}
                  aria-pressed={layout.portrait === p}>{p ? "Portrait" : "Landscape"}</button>)}
              </div>}
              <div className={s.pair}>
                <label className={s.field}>Long edge
                  <select value={layout.inches} onChange={e => patch({ inches: +e.target.value })}>
                    {[4, 6, 7, 8, 10, 11, 11.69, 12, 16, 18, 20, 24, 36].map(n => <option key={n} value={n}>{n} in</option>)}
                  </select>
                </label>
                <label className={s.field}>Resolution
                  <select value={layout.dpi} onChange={e => patch({ dpi: +e.target.value })}>
                    {[96, 150, 200, 300, 450, 600].map(d => <option key={d} value={d}>{d} DPI</option>)}
                  </select>
                </label>
              </div>
              <p>Print size · {paperSize(page.width)} × {paperSize(page.height)} in</p>
              {tiled && <button type="button" className={s.tileInfo} onClick={() => setTab("Layers")}>
                <span>Tile detail · {layout.level === null ? "Auto " : layout.level === "finest" ? "Finest " : ""}L{level}</span>
                <span>{tileCount(count)} ›</span>
              </button>}
            </>}
            {tab === "Layers" && <>
              <h3>Include in print</h3>
              <div className={s.layers}>
                {layerKeys.filter(k => source.available[k]).map(k =>
                  <label key={k}><input type="checkbox" checked={layout.layers[k]}
                    onChange={e => patch({ layers: { ...layout.layers, [k]: e.target.checked } })} />{layerNames[k]}</label>)}
              </div>
              {tiled && <>
                <label className={s.field}>Tile detail
                  <select value={layout.level ?? "auto"} onChange={e => {
                    const value = e.target.value;
                    patch({ level: value === "auto" ? null : value === "finest" ? value : +value });
                  }}>
                    <option value="auto">Auto · Level {automatic}</option>
                    <option value="finest">Finest · Level {finest}</option>
                    {typeof layout.level === "number" && !possible.includes(layout.level) && <option value={layout.level}>Level {layout.level}</option>}
                    {possible.map(z => <option key={z} value={z}>Level {z} · {tileCount(tileRange(page, z).count)}</option>)}
                  </select>
                </label>
                <p>Auto matches the print resolution. Finest uses the highest level that fits within {MAX_TILES.toLocaleString("en-US")} tiles.
                  Zoom in to reach level {MAX_LEVEL} where available.</p>
                <p>Print requests {tileCount(count)} at level {level}.
                  {page.resolution < WORLD / (256 * 2 ** level)
                    ? " This enlarges the source tiles. Pixel art and labels stay sharp."
                    : " The preview may use a lower level until you create the PNG."}</p>
              </>}
              <p>Only this print changes. The live map and saved settings stay as they are.</p>
            </>}
            {tab === "Design" && <DesignTools design={design} edit={edit} />}
          </fieldset>
        </aside>
      </div>
      <footer className={s.footer}>
        <div className={s.summary} aria-live="polite">
          {progress ? <><strong>{progress.text}</strong><progress max={1} value={progress.fraction} /></> :
            issue ? <span role="alert">{issue} {previewError && !problem && <button type="button" className={s.link}
              onClick={() => setRetry(n => n + 1)}>Retry</button>}</span> :
              <><strong>{page.width.toLocaleString("en-US")} × {page.height.toLocaleString("en-US")} px</strong>
                <span>{empty ? "No tiles found. Check coverage or choose another level." :
                  result?.missing ? tileCount(result.missing) + " outside coverage" : "PNG · " + layout.dpi + " DPI"}</span>
                {result && <a className={s.link} href={result.url} target="_blank" rel="noopener noreferrer">View full size ↗</a>}</>}
        </div>
        {progress ? <button type="button" className={s.action} onClick={() => job.current?.abort()}>Cancel</button> :
          result ? <a href={result.url} onClick={trackPixelLossDownload} className={s.action}
            download={mapFilename((title || "map") + "-" + layout.coverage +
              (design.frame === "none" ? "" : "-" + design.frame), layout.dpi)}>
            <DownloadRounded fontSize="small" />Download PNG</a> :
            <button type="button" className={s.action} disabled={!!problem || previewing || !Object.values(layout.layers).some(Boolean)}
              onClick={prepare}>Create PNG</button>}
      </footer>
    </Dialog>
  );
}
