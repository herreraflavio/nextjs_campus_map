"use client";

import { useEffect, useRef, useState } from "react";
import { Popover, Switch } from "@mui/material";
import LayersOutlinedIcon from "@mui/icons-material/LayersOutlined";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import { MapViewRef, settingsEvents, settingsRef } from "./arcgisRefs";
import styles from "./BasemapPicker.module.css";

const currentOption = { id: "current", name: "Current" } as const;
const lightGray = { id: "arcgis/light-gray", name: "Light gray" } as const;
const presets = [
  { id: "arcgis/dark-gray", name: "Dark gray" },
  { id: "osm/standard", name: "OpenStreetMap" },
  { id: "arcgis/imagery/standard", name: "Satellite imagery" },
] as const;
type Choice = typeof presets[number]["id"] | typeof currentOption.id | typeof lightGray.id;

async function loadStyle(id: Exclude<Choice, "current">) {
  const Basemap = await new Promise<typeof __esri.Basemap>((resolve, reject) => {
    (window as any).require(["esri/Basemap"], resolve, reject);
  });
  const base = new Basemap({ style: { id } });
  await base.loadAll();
  if (!base.baseLayers.length) throw new Error("Basemap has no layers.");
  return base;
}

function CampusOverlay({ layer }: { layer: __esri.Layer }) {
  const [visible, setVisible] = useState(layer.visible);
  return (
    <label className={styles.overlay}>
      Campus map graphic
      <Switch checked={visible} onChange={(_, checked) => {
        layer.visible = checked;
        setVisible(checked);
      }} />
    </label>
  );
}

export default function BasemapPicker() {
  const view: __esri.MapView = MapViewRef.current;
  const map = view?.map;
  const campus = map?.findLayerById("campus-xyz") ?? map?.findLayerById("campus-tiles");
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState<Choice>("current");
  const [loading, setLoading] = useState<Choice | null>(null);
  const [failed, setFailed] = useState(false);
  const current = useRef(map?.basemap);
  const [savedId, setSavedId] = useState(settingsRef.current.baseMap);
  const request = useRef(0);
  // If the saved style is already listed, check that tile and keep light
  // gray available in the first slot instead of listing the style twice.
  const preset = presets.find(option => option.id === savedId);
  const options = [preset ? lightGray : currentOption, ...presets];
  const active = selected === "current" && preset ? preset.id : selected;

  useEffect(() => {
    if (!map) return;
    function sync() {
      if (!map) return;
      // A builder change to the saved basemap resets the background choice.
      const next = settingsRef.current.baseMap;
      if (savedId !== next) {
        request.current++;
        setSavedId(next);
        map.basemap = next || "arcgis/nova";
        current.current = map.basemap;
        setSelected("current");
        setLoading(null);
      }
    }
    settingsEvents.addEventListener("change", sync);
    return () => {
      request.current++;
      settingsEvents.removeEventListener("change", sync);
    };
  }, [map, savedId]);

  function close() {
    request.current++;
    setLoading(null);
    setFailed(false);
    setAnchor(null);
  }

  async function choose(id: Choice) {
    if (!map || selected === id) return close();
    const attempt = ++request.current;
    setLoading(id);
    setFailed(false);
    try {
      const base = id === "current" ? current.current : await loadStyle(id);
      if (attempt !== request.current || view.destroyed) return;
      if (!base) throw new Error("No default basemap.");
      map.basemap = base;
      setSelected(id);
      close();
    } catch {
      if (attempt !== request.current) return;
      setLoading(null);
      setFailed(true);
    }
  }

  return <>
    <button type="button" aria-label="Change basemap" title="Change basemap"
      aria-expanded={!!anchor} aria-haspopup="dialog" onClick={e => setAnchor(e.currentTarget)}>
      <LayersOutlinedIcon />
    </button>
    <Popover open={!!anchor} onClose={close} anchorEl={anchor} sx={{ zIndex: 2100 }}
      anchorOrigin={{ vertical: "center", horizontal: "left" }} transformOrigin={{ vertical: "center", horizontal: "right" }}
      slotProps={{ paper: { className: styles.panel, role: "dialog", "aria-label": "Basemap" } }}>
      <h2>Basemap</h2>
      <div className={styles.choices}>
        {options.map(({ id, name }) => (
          <button key={id} type="button" onClick={() => void choose(id === preset?.id ? "current" : id)}
            aria-pressed={id === active} aria-label={name} data-style={id}>
            <svg viewBox="0 0 120 56" aria-hidden="true">
              <path fill="var(--park)" d="M0 0H45L28 25H0ZM88 56H120V20Z"/>
              <path fill="var(--water)" d="M0 50Q35 56 63 24Q81 5 120 4V0H95Q77 0 56 18Q28 45 0 40Z"/>
              <path stroke="var(--road)" strokeWidth="3" fill="none" d="M21 0L74 56M0 34L33 13L52 10L84 32L120 10M22 56L80 0"/>
              <path fill="var(--roof)" d="M44 8h14v8H44zM70 29h8v15h-8zM81 34h9v10h-9zM8 28h9v8H8zM96 8h11v6H96z"/>
            </svg>
            <span>{name}</span>
            {active === id && <CheckRoundedIcon className={styles.check} />}
          </button>
        ))}
      </div>
      {campus && <CampusOverlay layer={campus} />}
      {failed ? <p role="alert">Couldn’t load that basemap. Try another or retry.</p> :
        <p role="status">{loading ? "Loading basemap…" : "Applies to this view and your export."}</p>}
    </Popover>
  </>;
}
