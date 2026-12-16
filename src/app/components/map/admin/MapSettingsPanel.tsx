"use client";

import { useEffect, useRef, useState } from "react";
import Extent from "@arcgis/core/geometry/Extent";
import { useSession } from "next-auth/react";
import { useMapId } from "@/app/context/MapContext";
import { saveMapToServer } from "@/app/helper/saveMap";
import SettingsIcon from "@mui/icons-material/Settings";
import BuilderButton from "../../button/BuilderButton";
import DeleteIcon from "@mui/icons-material/Delete";
import AddIcon from "@mui/icons-material/Add";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Divider,
  IconButton,
  Popper,
  TextField,
  Typography,
} from "@mui/material";

import MapControls, { Constraints } from "../MapControls";
import {
  MapViewRef,
  settingsEvents,
  settingsRef,
} from "../arcgisRefs";
import type {
  FeatureLayerConfig as SharedFeatureLayerConfig,
} from "@/app/types/myTypes";
import { API_DATE_PRESETS, isApiDatePreset, normalizeApiSourceTabs, type ApiSourceTab } from "@/app/types/apiSources";
import { normalizeMapTile } from "@/app/types/mapTile";
import { normalizeMapIcons } from "@/app/types/mapIcons";

export interface FeatureLayerConfig extends SharedFeatureLayerConfig {
  id: string;
}

const DEFAULT_APISOURCES: string[] = [];
const R = 6378137;

