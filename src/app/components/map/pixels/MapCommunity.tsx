"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import SearchIcon from "@mui/icons-material/Search";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import BackspaceOutlinedIcon from "@mui/icons-material/BackspaceOutlined";
import CloseIcon from "@mui/icons-material/Close";
import CheckIcon from "@mui/icons-material/Check";
import {
  contains, cooldownSecondsFor, MAX_VERTICES, pickCell, polygonVertices, sameBoundary,
  type PixelArea, type XY,
} from "@/app/types/pixelGrid";
import { finalizedLayerRef, settingsEvents } from "../arcgisRefs";
import { usePublishAreas } from "@/app/context/MapContext";
import { requestDrawingCreation } from "../categories/drawingCreationStore";
import { isGraphicEffectivelyVisible, revealDrawing, setCanvasLabels, subscribeVisibility } from "../categories/categoryVisibility";
import { zoomToArea, useFinalizedDrawings } from "../sidebar/useMapDrawings";
import { normalizeSearchText } from "@/app/helper/searchLocation";
import MapActions from "../MapActions";
import AreaForm from "./AreaForm";
import MapAccount from "./MapAccount";
import PixelCanvas from "./PixelCanvas";
import { usePixelBoard } from "./usePixelBoard";
import { EVENT_COLORS, eventDate, phaseAt, WHITE, type Allowance, type PixelEvent } from "@/app/types/pixelEvent";
import EventBanner from "./EventBanner";
import EventManager, { type Archive } from "./EventManager";
import styles from "./MapCommunity.module.css";

export type CommunityPanel = "account" | "pixels" | null;
type Props = {
  title: string;
  isPrivate: boolean;
  drawingsReady: boolean;
  panel: CommunityPanel;
  open: (panel: CommunityPanel) => void;
  builder: boolean;
};
const colors = [
  "#e33437", "#ff831e", "#ffd237", "#31b870", "#08857b", "#28b8de",
  "#2262ce", "#784ac7", "#e45ba0", "#93552e", "#ffffff", "#192536",
];

function cooldownLabel(area: PixelArea) {
  const seconds = cooldownSecondsFor(area);
  return seconds ? seconds + " sec cooldown" : "Cooldown off";
}

function PixelBalance({ event, allowance, offset, guest }: {
  event: PixelEvent; allowance?: Allowance; offset: number; guest: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const pending = allowance?.refills.filter(t => t > now + offset) ?? [];
  const first = pending[0];
  useEffect(() => {
    if (!first) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, first - Date.now() - offset + 5));
    return () => window.clearTimeout(timer);
  }, [first, offset]);
  return <div className={styles.allowance}>
    <strong>{event.limit - pending.length} / {event.limit} pixels ready</strong>
    <span>{guest && "Guest · "}{event.seconds}s refill · All roofs</span>
  </div>;
}

function PlaceButton({ nextAt, offset, disabled, erasing, overwrite, place, showReady }: {
  nextAt: number; offset: number; disabled: boolean; erasing: boolean; overwrite: boolean; place: () => void;
  showReady: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((nextAt - now - offset) / 1000));
  const waiting = remaining > 0;
  useEffect(() => {
    setNow(Date.now());
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting, nextAt]);
  const clock = [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60]
    .map(n => String(n).padStart(2, "0")).slice(remaining >= 3600 ? 0 : 1).join(":");
  return (
    <>
      {(waiting || showReady) && <div className={styles.timer}>
        {waiting ? <>Next pixel in <b>{clock}</b> · {new Date(nextAt).toLocaleTimeString()}</>
          : erasing ? "Ready to erase" : "Ready to paint"}
      </div>}
      <button className={styles.primary} data-erase={erasing} disabled={waiting || disabled} onClick={place}>
        {erasing ? "Remove pixel" : overwrite ? "Replace pixel" : "Place pixel"}
      </button>
    </>
  );
}

