export type MapShareTarget = { location?: string; event?: string; source?: string };

export const PUBLIC_MAP_ORIGIN = process.env.NEXT_PUBLIC_SITE_URL || "https://mapbuilder.ucmercedhub.com";

export function publicMapUrl(mapId: string, target: MapShareTarget, origin: string, route: "share" | "page" = "share"): string {
  const url = new URL(`/${route}/${encodeURIComponent(mapId)}`, origin);
  for (const key of ["location", "event", "source"] as const) {
    if (target[key]) url.searchParams.set(key, target[key]!);
  }
  return url.toString();
}

// Preserve a full-screen viewer and public deep links. Builder URLs, fragments
// and unrelated query parameters should never be sent to a recipient.
export function mapLink(mapId: string, current: URL): string {
  const target = {
    location: current.searchParams.get("location") || undefined,
    event: current.searchParams.get("event") || undefined,
    source: current.searchParams.get("source") || undefined,
  };
  // On Live Server, use the same public site as the builder's embed link.
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(current.hostname);
  return publicMapUrl(mapId, target, local ? PUBLIC_MAP_ORIGIN : current.origin,
    current.pathname.startsWith("/page/") ? "page" : "share");
}

export async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Embedded maps may not have permission to use the Clipboard API.
  }
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw new Error("Clipboard copy failed");
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}

export function graphicShareTarget(attributes: Record<string, any>): MapShareTarget | null {
  if (attributes.event_name && attributes.id != null) {
    return { event: String(attributes.id), source: attributes.sourceId };
  }
  const location = attributes.name?.trim() || attributes.id;
  return location ? { location } : null;
}
