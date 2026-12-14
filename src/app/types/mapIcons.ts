export type MapIcons = { calendar: boolean; directions: boolean };

export function normalizeMapIcons(value?: Partial<MapIcons> | null): MapIcons {
  return { calendar: value?.calendar !== false, directions: value?.directions !== false };
}
