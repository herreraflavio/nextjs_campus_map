export const API_DATE_PRESETS = {
  all: "All dates",
  past7: "Past 7 days",
  past30: "Past 30 days",
  past90: "Past 90 days",
} as const;
export type ApiDatePreset = keyof typeof API_DATE_PRESETS;
export function isApiDatePreset(value: unknown): value is ApiDatePreset {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(API_DATE_PRESETS, value);
}

export type ApiSourceTab = { url: string; tabName: string; dateFilter?: ApiDatePreset };

export function normalizeApiSourceTabs(urls: unknown, value: unknown): ApiSourceTab[] {
  const tabs = new Map<string, ApiSourceTab>();
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item?.url !== "string" || typeof item?.tabName !== "string") continue;
      const name = item.tabName.trim().slice(0, 80);
      const url = item.url.trim();
      const tab: ApiSourceTab = { url, tabName: name && name.toLowerCase() !== "home" ? name : "Events" };
      if (isApiDatePreset(item.dateFilter) && item.dateFilter !== "all") tab.dateFilter = item.dateFilter;
      tabs.set(url, tab);
    }
  }
  if (!Array.isArray(urls)) return [];
  return [...new Set(urls.filter((url): url is string => typeof url === "string").map(url => url.trim()).filter(Boolean))]
    .map(url => tabs.get(url) ?? { url, tabName: "Events" });
}

// Stable across source reordering, tab renaming and browser sessions.
export function apiSourceId(url: string): string {
  let hash = 2166136261;
  for (const char of url.trim()) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `api-${(hash >>> 0).toString(36)}`;
}

export function eventKey(attributes: { id?: unknown; sourceUrl?: string }): string {
  return JSON.stringify([attributes.sourceUrl || "", String(attributes.id ?? "")]);
}

// Older saved events used strings or numbers for the fromUser flag.
export function isUserEvent(attributes?: { fromUser?: unknown; sourceUrl?: string }): boolean {
  if (!attributes || attributes.sourceUrl) return false;
  const flag = attributes.fromUser;
  return flag === true || flag === 1 || (typeof flag === "string" && /^(true|1|yes)$/i.test(flag.trim()));
}
