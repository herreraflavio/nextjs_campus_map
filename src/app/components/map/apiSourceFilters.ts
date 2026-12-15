import type { ApiDatePreset } from "@/app/types/apiSources";
import type { CampusEvent } from "./arcgisRefs";

export type SourceFilter = {
  query?: string;
  dateFilter?: ApiDatePreset | "custom";
  from?: string;
  to?: string;
};

const campusDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
});

export function campusToday(now = new Date()) {
  const parts = Object.fromEntries(campusDate.formatToParts(now).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const days = { past7: 7, past30: 30, past90: 90 };

function dateBounds(filter: SourceFilter, today: string) {
  const preset = filter.dateFilter;
  if (!preset || preset === "all") return {};
  if (preset === "custom") return { from: filter.from, to: filter.to };
  // Subtract calendar days, independent of DST or the viewer's time zone.
  const start = new Date(today + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - days[preset] + 1);
  return { from: start.toISOString().slice(0, 10), to: today };
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// API graphics are replaced on refresh. Let old records and their search text
// be collected together, and always read editable events from their current fields.
const searchIndex = new WeakMap<Partial<CampusEvent>, string>();
function searchableText(event: Partial<CampusEvent>) {
  const cached = searchIndex.get(event);
  if (cached !== undefined) return cached;
  const text = normalize([
    event.event_name, event.location, event.location_at, event.description, event.names?.join(" "),
    event.date, event.startAt, event.endAt, event.id,
  ].join(" "));
  if (event.sourceUrl) searchIndex.set(event, text);
  return text;
}

export function createSourceMatcher(filter: SourceFilter, today: string) {
  const words = (filter.query ?? "").split(/\s+/).map(normalize).filter(Boolean);
  const { from, to } = dateBounds(filter, today);
  if (!from && !to && !words.length) return () => true;
  function matches(event: Partial<CampusEvent>) {
    if (from || to) {
      const date = String(event.date ?? "").match(/^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/)?.[1];
      if (!date || (from && date < from) || (to && date > to)) return false;
      const time = Date.parse(date);
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return false;
    }
    if (!words.length) return true;
    const text = searchableText(event);
    return words.every(word => text.includes(word));
  }
  // Map zoom and rotation also reapply visibility. Reuse this filter's result
  // for each immutable API record until the next filter or feed change.
  const results = new WeakMap<Partial<CampusEvent>, boolean>();
  return (event: Partial<CampusEvent>) => {
    if (!event.sourceUrl) return matches(event);
    const cached = results.get(event);
    if (cached !== undefined) return cached;
    const match = matches(event);
    results.set(event, match);
    return match;
  };
}
