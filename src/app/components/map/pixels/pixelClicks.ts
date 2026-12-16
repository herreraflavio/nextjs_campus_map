import type { XY } from "@/app/types/pixelGrid";

export type PixelPick = (point: XY, action: "select" | "place") => void;

export function watchPixelClicks(
  view: __esri.MapView,
  pick: PixelPick | null,
  openLabel: (x: number, y: number) => boolean,
) {
  const select = view.on("click", event => {
    if (event.button !== 0) return;
    if (openLabel(event.x, event.y)) {
      event.stopPropagation();
      return;
    }
    if (!pick || !event.mapPoint) return;
    event.stopPropagation();
    if (view.popup?.visible) view.closePopup();
    pick([event.mapPoint.x, event.mapPoint.y], "select");
  });

  // ArcGIS recognizes clicks after release, excluding drags and holds.
  // Only secondary mouse clicks skip the double-click delay.
  const place = pick && view.on("immediate-click", event => {
    if (event.button !== 2 || event.native?.pointerType !== "mouse" || !event.mapPoint) return;
    event.stopPropagation();
    if (view.popup?.visible) view.closePopup();
    pick([event.mapPoint.x, event.mapPoint.y], "place");
  });

  return () => {
    select.remove();
    place?.remove();
  };
}
