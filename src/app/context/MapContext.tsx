// context/MapContext.tsx
"use client";

import { createContext, useContext, useState } from "react";
import type { PixelArea } from "@/app/types/pixelGrid";

const MapContext = createContext<string | null>(null);
// The sidebar shares the map's boundary metadata, without a second board
// poll or exposing pixel changes to unrelated map components.
const Areas = createContext<PixelArea[]>([]);
const PublishAreas = createContext<(areas: PixelArea[]) => void>(() => {});
export const useMapAreas = () => useContext(Areas);
export const usePublishAreas = () => useContext(PublishAreas);

export const useMapId = () => {
  const context = useContext(MapContext);
  if (context === null)
    throw new Error("useMapId must be used within MapProvider");
  return context;
};

export const MapProvider = ({
  mapId,
  children,
}: {
  mapId: string;
  children: React.ReactNode;
}) => {
  const [areas, setAreas] = useState<PixelArea[]>([]);
  return <MapContext.Provider value={mapId}>
    <PublishAreas.Provider value={setAreas}>
      <Areas.Provider value={areas}>{children}</Areas.Provider>
    </PublishAreas.Provider>
  </MapContext.Provider>;
};
