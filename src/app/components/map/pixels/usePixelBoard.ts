"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useMapId } from "@/app/context/MapContext";
import type { PixelBoard } from "@/app/types/pixelGrid";

const pathFor = (id: string) => "/api/maps/" + encodeURIComponent(id) + "/pixels";

// Share the allowance across tabs and reloads. Embedded maps can still play
// in memory when the browser blocks persistent storage.
function guestSession(mapId: string) {
  const storage = "pixel-guest:" + mapId;
  const header = "X-Pixel-Guest";
  let key = "";
  return {
    headers(): Record<string, string> {
      try {
        const stored = localStorage.getItem(storage);
        if (stored && /^[a-f0-9]{32}\.[a-zA-Z0-9_-]{43}$/.test(stored)) key = stored;
      } catch { /* Use this tab's key. */ }
      return key ? { [header]: key } : {};
    },
    remember(response: Response) {
      const issued = response.headers.get(header);
      if (!issued) return;
      key = issued;
      try { localStorage.setItem(storage, key); } catch { /* Memory only. */ }
    },
  };
}

export function usePixelBoard(open: boolean) {
  const mapId = useMapId();
  const { data: session, status } = useSession();
  const [board, setBoard] = useState<PixelBoard | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const request = useRef<AbortController | null>(null);
  const cached = useRef<{ version: number; paint: PixelBoard["paint"]; ids: string } | null>(null);
  const writing = useRef(false);
  const url = pathFor(mapId);
  const user = session?.user?.email;
  const guest = useMemo(() => user ? null : guestSession(mapId), [user, mapId]);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const last = cached.current;
      const get = (path: string) => fetch(path, {
        cache: "no-store", signal: controller.signal, headers: guest?.headers(),
      });
      let response = await get(last ? url + "?since=" + last.version : url);
      let data = await response.json();
      const ids = (areas: PixelBoard["areas"]) => areas.map(a => a.id).join(",");
      if (response.ok && data.unchanged) {
        if (last && data.version === last.version && last.ids === ids(data.areas)) {
          data.paint = last.paint;
        } else {
          // Visibility may also change through the polygon editor.
          response = await get(url);
          data = await response.json();
        }
      }
      if (!response.ok) throw new Error(data.error || "Could not load the pixel board.");
      if (controller.signal.aborted) return;
      guest?.remember(response);
      cached.current = data.event ? { version: data.version, paint: data.paint, ids: ids(data.areas) } : null;
      setBoard(data);
      setClockOffset(data.serverTime - Date.now());
      setError("");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load the board.");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [url, guest]);

  // A cursor frame only carries the board revision. Keep normal polling as
  // a fallback and never interrupt a placement or an in-flight board read.
  const onRevision = useCallback((version: number) => {
    if (!document.hidden && !writing.current && !request.current && cached.current &&
        version > cached.current.version) void load();
  }, [load]);

  useEffect(() => {
    cached.current = null;
    setBoard(null);
    if (status !== "loading") void load();
    return () => request.current?.abort();
  }, [user, status, load]);

  const hasAreas = !!board?.areas.length;
  const event = board?.event;
  // In addition to polling, refresh at the exact server-clock transition.
  // Nobody needs to reopen the panel to unlock a building or regain a turn.
  useEffect(() => {
    if (!event || !board) return;
    const at = Math.min(...[...Object.values(event.unlocks), event.startAt, event.whiteAt,
      event.endAt, board.allowance?.nextAt ?? 0].filter(t => t > board.serverTime));
    if (!Number.isFinite(at)) return;
    const task = window.setTimeout(() => {
      if (!document.hidden && !writing.current) void load();
    }, Math.min(2_147_483_647, Math.max(50, at - Date.now() - clockOffset + 40)));
    return () => window.clearTimeout(task);
  }, [board, clockOffset, event, load]);
  useEffect(() => {
    if (status === "loading") return;
    const refresh = () => {
      if (!document.hidden && !writing.current) void load();
    };
    const timer = window.setInterval(refresh, open ? 5000 : hasAreas ? 15000 : 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [open, status, hasAreas, load]);

  async function change(method: "POST" | "PATCH", payload: object) {
    if (!board || writing.current) return false;
    writing.current = true;
    request.current?.abort();
    setPending(true);
    setError("");
    try {
      const response = await fetch(url, {
        method, headers: { "Content-Type": "application/json", ...guest?.headers() },
        body: JSON.stringify({ ...payload, configVersion: board.configVersion }),
      });
      const data = await response.json();
      if (!response.ok) {
        if ([401, 403, 409, 429].includes(response.status)) await load();
        throw new Error(data.error || "Could not save the change.");
      }
      const crossedPhase = event && [...Object.values(event.unlocks), event.whiteAt, event.endAt]
        .some(t => board.serverTime < t && t <= data.serverTime);
      if (method === "POST" && !crossedPhase && (data.nextAt === 0 || data.allowance)) {
        // Back-to-back placements only need the cell confirmed by the server.
        // Polling still reconciles changes made by other people.
        setBoard(current => {
          if (!current || current.configVersion !== board.configVersion) return current;
          const { areaId, key, color } = data;
          const cells = { ...current.paint[areaId] };
          if (color === null) delete cells[key];
          else cells[key] = color;
          return {
            ...current,
            ...(data.allowance && { allowance: data.allowance, serverTime: data.serverTime }),
            paint: { ...current.paint, [areaId]: cells },
            nextAt: { ...current.nextAt, [areaId]: data.nextAt },
          };
        });
      } else {
        await load();
      }
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the change.");
      return false;
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  return { board, user, pending, error, clockOffset, load, change, onRevision };
}
