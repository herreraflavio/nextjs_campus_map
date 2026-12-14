"use client";

import { useEffect, useState } from "react";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import BackspaceOutlinedIcon from "@mui/icons-material/BackspaceOutlined";
import CloseIcon from "@mui/icons-material/Close";
import CheckIcon from "@mui/icons-material/Check";
import {
  contains, cooldownSecondsFor, gridFor, MAX_VERTICES, pickCell, type PixelArea, type XY,
} from "@/app/types/pixelGrid";
import { MapViewRef, finalizedLayerRef, settingsEvents } from "../arcgisRefs";
import AreaForm from "./AreaForm";
import MapAccount from "./MapAccount";
import PixelCanvas from "./PixelCanvas";
import { usePixelBoard } from "./usePixelBoard";
import styles from "./MapCommunity.module.css";

export type CommunityPanel = "account" | "pixels" | null;
type Props = {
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

function zoomToArea(area: PixelArea) {
  const view = MapViewRef.current as __esri.MapView;
  const { left, bottom, right, top } = gridFor(area);
  const extent = view.extent.clone();
  Object.assign(extent, { xmin: left, xmax: right, ymin: bottom, ymax: top });
  void view.goTo(extent.expand(1.45)).catch(err => {
    if (err.name !== "AbortError") console.warn("Could not zoom to the painting area.", err);
  });
}

function PlaceButton({ nextAt, offset, disabled, erasing, overwrite, place }: {
  nextAt: number; offset: number; disabled: boolean; erasing: boolean; overwrite: boolean; place: () => void;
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
      <div className={styles.timer}>
        {waiting ? <>Next pixel in <b>{clock}</b> · {new Date(nextAt).toLocaleTimeString()}</>
          : erasing ? "Ready to erase" : "Ready to paint"}
      </div>
      <button className={styles.primary} data-erase={erasing} disabled={waiting || disabled} onClick={place}>
        {erasing ? "Remove pixel" : overwrite ? "Replace pixel" : "Place pixel"}
      </button>
    </>
  );
}

export default function MapCommunity({ panel, open, builder }: Props) {
  const painting = panel === "pixels";
  const { board, error, user, pending, clockOffset, load, change } = usePixelBoard(painting);
  const [screen, setScreen] = useState<"paint" | "areas" | "draw" | "edit">("paint");
  const [sketching, setSketching] = useState(!!finalizedLayerRef.beforeSketch);
  const [areaId, setAreaId] = useState("");
  const [editingId, setEditingId] = useState("");
  const [vertices, setVertices] = useState<XY[]>([]);
  // Session changes reload the board. Keep the selected cell across sign-in,
  // but never submit it against a grid that the owner has since changed.
  const [selection, setSelection] = useState<{ point: XY; version: number } | null>(null);
  const [color, setColor] = useState(colors[0]);
  const [erasing, setErasing] = useState(false);
  const [message, setMessage] = useState("");
  const [resume, setResume] = useState(false);
  const owner = builder && board?.canManage;
  const drawing = screen === "draw";
  const areas = board?.areas ?? [];
  const active = areas.find(a => a.id === areaId) ?? areas[0];
  const editing = areas.find(a => a.id === editingId);
  const point = selection && selection.version === board?.configVersion ? selection.point : null;
  const cell = point && active ? pickCell(active, point) : null;
  const currentColor = active && cell ? board?.paint[active.id]?.[cell.key] : undefined;

  useEffect(() => {
    const sync = () => setSketching(!!finalizedLayerRef.beforeSketch);
    settingsEvents.addEventListener("sketch-mode", sync);
    return () => settingsEvents.removeEventListener("sketch-mode", sync);
  }, []);
  useEffect(() => {
    if (!builder || sketching) return;
    const manage = () => {
      setScreen("areas");
      setVertices([]);
      setMessage("");
      open("pixels");
      void load();
    };
    settingsEvents.addEventListener("edit-pixel-areas", manage);
    settingsEvents.dispatchEvent(new CustomEvent("pixel-editor-ready", { detail: true }));
    return () => {
      settingsEvents.removeEventListener("edit-pixel-areas", manage);
      settingsEvents.dispatchEvent(new CustomEvent("pixel-editor-ready", { detail: false }));
    };
  }, [builder, open, load, sketching]);
  const canManage = board?.canManage;
  useEffect(() => {
    if (canManage === false) setScreen("paint");
  }, [canManage]);

  function pick(p: XY) {
    if (drawing) {
      if (vertices.length >= MAX_VERTICES) return setMessage("Finish the boundary or undo a corner.");
      setVertices(v => [...v, p]);
      setMessage("");
      return;
    }
    const area = areas.find(a => contains(a.vertices, p));
    if (!board || !area || !pickCell(area, p)) {
      setSelection(null);
      setMessage("Pick a cell with its center inside a blue boundary.");
      return;
    }
    setAreaId(area.id);
    setSelection({ point: p, version: board.configVersion });
    setMessage("");
  }

  function choose(id: string) {
    setAreaId(id);
    setSelection(null);
    setMessage("");
    const area = areas.find(a => a.id === id);
    if (area) zoomToArea(area);
  }

  function chooseColor(value: string) {
    setColor(value);
    setErasing(false);
    setMessage("");
  }

  async function place() {
    if (!active || !point || !cell || (erasing && !currentColor)) return;
    setMessage("");
    const edit = erasing ? { action: "erase", color: currentColor } : { color };
    if (await change("POST", { areaId: active.id, point, ...edit })) {
      setMessage(erasing ? "Pixel removed." : currentColor ? "Pixel replaced." : "Pixel placed.");
      setSelection(null);
    }
  }

  function show(next: CommunityPanel) {
    setMessage("");
    setResume(false);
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
  }

  const heading = panel === "account" ? "Map account" : screen === "areas" ? "Pixel areas" :
    drawing ? "Draw boundary" : screen === "edit" ? (editingId ? "Edit area" : "New area") : "Paint a pixel";
  const showGrid = painting && !sketching;
  function pixelHint() {
    if (!cell) return erasing ? "Tap a painted pixel to remove it." : "Choose a color and tap a pixel inside a blue area.";
    const label = "Cell " + (cell.col + 1) + ", " + (cell.row + 1);
    if (!currentColor) return erasing ? "This cell is empty. Choose a painted pixel." : label + " selected";
    return label + (erasing ? " · Removes " : " · Replaces ") + currentColor;
  }

  return (
    <>
      {board && (areas.length > 0 || showGrid) && (
        <PixelCanvas board={board} painting={showGrid} draft={showGrid ? vertices : []}
          point={showGrid && screen === "paint" ? point : null} selectedId={active?.id}
          onPick={showGrid && !pending && ((drawing && owner) || (screen === "paint" && !!active)) ? pick : null} />
      )}
      <div className={styles.actions} hidden={sketching}>
        <button aria-label="Map profile" aria-expanded={panel === "account"} title="Map profile"
          onClick={() => show(panel === "account" ? null : "account")}>
          <PersonOutlineIcon />{user && <span className={styles.online} />}
        </button>
        <button aria-label="Paint a pixel" title="Paint a pixel" aria-expanded={painting}
          onClick={() => show(painting ? null : "pixels")}><EditOutlinedIcon /></button>
      </div>
      {panel && (
        <section className={styles.panel} aria-label={heading} hidden={sketching}
          onKeyDown={e => { if (e.key === "Escape") show(null); }}>
          <div className={styles.heading}>
            <h2>{heading}</h2>
            <button aria-label="Close map panel" className={styles.close} onClick={() => show(null)}><CloseIcon fontSize="small" /></button>
          </div>
          {panel === "account" ? <MapAccount onSignedIn={() => show(resume ? "pixels" : null)} /> : (
            <>
              {!board && !error && <p>Loading painting areas…</p>}
              {error && <p role="alert">{error} <button className={styles.link} onClick={() => void load()}>Refresh</button></p>}
              {board && screen === "paint" && (
                <>
                  {active ? (
                    <>
                      <div className={styles.row}>
                        <select aria-label="Painting area" value={active.id} onChange={e => choose(e.target.value)}>
                          {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                        <button className={styles.link} onClick={() => zoomToArea(active)}>Zoom to area</button>
                      </div>
                      <p>{active.pixelSize} m pixels · {cooldownLabel(active)}</p>
                      <div className={styles.palette} role="group" aria-label="Pixel color">
                        {colors.map(value => <button key={value} title={value} aria-label={"Color " + value}
                          aria-pressed={!erasing && color === value} onClick={() => chooseColor(value)}
                          style={{ background: value }}>{!erasing && color === value && <CheckIcon fontSize="small" />}</button>)}
                      </div>
                      <div className={styles.row}>
                        <label className={styles.custom}>Custom color<input type="color" value={color}
                          onClick={() => chooseColor(color)} onChange={e => chooseColor(e.target.value)} /></label>
                        <button className={styles.eraser} aria-pressed={erasing} disabled={pending}
                          onClick={() => { setErasing(!erasing); setMessage(""); }}>
                          <BackspaceOutlinedIcon fontSize="small" /> Eraser
                        </button>
                      </div>
                      <p aria-live="polite">{message || pixelHint()}</p>
                      {user ? <PlaceButton nextAt={board.nextAt[active.id] ?? 0} offset={clockOffset}
                        disabled={pending || !cell || (erasing && !currentColor)}
                        erasing={erasing} overwrite={!!currentColor} place={place} /> :
                        <button className={styles.primary} onClick={() => { setResume(true); open("account"); }}>
                          {erasing ? "Sign in to erase" : "Sign in to paint"}
                        </button>}
                    </>
                  ) : <p>{owner ? "Draw a boundary to let people paint on this map." : "The owner hasn’t opened a painting area yet."}</p>}
                  {owner && <button className={styles.secondary} onClick={areaList}>Manage pixel areas</button>}
                </>
              )}
              {owner && screen === "areas" && (
                <>
                  <p>Only signed-in visitors can paint inside these boundaries.</p>
                  {areas.map(area => <div className={styles.area} key={area.id}>
                    <button className={styles.link} onClick={() => choose(area.id)}>{area.name}</button>
                    <button className={styles.secondary} onClick={() => { setEditingId(area.id); setScreen("edit"); }}>Edit</button>
                    <span>{area.pixelSize} m · {cooldownLabel(area)}</span>
                  </div>)}
                  <button className={styles.primary} onClick={() => {
                    setEditingId(""); setVertices([]); setScreen("draw");
                  }}>Draw boundary</button>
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
                <AreaForm key={editingId + ":" + board.configVersion} area={editing} vertices={vertices} board={board} busy={pending}
                  cancel={() => editingId ? areaList() : setScreen("draw")}
                  submit={async data => { if (await change("PATCH", data)) areaList(); }} />
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
