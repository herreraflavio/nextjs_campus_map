import { contains, type PixelArea, type XY } from "@/app/types/pixelGrid";

// Do not open a challenge while browsing a wide view of campus. The roof
// needs to be under the zoom anchor and large enough to inspect.
export function focusedRoof(areas: PixelArea[], point: XY, resolution: number, shortEdge: number) {
  const minimum = Math.max(80, Math.min(180, shortEdge * 0.28)) * resolution;
  return areas.find(area => {
    if (!area.polygonId || area.needsSync || !contains(area.vertices, point)) return false;
    const xs = area.vertices.map(p => p[0]), ys = area.vertices.map(p => p[1]);
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) >= minimum;
  })?.polygonId;
}

export function watchRoofZoom(view: __esri.MapView, visible: () => PixelArea[], show: (id: string) => boolean) {
  let resolution = view.resolution;
  let last: string | undefined;
  let anchor: { x: number; y: number } | undefined;
  let gesture = false;
  const host = view.container as HTMLElement;
  const begin = () => { gesture = true; anchor = undefined; };
  const aim = ({ x, y }: { x: number; y: number }) => { gesture = true; anchor = { x, y }; };
  const wheel = view.on("mouse-wheel", aim);
  const double = view.on("double-click", aim);
  // Pinch and the map's zoom buttons use the center if no pointer anchor
  // is available. The initial fit and programmatic navigation stay silent.
  host.addEventListener("pointerdown", begin, true);
  host.addEventListener("keydown", begin, true);
  const settled = view.watch("stationary", stationary => {
    if (!stationary) return;
    const zoomedIn = gesture && view.resolution < resolution * .99;
    resolution = view.resolution;
    const point = anchor ? view.toMap(anchor) : view.center;
    anchor = undefined;
    gesture = false;
    const id = point && focusedRoof(visible(), [point.x, point.y], resolution, Math.min(view.width, view.height));
    if (id !== last) last = undefined;
    if (!id || !zoomedIn || last === id) return;
    if ((view.popup?.visible && view.popup.selectedFeature?.attributes?.id === id) || show(id)) last = id;
  });
  return () => {
    wheel.remove();
    double.remove();
    settled.remove();
    host.removeEventListener("pointerdown", begin, true);
    host.removeEventListener("keydown", begin, true);
  };
}
