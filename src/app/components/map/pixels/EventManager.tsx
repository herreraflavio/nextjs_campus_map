"use client";

import { useEffect, useState } from "react";
import { useMapId } from "@/app/context/MapContext";
import { DAY, eventDate, pacificInput, parsePacific, rescheduleEvent, type PixelEvent, type SnapshotInfo } from "@/app/types/pixelEvent";
import type { PixelBoard } from "@/app/types/pixelGrid";
import s from "./MapCommunity.module.css";

export type Archive = SnapshotInfo & Pick<PixelBoard, "paint">;

type Props = {
  event: PixelEvent;
  isPrivate: boolean;
  change: (method: "PATCH", payload: object) => Promise<boolean>;
  busy: boolean;
  archive: Archive | null;
  preview: (item: Archive | null) => void;
};

function EventSchedule({ event, change, busy }: Pick<Props, "event" | "change" | "busy">) {
  const [start, setStart] = useState(() => pacificInput(event.startAt));
  const [white, setWhite] = useState(() => pacificInput(event.whiteAt));
  const [end, setEnd] = useState(() => pacificInput(event.endAt));
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setStart(pacificInput(event.startAt));
    setWhite(pacificInput(event.whiteAt));
    setEnd(pacificInput(event.endAt));
  }, [event.startAt, event.whiteAt, event.endAt]);
  const startAt = parsePacific(start), whiteAt = parsePacific(white), endAt = parsePacific(end);
  const problem = startAt === null || whiteAt === null || endAt === null
    ? "Enter valid Pacific times outside skipped or repeated daylight saving hours."
    : !rescheduleEvent(event, startAt, whiteAt, endAt)
      ? "Open first, switch to white only, then close. Each time must be later than the previous one." : "";
  const waves = new Set(Object.values(event.unlocks)).size;
  return <form className={s.stack} onChange={() => setSaved(false)} onSubmit={async e => {
    e.preventDefault();
    if (!problem) setSaved(await change("PATCH", { action: "eventSchedule", startAt, whiteAt, endAt }));
  }}>
    <strong>Event schedule</strong>
    <p>Pacific time (Los Angeles). Changes take effect when saved.</p>
    <label>Painting opens<input type="datetime-local" step={1} required value={start}
      onChange={e => setStart(e.target.value)} /></label>
    <label>White only begins<input type="datetime-local" step={1} required value={white}
      onChange={e => setWhite(e.target.value)} /></label>
    <label>Painting closes<input type="datetime-local" step={1} required value={end}
      onChange={e => setEnd(e.target.value)} /></label>
    <button type="button" className={s.link} disabled={endAt === null} onClick={() => {
      if (endAt !== null) setWhite(pacificInput(endAt - DAY));
      setSaved(false);
    }}>Use the last 24 hours for white only</button>
    <p>The {waves} roof groups open at equal intervals during full color. Moving the dates can lock roofs again.
      Artwork and snapshots stay saved.</p>
    {problem && <p role="alert">{problem}</p>}
    <button className={s.primary} type="submit" disabled={busy || !!problem}>Save schedule</button>
    {saved && <p role="status">Schedule saved for all roofs.</p>}
  </form>;
}

export default function EventManager({ event, change, busy, archive, preview, isPrivate }: Props) {
  const path = "/api/maps/" + encodeURIComponent(useMapId()) + "/pixels?history=";
  const [limit, setLimit] = useState(String(event.limit));
  const [seconds, setSeconds] = useState(String(event.seconds));
  const [items, setItems] = useState<SnapshotInfo[]>([]);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(path + "list", { signal: controller.signal, cache: "no-store" })
      .then(async r => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (!controller.signal.aborted) setItems(data.items);
      })
      .catch(() => { if (!controller.signal.aborted) setError("Could not load history."); });
    return () => controller.abort();
  }, [path, revision]);

  async function select(version: string) {
    if (!version) return preview(null);
    setLoading(true);
    setError("");
    try {
      const result = await fetch(path + version, { cache: "no-store" });
      if (!result.ok) throw new Error();
      preview(await result.json());
    } catch {
      setError("Could not open that snapshot.");
    } finally {
      setLoading(false);
    }
  }

  return <>
    {!isPrivate && <div className={s.stack}>
      <label className={s.cooldown}>Allow guest painting
        <input type="checkbox" checked={event.allowGuests === true} disabled={busy || !!archive}
          onChange={async e => {
            const allowGuests = e.target.checked;
            setMessage("");
            if (await change("PATCH", { action: "eventGuests", allowGuests })) {
              setMessage(allowGuests ? "Guests can now paint." : "Painting now requires sign-in.");
            }
          }} />
      </label>
      <p>Guests share one allowance per browser across all roofs. Only you can erase pixels.</p>
    </div>}
    <EventSchedule event={event} change={change} busy={busy || !!archive} />
    <form className={s.stack} onSubmit={async e => {
      e.preventDefault();
      setMessage("");
      if (await change("PATCH", { action: "eventRate", limit: Number(limit), seconds: Number(seconds) })) {
        setMessage("Allowance saved for all roofs.");
      }
    }}>
      <strong>Player allowance</strong>
      <div className={s.pair}>
        <label>Pixels<input type="number" required min={1} max={500} step={1} value={limit}
          onChange={e => setLimit(e.target.value)} /></label>
        <label>Every (seconds)<input type="number" required min={1} max={86400} step={1} value={seconds}
          onChange={e => setSeconds(e.target.value)} /></label>
      </div>
      <p>Shared across campus. Each pixel recharges separately.</p>
      <button className={s.primary} disabled={busy || !!archive} type="submit">Save allowance</button>
    </form>
    <strong>Snapshot history</strong>
    <p>Each hour with changes is saved before the next edit. The last full-color canvas is kept before the first whiteout edit.</p>
    <label>View on map
      <select disabled={busy || loading} value={archive?.version ?? ""} onChange={e => void select(e.target.value)}>
        <option value="">Live canvas</option>
        {items.map(item => <option key={item.version} value={item.version}>
          {item.kind === "color" ? "Final colors" : "v" + item.version} · {eventDate(item.at)}
        </option>)}
      </select>
    </label>
    {archive ? <>
      <p role="status">Viewing v{archive.version} · Read only. Download map exports this snapshot.</p>
      <button className={s.primary} onClick={() => preview(null)}>Return to live canvas</button>
    </> : <button disabled={busy || loading} className={s.secondary} onClick={async () => {
      setMessage("");
      setError("");
      if (await change("PATCH", { action: "snapshot" })) {
        setRevision(n => n + 1);
        setMessage("Current version saved.");
      }
    }}>Save snapshot</button>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
