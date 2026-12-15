"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { countdown, EVENT_COLORS, eventDate, phaseAt, type PixelEvent } from "@/app/types/pixelEvent";
import type { PixelArea, PixelBoard } from "@/app/types/pixelGrid";
import LivePlayers from "./LivePlayers";
import { MapViewRef } from "../arcgisRefs";
import { zoomToArea } from "../sidebar/useMapDrawings";
import s from "./EventBanner.module.css";

type Props = {
  event: PixelEvent; areas: PixelArea[]; offset: number; ready: boolean; hidden: boolean; quiet: boolean;
  paint: PixelBoard["paint"]; onRevision: (version: number) => void; archived: boolean;
};

function focusRoofs(areas: PixelArea[]) {
  const view = MapViewRef.current as __esri.MapView;
  if (!view?.extent || !areas.length) return;
  const points = areas.flatMap(a => a.vertices);
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const extent = view.extent.clone();
  Object.assign(extent, { xmin: Math.min(...xs), xmax: Math.max(...xs), ymin: Math.min(...ys), ymax: Math.max(...ys) });
  void view.goTo(extent.expand(areas.length === 1 ? 1.65 : 1.25), { animate: false }).catch(error => {
    if (error.name !== "AbortError") console.warn("Unable to frame open roofs", error);
  });
}