export default function MapCommunity({ panel, open, builder, title, isPrivate, drawingsReady }: Props) {
  const painting = panel === "pixels";
  const { board, error, user, pending, clockOffset, load, change, onRevision } = usePixelBoard(painting);
  const [screen, setScreen] = useState<"paint" | "areas" | "draw" | "edit">("paint");
  const [sketching, setSketching] = useState(!!finalizedLayerRef.beforeSketch);
  const [areaId, setAreaId] = useState("");
  const [editingId, setEditingId] = useState("");
  const [polygonId, setPolygonId] = useState("");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true });
  }, [searchOpen]);
  const [preview, setPreview] = useState<Pick<PixelArea, "label" | "borderWidth"> | null>(null);
  const publish = usePublishAreas();
  const drawings = useFinalizedDrawings();
  const [, redraw] = useState(0);
  useEffect(() => subscribeVisibility(() => redraw(n => n + 1)), []);
  useEffect(() => { publish(board?.areas ?? []); }, [board?.areas, publish]);
  useEffect(() => () => { publish([]); setCanvasLabels([]); }, [publish]);
  const [vertices, setVertices] = useState<XY[]>([]);
  // Session changes reload the board. Keep the selected cell across sign-in,
  // but never submit it against a grid that the owner has since changed.
  const [selection, setSelection] = useState<{ point: XY; version: number } | null>(null);
  const [color, setColor] = useState(colors[0]);
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState("");
  const [resume, setResume] = useState(false);
  const owner = builder && board?.canManage;
  const [archive, setArchive] = useState<Archive | null>(null);
  const event = board?.event;
  const guest = !user && !isPrivate && board?.allowGuests === true;
  const phase = board && event ? phaseAt(event, board.serverTime) : null;
  const live = phase !== "waiting" && phase !== "closed";
  const palette = event ? phase === "white" ? [WHITE] : EVENT_COLORS : colors;
  const ink = event && !palette.includes(color) ? phase === "white" ? WHITE : EVENT_COLORS[2] : color;
  const canErase = event ? owner : !guest;
  const snapshot = event && owner && painting && screen === "areas" ? archive : null;
  const paint = snapshot?.paint ?? board?.paint;
  const drawing = screen === "draw";
  const areas = board?.areas ?? [];
  const linked = useMemo(() => new Map(drawings.filter(g => g.geometry?.type === "polygon")
    .map(g => [g.attributes?.id, g])), [drawings]);
  const editing = areas.find(a => a.id === editingId) ?? areas.find(a => !!polygonId && a.polygonId === polygonId);
  const sourceId = polygonId || editing?.polygonId;
  const source = sourceId ? linked.get(sourceId) : undefined;
  const ring = sourceId ? polygonVertices(source?.geometry) ?? [] : editing?.vertices ?? vertices;
  const matches = (a: PixelArea) => normalizeSearchText([a.name, a.label?.text,
    a.polygonId && linked.get(a.polygonId)?.attributes?.name].filter(Boolean).join(" ")).includes(normalizeSearchText(search));
  const available = areas.filter(a => !a.needsSync && (!a.polygonId ||
    sameBoundary(a.vertices, polygonVertices(linked.get(a.polygonId)?.geometry))));
  const unlocked = available.filter(a => !a.locked);
  const active = unlocked.find(a => a.id === areaId) ?? unlocked[0];
  const visible = available.filter(a => isGraphicEffectivelyVisible(a.polygonId
    ? linked.get(a.polygonId) : { attributes: { id: "pixel:" + a.id } }));
  const previewing = painting && screen === "edit" && preview;
  const display = visible.filter(a => !previewing || a.id !== editing?.id);
  if (previewing && ring.length) {
    // A changed bounding box has a different grid origin. Never draw old
    // cell indices on the new outline before the owner confirms the resize.
    const id = editing && sameBoundary(editing.vertices, ring) ? editing.id : "preview";
    display.push({ id, name: editing?.name ?? "", polygonId: sourceId,
      vertices: ring, pixelSize: editing?.pixelSize ?? 5, cooldownSeconds: 0, ...preview });
  }
  const canvasIds = display.flatMap(a => a.polygonId ? [a.polygonId] : []);
  useEffect(() => { setCanvasLabels(sketching ? [] : canvasIds); });
  const point = selection && selection.version === board?.configVersion &&
    active?.id === areaId && visible.includes(active) ? selection.point : null;
  const cell = point && active ? pickCell(active, point) : null;
  const currentColor = active && cell ? paint?.[active.id]?.[cell.key] : undefined;

  useEffect(() => {
    const sync = () => setSketching(!!finalizedLayerRef.beforeSketch);
    settingsEvents.addEventListener("sketch-mode", sync);
    return () => settingsEvents.removeEventListener("sketch-mode", sync);
  }, []);
  useEffect(() => {
    if (!builder) return;
    const manage = (request: Event) => {
      if (finalizedLayerRef.beforeSketch) return;
      const detail = (request as CustomEvent<{ polygonId?: string; areaId?: string }>).detail;
      setScreen(!event && (detail?.polygonId || detail?.areaId) ? "edit" : "areas");
      setArchive(null);
      setPolygonId(detail?.polygonId ?? "");
      setEditingId(detail?.areaId ?? "");
      setSearch("");
      setVertices([]);
      setMessage("");
      open("pixels");
      void load();
    };
    settingsEvents.addEventListener("edit-pixel-areas", manage);
    return () => settingsEvents.removeEventListener("edit-pixel-areas", manage);
  }, [builder, open, load, event]);
  useEffect(() => {
    if (!builder || sketching) return;
    settingsEvents.dispatchEvent(new CustomEvent("pixel-editor-ready", { detail: true }));
    return () => {
      settingsEvents.dispatchEvent(new CustomEvent("pixel-editor-ready", { detail: false }));
    };
  }, [builder, sketching]);
  const canManage = board?.canManage;
  useEffect(() => {
    if (canManage === false) setScreen("paint");
  }, [canManage]);
  useEffect(() => {
    if (!canErase) setErasing(false);
    if (!painting) setArchive(null);
  }, [canErase, painting]);

  function pick(p: XY, action: "select" | "place") {
    if (pending || (action === "place" && (screen !== "paint" || erasing))) return;
    if (drawing) {
      if (vertices.length >= MAX_VERTICES) return setMessage("Finish the boundary or undo a corner.");
      setVertices(v => [...v, p]);
      setMessage("");
      return;
    }
    const area = visible.find(a => contains(a.vertices, p));
    if (area?.locked && event) {
      setSelection(null);
      setMessage(area.name + " opens " + eventDate(event.unlocks[area.id]) + ".");
      return;
    }
    const hit = area && pickCell(area, p);
    if (!board || !area || !hit) {
      setSelection(null);
      setMessage("Pick a cell with its center inside a blue boundary.");
      return;
    }
    setAreaId(area.id);
    setSelection({ point: p, version: board.configVersion });
    setMessage("");
    // Use the click itself even if a different roof or cell was selected.
    if (action === "place") void place(area, p, hit.key);
  }

  function choose(id: string) {
    setAreaId(id);
    setSelection(null);
    setMessage("");
    const area = areas.find(a => a.id === id);
    if (area) {
      const graphic = area.polygonId ? linked.get(area.polygonId) : { attributes: { id: "pixel:" + id } };
      if (graphic && !isGraphicEffectivelyVisible(graphic)) revealDrawing(graphic);
      zoomToArea(area);
    }
  }

  function chooseColor(value: string) {
    setColor(value);
    setErasing(false);
    setMessage("");
  }

  function nextTurn(id: string) {
    return board?.allowance?.nextAt ?? board?.nextAt[id] ?? 0;
  }

  async function place(area: PixelArea, target: XY, key: string) {
    if (!live || pending || (!user && !guest) || nextTurn(area.id) > Date.now() + clockOffset) return;
    const previous = paint?.[area.id]?.[key];
    if (erasing && (!previous || !canErase)) return;
    setMessage("");
    const edit = erasing ? { action: "erase", color: previous } : { color: ink };
    if (await change("POST", { areaId: area.id, point: target, ...edit })) {
      setMessage(erasing ? "Pixel removed." : previous ? "Pixel replaced." : "Pixel placed.");
      setSelection(null);
    }
  }

  function show(next: CommunityPanel) {
    setMessage("");
    setResume(false);
    setSearch("");
    setSearchOpen(false);
    if (next === "pixels") {
      setScreen("paint");
      setVertices([]);
      void load();
    }
    open(next);
  }

  function areaList() {
    setScreen("areas");
    setMessage("");
    setVertices([]);
    setEditingId("");
    setPolygonId("");
    setSearch("");
  }

  const heading = panel === "account" ? "Map account" : screen === "areas" ? event ? "Event settings" : "Pixel areas" :
    drawing ? "Draw boundary" : screen === "edit" ? (editing ? "Edit area" : "New area") : "Paint a pixel";
  const showGrid = (event ? live : board?.showGridOnLoad === true) && !sketching && (!painting || screen === "paint");
  const interactive = painting && !sketching && (!event || (screen === "paint" && live && !!active));
  const player = !!event && interactive && !builder;
  const loadError = error && <p role="alert">{error} <button className={styles.link} onClick={() => void load()}>Refresh</button></p>;
  function pixelHint() {
    if (!cell) {
      if (erasing) return "Tap a painted pixel to remove it.";
      const tapHint = "Choose a color and tap a pixel inside a blue area.";
      if (!user && !guest) return tapHint;
      return <>
        <span className={styles.tapHint}>{tapHint}</span>
        <span className={styles.mouseHint}>Choose a color. Inside a blue area, left-click to select or right-click to paint.</span>
      </>;
    }
    const label = "Cell " + (cell.col + 1) + ", " + (cell.row + 1);
    if (!currentColor) return erasing ? "This cell is empty. Choose a painted pixel." : label + " selected";
    return label + (erasing ? " · Removes " : " · Replaces ") + currentColor;
  }

  return (
    <>
      {event && board && <EventBanner event={event} areas={available} offset={clockOffset}
        paint={board.paint} onRevision={onRevision} archived={!!snapshot}
        ready={drawingsReady} hidden={sketching} quiet={!!panel} />}
      {board && (areas.length > 0 || interactive) && (
        <PixelCanvas board={{ ...board, paint: paint ?? {}, areas: display }} showGrid={showGrid}
          painting={interactive && screen !== "edit"} labelClicks={!!event && !sketching && (!panel || interactive)}
          draft={interactive ? vertices : []} point={interactive && screen === "paint" ? point : null} selectedId={active?.id}
          onPick={interactive && ((drawing && owner) || (screen === "paint" && !!active)) ? pick : null} />
      )}
      <div className={styles.actions} data-event={!!event} hidden={sketching}>
        <button aria-label="Map profile" aria-expanded={panel === "account"} title="Map profile"
          onClick={() => show(panel === "account" ? null : "account")}>
          <PersonOutlineIcon />{user && <span className={styles.online} />}
        </button>
        <button aria-label="Paint a pixel" title="Paint a pixel" aria-expanded={painting}
          onClick={() => show(painting ? null : "pixels")}><EditOutlinedIcon /></button>
        <MapActions title={snapshot ? title + " v" + snapshot.version : title} isPrivate={isPrivate}
          board={board ? { ...board, paint: paint ?? {}, areas: visible } : null}
          loading={!drawingsReady || pending || (!board && !error)} />
      </div>
      {panel && (
        <section className={styles.panel} data-event={!!event} data-player={player || undefined} aria-label={heading} hidden={sketching}
          onKeyDown={e => { if (e.key === "Escape") show(null); }}>
          <div className={styles.heading}>
            <h2>{heading}</h2>
            <button aria-label="Close map panel" className={styles.close} onClick={() => show(null)}><CloseIcon fontSize="small" /></button>
          </div>
          {panel === "account" ? <>
            {guest && live && <button className={styles.secondary} onClick={() => show("pixels")}>
              {event ? "Play as guest" : "Paint as guest"}
            </button>}
            <MapAccount onSignedIn={() => show(resume ? "pixels" : null)} />
          </> : (
            <>
              {!board && !error && <p>Loading painting areas…</p>}
              {!player && loadError}
              {board && screen === "paint" && (
                <>
                  {event && !live ? (
                    <p>{phase === "waiting" ? "Painting opens " + eventDate(event.startAt) + "." :
                      "Painting has closed. You can still explore and export the final artwork."}</p>
                  ) : active ? (
                    <>
                      {event && <PixelBalance event={event} allowance={board.allowance} offset={clockOffset} guest={guest} />}
                      <div className={styles.paintOptions} data-search={searchOpen}>
                        {player && loadError}
                        {unlocked.length > 4 && <div className={styles.areaSearch}>
                          <input ref={searchInput} type="search" aria-label="Search painting areas" placeholder="Search painting areas" value={search}
                            onChange={e => setSearch(e.target.value)} />
                          {search && <div className={styles.results}>
                            {unlocked.filter(matches).map(a => <button key={a.id} className={styles.link}
                              onClick={() => { choose(a.id); setSearch(""); setSearchOpen(false); }}>{a.name}</button>)}
                            {!unlocked.some(matches) && <p>No matching open areas.</p>}
                          </div>}
                        </div>}
                        <div className={styles.row}>
                          <select aria-label="Painting area" value={active.id} onChange={e => choose(e.target.value)}>
                            {unlocked.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                          <button className={styles.link} onClick={() => choose(active.id)}>Zoom to area</button>
                          {player && unlocked.length > 4 && <button className={styles.searchButton}
                            aria-label="Find a roof" aria-expanded={searchOpen}
                            onClick={() => { setSearch(""); setSearchOpen(!searchOpen); }}>
                            <SearchIcon fontSize="small" />
                          </button>}
                        </div>
                        <p>{guest && !event && "Guest · "}{active.pixelSize} m pixels · {event ? phase === "white" ? "White only" :
                          unlocked.length + " of " + areas.length + " roofs open" : cooldownLabel(active)}</p>
                        <div className={styles.palette} data-event={!!event} role="group" aria-label="Pixel color">
                          {palette.map(value => <button key={value} title={value} aria-label={"Color " + value}
                            aria-pressed={!erasing && ink === value} onClick={() => chooseColor(value)}
                            style={{ background: value }}>{!erasing && ink === value && <CheckIcon fontSize="small" />}</button>)}
                        </div>
                        {(!event || canErase) && <div className={styles.row}>
                          {!event && <label className={styles.custom}>Custom color<input type="color" value={color}
                            onClick={() => chooseColor(color)} onChange={e => chooseColor(e.target.value)} /></label>}
                          {canErase && <button className={styles.eraser} aria-pressed={erasing} disabled={pending}
                            onClick={() => { setErasing(!erasing); setMessage(""); }}>
                            <BackspaceOutlinedIcon fontSize="small" /> Eraser
                          </button>}
                        </div>}
                      </div>
                      <div className={styles.paintFooter}>
                        <p aria-live="polite">{message || pixelHint()}</p>
                        <div className={styles.submit}>
                          {user || guest ? <PlaceButton nextAt={nextTurn(active.id)} offset={clockOffset}
                            disabled={pending || !cell || (erasing && !currentColor)} showReady={!event}
                            erasing={erasing} overwrite={!!currentColor}
                            place={() => { if (point && cell) void place(active, point, cell.key); }} /> :
                            <button className={styles.primary} onClick={() => { setResume(true); open("account"); }}>
                              {erasing ? "Sign in to erase" : "Sign in to paint"}
                            </button>}
                        </div>
                      </div>
                    </>
                  ) : <p>{owner ? "Draw a boundary to let people paint on this map." : "The owner hasn’t opened a painting area yet."}</p>}
                  {owner && <button className={styles.secondary} onClick={areaList}>{event ? "Event settings & history" : "Manage pixel areas"}</button>}
                </>
              )}
              {owner && screen === "areas" && event && <>
                <EventManager event={event} change={change} busy={pending} isPrivate={isPrivate}
                  archive={snapshot} preview={setArchive} />
                <button className={styles.link} onClick={() => { setArchive(null); setScreen("paint"); }}>Back to live map</button>
              </>}
              {owner && screen === "areas" && !event && (
                <>
                  {!isPrivate && <div className={styles.stack}>
                    <label className={styles.cooldown}>Allow guest painting
                      <input type="checkbox" checked={board.allowGuests} disabled={pending}
                        onChange={e => void change("PATCH", { action: "boardGuests", allowGuests: e.target.checked })} />
                    </label>
                    <p role="status">{board.allowGuests
                      ? "Guests can place and replace pixels. Erasing requires sign-in. Area cooldowns apply per browser."
                      : "Only signed-in visitors can paint inside these boundaries."}</p>
                  </div>}
                  <div className={styles.stack}>
                    <label className={styles.cooldown}>Show boundary and grid on load
                      <input type="checkbox" checked={board.showGridOnLoad} disabled={pending}
                        onChange={e => void change("PATCH", { action: "boardGrid", showGridOnLoad: e.target.checked })} />
                    </label>
                    <p>Visitors see blue guides before they start painting. PNG exports omit these guides.</p>
                  </div>
                  <button className={styles.primary} disabled={!drawingsReady} onClick={() => {
                    show(null);
                    requestDrawingCreation({ geometryType: "polygon", categoryId: null, iconUrl: null,
                      name: "Area " + (areas.length + 1), pixelSetup: true });
                  }}>Draw with polygon tool</button>
                  <button className={styles.secondary} onClick={() => {
                    setEditingId(""); setPolygonId(""); setVertices([]); setScreen("draw");
                  }}>Draw boundary</button>
                  <p>To use an existing polygon, edit it in the sidebar and choose “Save & use as pixel boundary”.</p>
                  {!!areas.length && <input aria-label="Search boundaries" type="search" placeholder="Search boundaries" value={search}
                    onChange={e => setSearch(e.target.value)} />}
                  {!!search && !areas.some(matches) && <p>No matching boundaries.</p>}
                  {areas.filter(matches).map(area => <div className={styles.area} key={area.id}>
                    <button className={styles.link} onClick={() => choose(area.id)}>{area.name}</button>
                    <button className={styles.secondary} onClick={() => { choose(area.id); setPolygonId(""); setEditingId(area.id); setScreen("edit"); }}>Edit</button>
                    <span>{area.needsSync ? "Review changed polygon" : (area.polygonId ? "Polygon · " : "") + area.pixelSize + " m · " + cooldownLabel(area)}</span>
                  </div>)}

                  <button className={styles.link} onClick={() => setScreen("paint")}>Back to painting</button>
                </>
              )}
              {owner && drawing && (
                <>
                  <p>Tap at least three corners. Finish to close the boundary.</p>
                  <div className={styles.row}>
                    <span>{vertices.length} corners</span>
                    <button className={styles.link} disabled={!vertices.length} onClick={() => setVertices(v => v.slice(0, -1))}>Undo</button>
                    <button className={styles.primary} disabled={vertices.length < 3} onClick={() => setScreen("edit")}>Finish</button>
                  </div>
                  {message && <p role="status">{message}</p>}
                  <button className={styles.link} onClick={areaList}>Cancel</button>
                </>
              )}
              {owner && board && screen === "edit" && (
                <AreaForm key={(sourceId || editingId) + ":" + board.configVersion} area={editing}
                  polygonId={sourceId} polygonName={source?.attributes?.name} vertices={ring}
                  preview={setPreview} board={board} busy={pending}
                  cancel={() => editingId || sourceId ? areaList() : setScreen("draw")}
                  submit={async data => { if (await change("PATCH", data)) areaList(); }} />
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
