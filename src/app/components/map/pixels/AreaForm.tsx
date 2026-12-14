"use client";

import { useState, type FormEvent } from "react";
import {
  areaError, cooldownSecondsFor, DEFAULT_COOLDOWN, DEFAULT_PIXEL_SIZE, resizePaint,
  type PixelArea, type PixelBoard, type XY,
} from "@/app/types/pixelGrid";
import styles from "./MapCommunity.module.css";

type Props = {
  area?: PixelArea;
  board: PixelBoard;
  vertices: XY[];
  busy: boolean;
  cancel: () => void;
  submit: (data: object) => Promise<void>;
};

export default function AreaForm({ area, board, vertices, busy, cancel, submit }: Props) {
  const [error, setError] = useState("");
  const [size, setSize] = useState(String(area?.pixelSize ?? DEFAULT_PIXEL_SIZE));
  const savedSeconds = area?.cooldownSeconds || DEFAULT_COOLDOWN;
  const [seconds, setSeconds] = useState(String(savedSeconds));
  const [cooldownEnabled, setCooldownEnabled] = useState(area ? cooldownSecondsFor(area) > 0 : true);
  const [name, setName] = useState(area?.name ?? "Area " + (board.areas.length + 1));
  const paint = area && board.paint[area.id];

  async function save(event: FormEvent) {
    event.preventDefault();
    const next = { id: area?.id ?? "", name: name.trim(), vertices: area?.vertices ?? vertices,
      pixelSize: Number(size), cooldownEnabled, cooldownSeconds: Number(seconds) };
    const problem = areaError(next, board.areas);
    if (problem) return setError(problem);
    let confirmResize = false;
    if (area && paint && next.pixelSize !== area.pixelSize) {
      const lost = Object.keys(paint).length - Object.keys(resizePaint(area, next, paint)).length;
      if (lost > 0) {
        confirmResize = window.confirm("Resizing will merge or remove " + lost + " painted cells. Continue?");
        if (!confirmResize) return;
      }
    }
    setError("");
    await submit({ ...next, action: "save", areaId: area?.id, confirmResize });
  }

  return (
    <form onSubmit={save} className={styles.stack}>
      <label>Area name<input required maxLength={64} value={name} onChange={e => setName(e.target.value)} /></label>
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
      {area && paint && Number(size) !== area.pixelSize && <p>Existing colors will move to the new grid.</p>}
      {error && <p role="alert">{error}</p>}
      <div className={styles.pair}>
        <button type="button" disabled={busy} className={styles.secondary} onClick={cancel}>Cancel</button>
        <button type="submit" disabled={busy} className={styles.primary}>Save area</button>
      </div>
      {area && <button type="button" className={styles.danger} disabled={busy} onClick={() => {
        if (window.confirm("Remove this area and all of its pixels?")) void submit({ action: "remove", areaId: area.id });
      }}>Remove area</button>}
    </form>
  );
}
