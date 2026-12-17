import type { PixelArea } from "@/app/types/pixelGrid";

const guide: __esri.HighlightOptionsProperties = {
  name: "pixel-boundary", color: "#ffffff", fillOpacity: 0.13, haloColor: "#08285e", haloOpacity: 1,
};

// Highlight the editable graphics themselves so the outline follows each
// vertex without ever becoming part of the saved or printed symbol.
export function highlightSketchBoundaries(
  view: __esri.MapView,
  layer: __esri.GraphicsLayer,
  areas: PixelArea[],
) {
  const ids = new Set(areas.flatMap(a => a.polygonId && a.borderWidth === 0 ? [a.polygonId] : []));
  if (!ids.size) return;
  const polygons = layer.graphics.toArray().filter(g =>
    g.geometry?.type === "polygon" && ids.has(g.attributes?.id));
  if (!polygons.length) return;

  let disposed = false;
  let highlight: __esri.Handle | undefined;
  void view.whenLayerView(layer).then(layerView => {
    if (disposed) return;
    // The default cyan highlight blends into light blue building tiles.
    if (!view.highlights.some(style => style.name === guide.name)) {
      view.highlights.add(guide as __esri.HighlightOptions);
    }
    highlight = layerView.highlight(polygons, { name: guide.name });
  }).catch(error => {
    if (!disposed && !view.destroyed) console.warn("Could not highlight pixel boundaries", error);
  });
  return () => {
    disposed = true;
    highlight?.remove();
  };
}
