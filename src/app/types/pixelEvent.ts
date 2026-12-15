import type { PixelArea } from "./pixelGrid";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const WHITE = "#ffffff";
export const EVENT_COLORS = [
  "#6d001a", "#be0039", "#ff4500", "#ffa800", "#ffd635", "#fff8b8", "#00a368", "#00cc78",
  "#7eed56", "#00756f", "#009eaa", "#00ccc0", "#2450a4", "#3690ea", "#51e9f4", "#493ac1",
  "#6a5cff", "#94b3ff", "#811e9f", "#b44ac0", "#e4abff", "#de107f", "#ff3881", "#ff99aa",
  "#6d482f", "#9c6926", "#ffb470", "#000000", "#515252", "#898d90", "#d4d7d9", WHITE,
];

export type PixelEvent = {
  name: string;
  credit?: string;
  archiveStartAt?: number;
  startAt: number;
  endAt: number;
  whiteAt: number;
  limit: number;
  seconds: number;
  allowGuests?: boolean;
  unlocks: Record<string, number>;
};

export type Allowance = { remaining: number; nextAt: number; refills: number[] };
export type SnapshotInfo = { version: number; at: number; kind: "manual" | "hourly" | "color" };

export function eventRoofs<T extends Pick<PixelArea, "id">>(
  event: Pick<PixelEvent, "startAt" | "unlocks">, areas: T[], now: number,
) {
  if (now < event.startAt) {
    const first = Math.min(...Object.values(event.unlocks));
    return areas.filter(area => event.unlocks[area.id] === first);
  }
  return areas.filter(area => event.unlocks[area.id] <= now);
}

export type RoofExtent = { xmin: number; ymin: number; xmax: number; ymax: number };

// Share the same Web Mercator framing for the first view and the timer's fit button.
export function roofExtent(areas: Pick<PixelArea, "vertices">[]): RoofExtent | undefined {
  if (!areas.length) return;
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  for (const area of areas) {
    for (const [x, y] of area.vertices) {
      xmin = Math.min(xmin, x);
      ymin = Math.min(ymin, y);
      xmax = Math.max(xmax, x);
      ymax = Math.max(ymax, y);
    }
  }
  if (!(xmin < xmax && ymin < ymax)) return;
  const padding = areas.length === 1 ? 0.325 : 0.125;
  const dx = (xmax - xmin) * padding, dy = (ymax - ymin) * padding;
  return { xmin: xmin - dx, ymin: ymin - dy, xmax: xmax + dx, ymax: ymax + dy };
}

export function phaseAt(event: PixelEvent, now: number) {
  if (now < event.startAt) return "waiting";
  if (now >= event.endAt) return "closed";
  return now >= event.whiteAt ? "white" : "color";
}

export function validRate(limit: number, seconds: number) {
  return Number.isInteger(limit) && limit >= 1 && limit <= 500 &&
    Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400;
}

const pacific = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

// datetime-local omits the time zone. A map owner may be editing from anywhere.
export function pacificInput(at: number) {
  const parts = Object.fromEntries(pacific.formatToParts(at).map(p => [p.type, p.value]));
  return parts.year + "-" + parts.month + "-" + parts.day + "T" +
    parts.hour + ":" + parts.minute + ":" + parts.second;
}

export function parsePacific(value: string) {
  const full = value.length === 16 ? value + ":00" : value;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(full)) return null;
  const time = Date.parse(full + "Z");
  if (!Number.isFinite(time)) return null;
  // Round-trip both PDT and PST. A missing or repeated hour needs a different time.
  const matches = [time + 7 * HOUR, time + 8 * HOUR].filter(at => pacificInput(at) === full);
  return matches.length === 1 ? matches[0] : null;
}

export function rescheduleEvent(event: PixelEvent, startAt: number, whiteAt: number, endAt: number) {
  const waves = [...new Set(Object.values(event.unlocks))].sort((a, b) => a - b);
  if (![startAt, whiteAt, endAt].every(t => Number.isSafeInteger(t) && t >= 0 && t <= 253402300799999) ||
      startAt >= whiteAt || whiteAt >= endAt || whiteAt - startAt < waves.length) return null;
  // Retain each building's group, including ties, across the new color window.
  const times = new Map(waves.map((at, i) => [at, startAt + Math.floor((whiteAt - startAt) * i / waves.length)]));
  const unlocks = Object.fromEntries(Object.entries(event.unlocks).map(([id, at]) => [id, times.get(at)!]));
  return { ...event, startAt, whiteAt, endAt, unlocks, archiveStartAt: event.archiveStartAt ?? event.startAt };
}

// One rolling window per player across all buildings. A used pixel becomes
// available again exactly one window after its placement.
export function allowanceAt(event: PixelEvent, recent: number[], now: number) {
  const duration = event.seconds * 1000;
  const times = recent.filter(t => t > now - duration);
  const remaining = Math.max(0, event.limit - times.length);
  const refills = times.slice(-event.limit).map(t => t + duration);
  const nextAt = remaining ? 0 : refills[0];
  return { times, allowance: { remaining, nextAt, refills } };
}

export function checkpointDue(event: PixelEvent, previous: number | undefined, now: number) {
  if (previous == null) return null;
  if (previous < event.whiteAt && now >= event.whiteAt) return "color";
  return Math.floor((now - event.startAt) / HOUR) > Math.floor((previous - event.startAt) / HOUR)
    ? "hourly" : null;
}

export function eventDate(at: number, time = true) {
  return new Date(at).toLocaleString("en-US", {
    timeZone: "America/Los_Angeles", month: "short", day: "numeric",
    ...(time ? { hour: "numeric", minute: "2-digit", ...(at % 60000 && { second: "2-digit" as const }),
      timeZoneName: "short" } : {}),
  });
}

export function countdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86400);
  const clock = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
  return (days ? days + "d " : "") + clock;
}
