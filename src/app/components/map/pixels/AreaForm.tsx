"use client";

import LabelFields from "../LabelFields";
import type { MapLabel } from "@/app/types/mapLabel";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  areaError, sameBoundary, cooldownSecondsFor, DEFAULT_COOLDOWN, DEFAULT_PIXEL_SIZE, resizePaint,
  type PixelArea, type PixelBoard, type XY,
} from "@/app/types/pixelGrid";
import styles from "./MapCommunity.module.css";

type Props = {
  area?: PixelArea;
  board: PixelBoard;
  vertices: XY[];
  polygonId?: string;
  polygonName?: string;
  preview: (value: Pick<PixelArea, "label" | "borderWidth"> | null) => void;
  busy: boolean;
  cancel: () => void;
  submit: (data: object) => Promise<void>;
};

export default function AreaForm({ area, board, vertices, polygonId, polygonName, busy, cancel, submit, preview }: Props) {
  const [error, setError] = useState("");
  const [size, setSize] = useState(String(area?.pixelSize ?? DEFAULT_PIXEL_SIZE));
  const savedSeconds = area?.cooldownSeconds || DEFAULT_COOLDOWN;
  const [seconds, setSeconds] = useState(String(savedSeconds));
  const [cooldownEnabled, setCooldownEnabled] = useState(area ? cooldownSecondsFor(area) > 0 : true);
  const [name, setName] = useState(polygonName?.trim().slice(0, 64) || area?.name || "Area " + (board.areas.length + 1));
  const [border, setBorder] = useState(String(area?.borderWidth ?? 1));
  const [showLabel, setShowLabel] = useState(area ? !!area.label : true);
  const [draft, setDraft] = useState<MapLabel>({ ...area?.label,
    text: area?.label?.text === name ? "" : area?.label?.text ?? "", fontSize: area?.label?.fontSize ?? 12 });
  const shapeChanged = !!area && !!polygonId && !sameBoundary(area.vertices, vertices);
  const label = useMemo(() => showLabel && !polygonId
    ? { ...draft, text: draft.text.trim() || name.trim() } : null, [draft, name, showLabel, polygonId]);
  useEffect(() => {
    preview({ label, borderWidth: Math.min(12, Math.max(0, Number(border))) });
    return () => preview(null);
  }, [label, border, preview]);
  const paint = area && board.paint[area.id];

  async function save(event: FormEvent) {
    event.preventDefault();
    const next = { id: area?.id ?? "", name: name.trim(), vertices, polygonId, label, borderWidth: Number(border),
      pixelSize: Number(size), cooldownEnabled, cooldownSeconds: Number(seconds) };
    const problem = areaError(next, board.areas);
    if (problem) return setError(problem);
    let confirmResize = false;
    if (area && paint && (shapeChanged || next.pixelSize !== area.pixelSize)) {
      const lost = Object.keys(paint).length - Object.keys(resizePaint(area, next, paint)).length;
      if (lost > 0) {
        confirmResize = window.confirm("Changing the grid will merge or remove " + lost + " painted cells. Continue?");
        if (!confirmResize) return;
      }
    }
    if (shapeChanged && !confirmResize && !window.confirm("Apply the new polygon outline to this painting grid?")) return;
    setError("");
    await submit({ ...next, action: "save", areaId: area?.id, confirmResize, confirmShape: shapeChanged });
  }

  return (
    <form onSubmit={save} className={styles.stack}>
      {polygonId ? <>
        <strong>{name}</strong>
        <p>The polygon supplies the name, outline and label. Edit its label in the sidebar.</p>
        {!vertices.length && <p role="alert">This polygon is missing or has multiple rings. Use a single outline without holes.</p>}
        {shapeChanged && <p role="alert">Painting is paused. The artwork is saved separately until you update the grid or unlink the polygon.</p>}
      </> : <label>Area name<input required maxLength={64} value={name} onChange={e => setName(e.target.value)} /></label>}
      <div className={styles.pair}>
        <label>Pixel size (m)<input required type="number" min="0.1" max="10000" step="any"
          value={size} onChange={e => setSize(e.target.value)} /></label>
        <label>Cooldown (sec)<input required type="number" min="1" max="604800" step="1" disabled={!cooldownEnabled}
          value={seconds} onChange={e => setSeconds(e.target.value)} /></label>
      </div>
      <label className={styles.cooldown}>
        Use cooldown
        <input type="checkbox" role="switch" checked={cooldownEnabled} disabled={busy}
          onChange={e => {
            const value = Number(seconds);
            if (!Number.isInteger(value) || value < 1 || value > 604800) setSeconds(String(savedSeconds));
            setCooldownEnabled(e.target.checked);
            setError("");
          }} />
      </label>
      <p>{cooldownEnabled ? "Each person waits between pixel changes in this area."
        : "Anyone signed in can place or replace pixels here without waiting."}</p>
      {area && paint && (shapeChanged || Number(size) !== area.pixelSize) && <p>Existing colors will move to the new grid.</p>}
      <label>Black border (px, 0 for none)
        <input required type="number" min="0" max="12" step="any" value={border} onChange={e => setBorder(e.target.value)} />
      </label>
      {!polygonId && <LabelFields value={draft} name={name} show={showLabel} setShow={setShowLabel} change={setDraft} />}
      {error && <p role="alert">{error}</p>}
      <div className={styles.pair}>
        <button type="button" disabled={busy} className={styles.secondary} onClick={cancel}>Cancel</button>
        <button type="submit" disabled={busy || !vertices.length} className={styles.primary}>{shapeChanged ? "Update grid" : "Save area"}</button>
      </div>
      {area?.polygonId && <button type="button" className={styles.link} disabled={busy} onClick={() => {
        if (window.confirm("Keep the current grid and artwork as a separate pixel area? The polygon will stay on the map.")) {
          void submit({ action: "detach", areaId: area.id });
        }
      }}>Unlink and keep artwork</button>}
      {area && <button type="button" className={styles.danger} disabled={busy} onClick={() => {
        if (window.confirm("Remove this area and all of its pixels?")) void submit({ action: "remove", areaId: area.id });
      }}>Remove area</button>}
    </form>
  );
}