function genId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `layer_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeLayers(
  layers: Partial<FeatureLayerConfig>[],
): FeatureLayerConfig[] {
  return [...(layers ?? [])]
    .map((layer, index) => ({
      id: (layer as FeatureLayerConfig).id ?? genId(),
      url: String(layer.url ?? ""),
      index: typeof layer.index === "number" ? layer.index : index,
      outFields: (layer.outFields as string[]) ?? ["*"],
      popupEnabled: !!layer.popupEnabled,
      popupTemplate: layer.popupTemplate as FeatureLayerConfig["popupTemplate"],
    }))
    .sort((a, b) => a.index - b.index);
}

function coerceStringArray(value: any): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function mercatorToLonLat(
  x: string | number,
  y: string | number,
): [number, number] {
  const xFloat = typeof x === "string" ? parseFloat(x) : x;
  const yFloat = typeof y === "string" ? parseFloat(y) : y;
  const lon = (xFloat / R) * (180 / Math.PI);
  const lat =
    (2 * Math.atan(Math.exp(yFloat / R)) - Math.PI / 2) * (180 / Math.PI);
  return [lon, lat];
}

function lonLatToMercator(
  lon: string | number,
  lat: string | number,
): [number, number] {
  const lonFloat = typeof lon === "string" ? parseFloat(lon) : lon;
  const latFloat = typeof lat === "string" ? parseFloat(lat) : lat;
  const x = lonFloat * (Math.PI / 180) * R;
  const latRad = latFloat * (Math.PI / 180);
  const y = R * Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  return [x, y];
}

export default function MapSettingsPanel({ canEdit = false }: { canEdit?: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [openSettings, setOpenSettings] = useState(false);
  const [icons, setIcons] = useState(() => normalizeMapIcons());
  const [pixelEditorReady, setPixelEditorReady] = useState(false);
  const [center, setCenter] = useState({ x: "", y: "" });
  const [zoom, setZoom] = useState(10);
  const [layers, setLayers] = useState<FeatureLayerConfig[]>([]);
  const [mapTile, setMapTile] = useState<string | null>(null);
  const [mapTileVisible, setMapTileVisible] = useState(true);
  const [baseMap, setBaseMap] = useState<string | null>(null);
  const [apiSources, setApiSources] = useState<string[]>(DEFAULT_APISOURCES);
  const [sourceTabs, setSourceTabs] = useState<ApiSourceTab[]>([]);
  function updateSourceTab(url: string, patch: Partial<ApiSourceTab>) {
    setSourceTabs(prev => [
      ...prev.filter(source => source.url !== url),
      { url, tabName: "Events", ...prev.find(source => source.url === url), ...patch },
    ]);
  }
  const [fieldNameById, setFieldNameById] = useState<Record<string, string>>(
    {},
  );
  const [constraints, setConstraints] = useState<Constraints>({
    xmin: "",
    ymin: "",
    xmax: "",
    ymax: "",
  });

  const { data: session } = useSession();
  const userEmail = session?.user?.email;
  const mapId = useMapId();

  useEffect(() => {
    const sync = (event: Event) => setPixelEditorReady((event as CustomEvent<boolean>).detail);
    settingsEvents.addEventListener("pixel-editor-ready", sync);
    return () => settingsEvents.removeEventListener("pixel-editor-ready", sync);
  }, []);

  function setMapCenterInViewSR(x: number, y: number) {
    const sr = MapViewRef.current?.spatialReference ?? {
      wkid: 3857,
      latestWkid: 3857,
    };
    settingsRef.current.center = { spatialReference: sr, x, y } as any;
  }

  const handleCapture = (type: "center" | "zoom" | "constraints") => {
    const view = MapViewRef.current;
    if (!view) return;

    if (type === "center") {
      const { x, y } = view.center;
      const [lon, lat] = mercatorToLonLat(x, y);
      setCenter({ x: lon.toFixed(6), y: lat.toFixed(6) });
    }

    if (type === "zoom") {
      setZoom(view.zoom);
    }

    if (type === "constraints") {
      const ext = view.extent;
      if (!ext) return;

      const [minLon, minLat] = mercatorToLonLat(ext.xmin, ext.ymin);
      const [maxLon, maxLat] = mercatorToLonLat(ext.xmax, ext.ymax);

      setConstraints({
        xmin: minLon.toFixed(6),
        ymin: minLat.toFixed(6),
        xmax: maxLon.toFixed(6),
        ymax: maxLat.toFixed(6),
      });
    }
  };

  const toggleSettings = () => {
    const view = MapViewRef.current;

    if (!openSettings && view) {
      const c = settingsRef.current.center as { x: number; y: number };
      const [lon, lat] = Math.abs(c.x) <= 180 && Math.abs(c.y) <= 90 ? [c.x, c.y] : mercatorToLonLat(c.x, c.y);
      setCenter({ x: String(lon), y: String(lat) });
      setZoom(settingsRef.current.zoom);

      const cons = settingsRef.current.constraints;
      if (cons) {
        const [minLon, minLat] = mercatorToLonLat(cons.xmin, cons.ymin);
        const [maxLon, maxLat] = mercatorToLonLat(cons.xmax, cons.ymax);
        setConstraints({
          xmin: String(minLon),
          ymin: String(minLat),
          xmax: String(maxLon),
          ymax: String(maxLat),
        });
      } else {
        setConstraints({ xmin: "", ymin: "", xmax: "", ymax: "" });
      }

      const featureLayers = normalizeLayers(
        (settingsRef.current.featureLayers ??
          []) as Partial<FeatureLayerConfig>[],
      );
      setLayers(featureLayers);
      setMapTile(settingsRef.current.mapTile);
      setMapTileVisible(settingsRef.current.mapTileVisible !== false);
      setIcons(normalizeMapIcons(settingsRef.current.mapIcons));
      setBaseMap(settingsRef.current.baseMap);

      const fromRef = coerceStringArray((settingsRef.current as any).apiSources);
      setApiSources(fromRef.length > 0 ? fromRef : DEFAULT_APISOURCES);
      setSourceTabs(normalizeApiSourceTabs(fromRef, settingsRef.current.apiSourceTabs));
    }

    setOpenSettings((isOpen) => !isOpen);
  };

  const applySettings = () => {
    const view = MapViewRef.current;
    if (!view) return;

    const { xmin, ymin, xmax, ymax } = constraints;

    let finalExtent = null;
    if (xmin && ymin && xmax && ymax) {
      const [mercMinX, mercMinY] = lonLatToMercator(xmin, ymin);
      const [mercMaxX, mercMaxY] = lonLatToMercator(xmax, ymax);

      finalExtent = new Extent({
        xmin: mercMinX,
        ymin: mercMinY,
        xmax: mercMaxX,
        ymax: mercMaxY,
        spatialReference: view.spatialReference,
      });

      view.constraints.geometry = finalExtent;
    } else {
      view.constraints.geometry = null as any;
    }

    settingsRef.current.zoom = zoom;

    const [mercX, mercY] = lonLatToMercator(center.x, center.y);
    setMapCenterInViewSR(mercX, mercY);

    settingsRef.current.constraints = finalExtent
      ? {
          xmin: finalExtent.xmin,
          ymin: finalExtent.ymin,
          xmax: finalExtent.xmax,
          ymax: finalExtent.ymax,
        }
      : (null as any);

    const layersSorted = normalizeLayers(layers);
    settingsRef.current.featureLayers = layersSorted;
    settingsRef.current.mapTile = normalizeMapTile(mapTile);
    settingsRef.current.mapTileVisible = mapTileVisible;
    settingsRef.current.mapIcons = icons;
    settingsRef.current.baseMap = baseMap;

    const cleaned = apiSources.map((s) => s.trim()).filter(Boolean);
    const withFallback = cleaned.length > 0 ? cleaned : DEFAULT_APISOURCES;
    const deduped = Array.from(new Set(withFallback));
    (settingsRef.current as any).apiSources = deduped;
    const apiSourceTabs = normalizeApiSourceTabs(deduped, sourceTabs);
    settingsRef.current.apiSourceTabs = apiSourceTabs;
    settingsEvents.dispatchEvent(new Event("change"));

    if (userEmail) {
      const s = settingsRef.current as any;
      saveMapToServer(mapId, userEmail, {
        zoom: s.zoom,
        center: [s.center.x, s.center.y] as [number, number],
        constraints: s.constraints,
        featureLayers: layersSorted,
        mapTile: s.mapTile,
        mapTileVisible,
        mapIcons: icons,
        baseMap,
        apiSources: deduped,
        apiSourceTabs,
      });
    }

    setOpenSettings(false);
  };

  useEffect(() => {
    const sync = () => {
      const s = settingsRef.current as any;

      const [lon, lat] = Math.abs(s.center.x) <= 180 && Math.abs(s.center.y) <= 90
        ? [s.center.x, s.center.y] : mercatorToLonLat(s.center.x, s.center.y);
      setCenter({ x: String(lon), y: String(lat) });
      setLayers(
        normalizeLayers((s.featureLayers ?? []) as Partial<FeatureLayerConfig>[]),
      );
      setMapTile(s.mapTile);
      setMapTileVisible(s.mapTileVisible !== false);
      setIcons(normalizeMapIcons(s.mapIcons));
      setBaseMap(s.baseMap);
      setZoom(s.zoom);

      const fromRef = coerceStringArray(s.apiSources);
      setApiSources(fromRef.length > 0 ? fromRef : DEFAULT_APISOURCES);
      setSourceTabs(normalizeApiSourceTabs(fromRef, s.apiSourceTabs));

      if (s.constraints) {
        const [minLon, minLat] = mercatorToLonLat(
          s.constraints.xmin,
          s.constraints.ymin,
        );
        const [maxLon, maxLat] = mercatorToLonLat(
          s.constraints.xmax,
          s.constraints.ymax,
        );
        setConstraints({
          xmin: String(minLon),
          ymin: String(minLat),
          xmax: String(maxLon),
          ymax: String(maxLat),
        });
      }
    };

    settingsEvents.addEventListener("change", sync);
    sync();

    return () => settingsEvents.removeEventListener("change", sync);
  }, []);

  return (
    <>
      <BuilderButton
        ref={trigger}
        icon={<SettingsIcon />}
        aria-label="Map settings"
        aria-expanded={openSettings}
        aria-controls={openSettings ? "map-settings" : undefined}
        onClick={toggleSettings}
      >
        Settings
      </BuilderButton>

      <Popper
        open={openSettings}
        anchorEl={trigger.current}
        placement="bottom-end"
        modifiers={[{ name: "offset", options: { offset: [0, 10] } },
          { name: "preventOverflow", options: { padding: 8 } }]}
        sx={{ zIndex: 2100 }}
      >
        <Box
          id="map-settings"
          role="region"
          aria-label="Map Settings"
          sx={{
            bgcolor: "background.paper",
            color: "text.primary",
            border: 1,
            borderColor: "divider",
            borderRadius: 1,
            boxShadow: 4,
            p: 1,
            boxSizing: "border-box",
            width: "min(330px, calc(100vw - 16px))",
            maxHeight: "min(520px, calc(100dvh - 80px))",
            overflow: "auto",
          }}
        >
          <Box
            display="flex"
            justifyContent="space-between"
            alignItems="center"
          >
            <div>╔═</div>
            <Typography variant="h6">Map Settings</Typography>
            <div>═╗</div>
          </Box>

          <Box mt={1}>
            {canEdit && (
              <>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Appearance</Typography>
                <Button size="small" variant="outlined" sx={{ mt: 1 }} onClick={() => {
                  settingsEvents.dispatchEvent(new Event("edit-top-bar"));
                  setOpenSettings(false);
                }}>
                  Edit Map Top Bar
                </Button>
                <Button size="small" variant="outlined" sx={{ mt: 1 }} onClick={() => {
                  settingsEvents.dispatchEvent(new Event("edit-sidebar-colors"));
                  setOpenSettings(false);
                }}>
                  Edit Sidebar Colors
                </Button>
                <Button size="small" variant="outlined" sx={{ mt: 1 }} onClick={() => {
                  settingsEvents.dispatchEvent(new Event("edit-popup-colors"));
                  setOpenSettings(false);
                }}>
                  Edit Popup Colors
                </Button>
                <Divider sx={{ my: 2 }} />
              </>
            )}
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Map icons</Typography>
            {([["calendar", "Calendar filters"], ["directions", "Turn-by-turn directions"]] as const)
              .map(([key, label]) => (
                <FormControlLabel key={key} sx={{ display: "flex", ml: 0 }} label={label}
                  control={<Checkbox size="small" checked={icons[key]}
                    onChange={(_, checked) => setIcons(current => ({ ...current, [key]: checked }))} />} />
              ))}
            {canEdit && (
              <Button size="small" variant="outlined" sx={{ mt: 1 }} disabled={!pixelEditorReady} onClick={() => {
                settingsEvents.dispatchEvent(new Event("edit-pixel-areas"));
                setOpenSettings(false);
              }}>Manage pixel areas</Button>
            )}
            <Divider sx={{ my: 2 }} />
            <MapControls
              centerX={center.x}
              centerY={center.y}
              onCenterChange={(field, value) =>
                setCenter((prev) => ({ ...prev, [field]: value }))
              }
              zoom={zoom}
              onZoomChange={setZoom}
              constraints={constraints}
              onConstraintChange={(field, value) =>
                setConstraints((prev) => ({ ...prev, [field]: value }))
              }
              layers={layers}
              setLayers={setLayers}
              fieldNameById={fieldNameById}
              setFieldNameById={setFieldNameById}
              mapTile={mapTile}
              setMapTile={setMapTile}
              mapTileVisible={mapTileVisible}
              setMapTileVisible={setMapTileVisible}
              baseMap={baseMap}
              setBaseMap={setBaseMap}
              onCapture={handleCapture}
            />

            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              API Sources
            </Typography>
            <Box sx={{ mt: 1 }}>
              {apiSources.map((url, idx) => (
                <Box
                  key={idx}
                  sx={{ display: "flex", gap: 1, alignItems: "flex-start", mt: 2 }}
                >
                  <Box sx={{ flex: 1, minWidth: 0, display: "grid", gap: 1 }}>
                  <TextField
                    label={`API Source ${idx + 1}`}
                    value={url}
                    onChange={(e) => {
                      setSourceTabs(prev => prev.map(source => source.url === url ? { ...source, url: e.target.value } : source));
                      setApiSources((prev) =>
                        prev.map((value, i) =>
                          i === idx ? e.target.value : value,
                        ),
                      );
                    }}
                    size="small"
                    fullWidth
                  />
                  <TextField
                    label={`Tab name ${idx + 1}`}
                    value={sourceTabs.find(source => source.url === url)?.tabName ?? "Events"}
                    onChange={event => updateSourceTab(url, { tabName: event.target.value })}
                    error={sourceTabs.find(source => source.url === url)?.tabName.trim().toLowerCase() === "home"}
                    helperText={sourceTabs.find(source => source.url === url)?.tabName.trim().toLowerCase() === "home"
                      ? "Choose a name other than Home." : "Sources with the same name share a tab."}
                    inputProps={{ maxLength: 80 }}
                    size="small"
                    fullWidth
                  />
                  <TextField
                    select
                    label="Default date filter"
                    value={sourceTabs.find(source => source.url === url)?.dateFilter ?? "all"}
                    onChange={event => {
                      const dateFilter = event.target.value;
                      if (isApiDatePreset(dateFilter)) updateSourceTab(url, { dateFilter });
                    }}
                    slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
                    helperText="Applies to this source’s pins and list. Rolling dates include today in Pacific time."
                    size="small"
                    fullWidth
                  >
                    {Object.entries(API_DATE_PRESETS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </TextField>
                  </Box>
                  <IconButton
                    aria-label={`Remove API source ${idx + 1}`}
                    onClick={() =>
                      setApiSources((prev) =>
                        prev.filter((_, i) => i !== idx),
                      )
                    }
                    size="small"
                  >
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
              ))}
              <Box sx={{ display: "flex", gap: 1, mt: 1 }}>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setApiSources((prev) => [...prev, ""])}
                  startIcon={<AddIcon />}
                >
                  Add
                </Button>
                <Button
                  size="small"
                  variant="text"
                  onClick={() => { setApiSources(DEFAULT_APISOURCES); setSourceTabs([]); }}
                  startIcon={<RestartAltIcon />}
                >
                  Reset defaults
                </Button>
              </Box>
            </Box>
          </Box>

          <Box display="flex" justifyContent="flex-end" mt={2}>
            <Button onClick={toggleSettings}>Cancel</Button>
            <Button variant="contained" onClick={applySettings} sx={{ ml: 1 }}
              disabled={sourceTabs.some(source => apiSources.includes(source.url) && source.tabName.trim().toLowerCase() === "home")}>
              Apply All Edits
            </Button>
          </Box>
        </Box>
      </Popper>
    </>
  );
}
