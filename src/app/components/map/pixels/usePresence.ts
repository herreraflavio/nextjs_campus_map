"use client";

import { useEffect, useState } from "react";
import { useMapId } from "@/app/context/MapContext";
import type { XY } from "@/app/types/pixelGrid";
import { MapViewRef } from "../arcgisRefs";

export type Peer = { id: string; point: XY | null };
type Roster = { online: number; peers: Peer[]; self: string };

function randomKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
}

function browserKey(mapId: string) {
  const storage = "pixel-presence:" + mapId;
  try {
    const stored = localStorage.getItem(storage);
    if (stored && /^[a-f0-9]{32}$/.test(stored)) return stored;
    const key = randomKey();
    localStorage.setItem(storage, key);
    return key;
  } catch {
    return randomKey();
  }
}

export function usePresence(onRevision: (version: number) => void) {
  const mapId = useMapId();
  const [roster, setRoster] = useState<Roster | null>(null);
  useEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    if (!view || !window.EventSource) return;
    const url = "/api/maps/" + encodeURIComponent(mapId) + "/pixels/presence";
    const key = browserKey(mapId);
    const host = view.container as HTMLElement;
    let stop: (() => void) | undefined;

    function join() {
      const tab = randomKey();
      let self = "";
      let point: XY | null = null;
      let last = 0;
      let pending = false;
      let dirty = false;
      let closed = false;
      let timer: number;
      let stale: number;
      let source: EventSource | undefined;
      function depart() {
        navigator.sendBeacon?.(url, new Blob([JSON.stringify({ key, tab, point: null, leave: true })],
          { type: "application/json" }));
      }

      function connect() {
        source = new EventSource(url);
        source.onmessage = message => {
          if (closed) return;
          const { online, peers, version } = JSON.parse(message.data);
          setRoster({ online, self, peers });
          onRevision(version);
          window.clearTimeout(stale);
          // A stalled stream must not leave ghost cursors on the map.
          stale = window.setTimeout(() => setRoster(null), 12000);
        };
        source.onerror = () => {
          if (source?.readyState === EventSource.CLOSED) {
            source = undefined;
            if (!closed) setRoster(null);
          }
        };
      }

      // Sample the latest hover position. Keep at most one POST in flight
      // and avoid sending mouse movements at display refresh rates.
      function schedule() {
        dirty = true;
        if (pending || closed) return;
        window.clearTimeout(timer);
        timer = window.setTimeout(send, Math.max(0, last + 300 - Date.now()));
      }
      async function send() {
        if (pending || closed) return;
        dirty = false;
        pending = true;
        last = Date.now();
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch(url, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key, tab, point }), signal: controller.signal,
          });
          if (!response.ok) throw new Error();
          self = (await response.json()).id;
          if (closed) depart();
          else if (!source) connect();
        } catch {
          // Presence is optional. A temporary outage must not block painting.
          if (!closed) setRoster(null);
        } finally {
          window.clearTimeout(timeout);
          pending = false;
          if (!closed) {
            if (dirty) schedule();
            else timer = window.setTimeout(send, 6500);
          }
        }
      }

      function clear() {
        if (!point) return;
        point = null;
        schedule();
      }
      const move = view.on("pointer-move", e => {
        if (e.pointerType === "touch" || e.buttons) return clear();
        const p = view.toMap({ x: e.x, y: e.y });
        if (!p) return clear();
        point = [p.x, p.y];
        schedule();
      });
      const moving = view.watch("stationary", stationary => { if (!stationary) clear(); });
      host.addEventListener("pointerleave", clear);
      schedule();
      return () => {
        closed = true;
        window.clearTimeout(timer);
        window.clearTimeout(stale);
        source?.close();
        move.remove();
        moving.remove();
        host.removeEventListener("pointerleave", clear);
        setRoster(null);
        if (last) depart();
      };
    }
    const leave = () => { stop?.(); stop = undefined; };
    const visibility = () => {
      if (document.hidden) leave();
      else if (!stop) stop = join();
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", visibility);
      leave();
    };
  }, [mapId, onRevision]);
  return roster;
}
