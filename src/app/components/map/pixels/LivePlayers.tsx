"use client";

import { memo, useLayoutEffect, useMemo, useRef } from "react";
import type { PixelBoard } from "@/app/types/pixelGrid";
import { MapViewRef } from "../arcgisRefs";
import { usePresence, type Peer } from "./usePresence";
import s from "./LivePlayers.module.css";

// Original 16-unit silhouettes. A short map-specific alias is all other
// viewers see, including when a player signs in to paint.
const animals = [
  ["Fox", "#ff9b62", "M2 2h2v2h2v1h4V4h2V2h2v9h-2v1h-2v2H6v-2H4v-1H2z"],
  ["Frog", "#65dca4", "M3 3h3v1h1v2h2V4h1V3h3v1h1v4h1v4h-2v1H3v-1H1V8h1V4h1z"],
  ["Owl", "#b9a3ff", "M2 3h2v1h8V3h2v8h-2v2h-2v1H6v-1H4v-2H2z"],
  ["Bear", "#e4b083", "M2 3h3v2h6V3h3v4h-1v1h1v4h-2v2H4v-2H2V8h1V7H2z"],
  ["Bunny", "#ffacca", "M3 1h3v5h4V1h3v7h1v4h-2v2H4v-2H2V8h1z"],
  ["Cat", "#93ccff", "M2 2h1v1h1v1h1v1h6V4h1V3h1V2h1v10h-2v2H4v-2H2z"],
  ["Panda", "#e5ecff", "M1 4h4v1h6V4h4v4h-2v1h1v3h-2v2H4v-2H2V9h1V8H1z"],
  ["Chick", "#ffdc65", "M7 2h2v2h2v1h2v2h1v5h-2v2H4v-2H2V7h1V5h2V4h2z"],
] as const;
const names = ["Sunny", "Luna", "Dusk", "Misty", "Poppy", "Cloud", "River", "Cedar",
  "Clover", "Sage", "Alpine", "Maple", "Snow", "Lake", "Coral", "Star"];

function alias(id: string) {
  const [animal, color, shape] = animals[parseInt(id[0], 16) % animals.length];
  const name = names[parseInt(id[1], 16)] + " " + animal + " " + id.slice(2, 5).toUpperCase();
  return { name, animal, color, shape };
}

function Avatar({ id, self }: { id: string; self: boolean }) {
  const { name, animal, color, shape } = alias(id);
  const label = (self ? "You · " : "") + name;
  return <span className={s.avatar} title={label} role="img" aria-label={label}>
    <svg viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
      <path fill={color} d={shape} />
      {animal === "Panda" && <path fill="#33465b" d="M1 4h4v3H1zM11 4h4v3h-4z" />}
      <path fill="#fff" d="M3 7h4v4H3zM9 7h4v4H9z" />
      <path fill="#162745" d="M5 8h2v2H5zM9 8h2v2H9z" />
      <path fill={animal === "Owl" || animal === "Chick" ? "#ef773d" : "#28334f"} d="M7 11h2v1H7z" />
    </svg>
  </span>;
}

function RemotePointers({ peers }: { peers: Peer[] }) {
  const overlay = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = MapViewRef.current as __esri.MapView;
    const layer = overlay.current;
    if (!view || !layer) return;
    const position = (animate: boolean) => {
      const labels: { x: number; y: number }[] = [];
      peers.forEach(({ point }, i) => {
        const el = layer.children[i] as HTMLElement;
        if (!el || !point || !view.center) return;
        const world = view.center.clone();
        world.x = point[0];
        world.y = point[1];
        const p = view.toScreen(world);
        const outside = !p || p.x < 0 || p.y < 0 || p.x > view.width || p.y > view.height;
        el.hidden = outside;
        if (outside) return;
        // Multiple labels must move together to their reserved positions.
        // Independent CSS transitions can cross between two clear layouts.
        el.style.transitionDuration = animate && peers.length === 1 && el.style.transform ? "280ms" : "0s";
        el.style.transform = "translate3d(" + p.x + "px," + p.y + "px,0)";
        // Reserve space for the longest alias without measuring DOM text
        // during pans. Keep pointing at the exact cell even in a crowd.
        const width = 128, height = 24;
        const placed = [0, 1, 2, 3].some(corner => {
          const left = corner % 2 === 1, above = corner >= 2;
          const x = left ? p.x - width : p.x + 10;
          const y = above ? p.y - height : p.y + 16;
          if (x < 0 || y < 0 || x + width > view.width || y + height > view.height) return false;
          if (labels.some(l => Math.abs(l.x - x) < width && Math.abs(l.y - y) < height)) return false;
          labels.push({ x, y });
          el.dataset.left = String(left);
          el.dataset.above = String(above);
          return true;
        });
        el.querySelector("span")!.hidden = !placed;
      });
    };
    position(true);
    const handle = view.watch(["extent", "rotation", "size"], () => position(false));
    return () => handle.remove();
  }, [peers]);
  return <div ref={overlay} className={s.pointers} aria-hidden="true">
    {peers.map(peer => <div key={peer.id} className={s.pointer}>
      <svg width="17" height="20" viewBox="0 0 17 20">
        <path fill="#465261" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" d="M1 1L15 11L8 12L4 18Z" />
      </svg>
      <span>{alias(peer.id).name}</span>
    </div>)}
  </div>;
}

export default memo(function LivePlayers({ paint, onRevision }: {
  paint: PixelBoard["paint"]; onRevision: (version: number) => void;
}) {
  const live = usePresence(onRevision);
  const total = useMemo(() => Object.values(paint).reduce((sum, cells) => sum + Object.keys(cells).length, 0), [paint]);
  const others = live?.peers.filter(p => p.id !== live.self) ?? [];
  const avatars = live ? [live.self, ...others.map(p => p.id).sort()].slice(0, 4) : [];
  const pointers = others.filter(p => p.point).slice(0, 16).sort((a, b) => a.id.localeCompare(b.id));
  return <>
    {pointers.length > 0 && <RemotePointers peers={pointers} />}
    <div className={s.stats} aria-label="Live map activity" role="group">
      {live && <>
        <div className={s.faces}>
          {avatars.map(id => <Avatar key={id} id={id} self={live.self === id} />)}
        </div>
        <span className={s.online}>{live.online.toLocaleString("en-US")} online</span>
      </>}
      <span>{total.toLocaleString("en-US")} {total === 1 ? "pixel" : "pixels"}</span>
    </div>
  </>;
});
