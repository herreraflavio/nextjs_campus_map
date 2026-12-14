export const DEFAULT_MAP_TILE =
  "https://tiles.flavioherrera.com/v12/{level}/{col}/{row}.png";

// Legacy maps may omit the setting. An explicit blank or null disables the overlay.
export function normalizeMapTile(value: unknown): string {
  if (value === null) return "";
  return typeof value === "string" ? value.trim() : DEFAULT_MAP_TILE;
}