export default function EventBanner({ event, areas, offset, ready, hidden, quiet, paint, onRevision, archived }: Props) {
  const [clock, setClock] = useState(Date.now);
  const [dialog, setDialog] = useState<"rules" | "schedule" | null>(null);
  const rules = dialog === "rules";
  const [notice, setNotice] = useState(false);
  const framed = useRef(false);
  const now = clock + offset;
  const phase = phaseAt(event, now);
  const waiting = phase === "waiting", closed = phase === "closed", white = phase === "white";
  const waves = [...new Set(Object.values(event.unlocks))].sort((a, b) => a - b);
  const open = areas.filter(a => event.unlocks[a.id] <= now);
  const focus = waiting ? areas.filter(a => event.unlocks[a.id] === waves[0]) : open;
  const latest = waves.filter(at => at <= now).at(-1) ?? waves[0];
  const wave = areas.filter(a => event.unlocks[a.id] === latest);
  const names = wave.map(a => a.name);
  const next = waves.find(at => at > now);
  const announce = closed ? event.name + " has ended" : white ? "White only" :
    waiting ? (names[0] ?? "The first roof") + " opens first" : names.length === 1 ? names[0] + " is open" :
    names.length + " new roofs · " + open.length + " open";
  const detail = waiting ? eventDate(event.startAt) : closed ? "The final canvas is available to export." :
    white ? "Painting closes " + eventDate(event.endAt) + "." :
    names.length > 1 ? names.slice(0, 2).join(", ") + (names.length > 2 ? " +" + (names.length - 2) : "") :
    open.length + " of " + areas.length + " roofs · Ends " + eventDate(event.endAt);
  const noticeKey = ready && areas.length ? phase + "-" + latest : "";
  useEffect(() => {
    if (closed) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [closed]);
  useEffect(() => {
    if (!noticeKey) return;
    setNotice(true);
    const timer = window.setTimeout(() => setNotice(false), 8000);
    return () => window.clearTimeout(timer);
  }, [noticeKey]);
  useEffect(() => {
    if (framed.current || !ready || !focus.length) return;
    framed.current = true;
    const query = new URLSearchParams(window.location.search);
    const view = MapViewRef.current;
    if (!query.has("location") && !query.has("event") && !view?.interacting && !hidden) focusRoofs(focus);
  }, [ready, focus, hidden]);
  if (hidden || !ready || !areas.length) return null;
  return <>
    {!archived && <LivePlayers paint={paint} onRevision={onRevision} />}
    <div className={s.top}>
      <div className={s.badge}>
        <button className={s.timer} type="button" onClick={() => { setDialog("schedule"); setNotice(false); }}
          aria-haspopup="dialog" title="View event and unlock schedule">
          <span className={s.mark} aria-hidden="true"><i /><i /><i /><i /></span>
          <span className={s.name}>{event.name}</span>
          <span className={s.time}>
            {closed ? "Closed" : <>
              <small>{waiting ? "Starts in" : white ? "White only · ends in" : "Ends in"}</small>
              <b>{countdown((waiting ? event.startAt : event.endAt) - now)}</b>
            </>}
          </span>
        </button>
        <button type="button" className={s.info} aria-haspopup="dialog" aria-label="Game information and rules"
          title="Game information and rules" onClick={() => { setDialog("rules"); setNotice(false); }}>
          <InfoOutlinedIcon />
        </button>
      </div>
      {notice && !quiet && <div className={s.toast} role="status">
        <button type="button" onClick={() => { setDialog("schedule"); setNotice(false); }}>
          <strong>{announce}</strong><span>{detail}</span>
        </button>
        <button type="button" aria-label="Dismiss event notice" onClick={() => setNotice(false)}><CloseIcon fontSize="small" /></button>
      </div>}
    </div>
    <Dialog open={dialog !== null} onClose={() => setDialog(null)} aria-labelledby="pixel-event-name"
      sx={{ zIndex: 2100 }} slotProps={{ paper: { className: s.sheet } }}>
      <header><h2 id="pixel-event-name">{event.name}{rules && " rules"}</h2>
        <button type="button" onClick={() => setDialog(null)} aria-label={rules ? "Close rules" : "Close schedule"}><CloseIcon /></button>
      </header>
      <p className={s.lead}>{closed ? "Painting has ended" : waiting ? "Opens " + eventDate(event.startAt) :
        open.length + " of " + areas.length + " roofs open"}</p>
      {rules ? <>
        <h3>How to play</h3>
        <ol className={s.steps}>
          <li>Sign in or create an account with the profile button. Tap a roof label to read its challenge.</li>
          <li>Open the pencil, choose an unlocked roof and pick one of {EVENT_COLORS.length} colors.</li>
          <li>Zoom in, tap a cell inside the roof and choose <b>Place pixel</b> or <b>Replace pixel</b>. Anyone can paint
            over a pixel. Only the map owner can erase it.</li>
        </ol>
        <p>You have <b>{event.limit} {event.limit === 1 ? "pixel" : "pixels"}</b> across all roofs.
          Each one refills {event.seconds} {event.seconds === 1 ? "second" : "seconds"} after you use it.</p>
        <p>Online counts active browsers. Other viewers can see your map cursor under an anonymous animal name.
          The pixel count includes each painted square once.</p>
        <h3>What happens at the end?</h3>
        <p>Starting {eventDate(event.whiteAt)}, you can only paint white. Colors stay until someone paints over them.
          Nothing disappears automatically.</p>
        <p>Painting closes {eventDate(event.endAt)}. You can still explore and download the final map.</p>
        <button type="button" className={s.fit} onClick={() => setDialog("schedule")}>View roof openings</button>
        {event.credit && <footer className={s.credit}><strong>Acknowledgment</strong>{event.credit}</footer>}
      </> : <>
        <p>Full color from {eventDate(event.startAt)}. White only from {eventDate(event.whiteAt)}.
          Painting closes {eventDate(event.endAt)}.</p>
        <button type="button" className={s.fit} onClick={() => {
          setDialog(null);
          if (focus.length === 1) void zoomToArea(focus[0]);
          else focusRoofs(focus);
        }}>
          {waiting ? "View opening roof" : closed ? "View final canvas" : "Show all open roofs"}
        </button>
        <h3>Roof openings <small>Pacific time</small></h3>
        <div className={s.list}>
          {waves.map(at => {
            const group = areas.filter(a => event.unlocks[a.id] === at);
            return <details key={at} open={latest === at && !closed}>
              <summary><b>{eventDate(at)}</b>
                <span>{group.length === 1 ? group[0].name : "+" + group.length + " roofs"}</span>
                <small>{closed ? "" : now >= at ? "Open" : at === next ? "Next" : "Locked"}</small>
              </summary>
              {group.map(a => <button key={a.id} type="button" onClick={() => { setDialog(null); zoomToArea(a); }}>
                {a.name}<span aria-hidden="true">↗</span>
              </button>)}
            </details>;
          })}
        </div>
      </>}
    </Dialog>
  </>;
}
