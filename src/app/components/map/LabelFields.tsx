"use client";

import { pointsPerPixel, type MapLabel } from "@/app/types/mapLabel";
import { MapViewRef } from "./arcgisRefs";
import styles from "./LabelFields.module.css";

export default function LabelFields({ value, name, show, setShow, change }: {
  value: MapLabel;
  name: string;
  show: boolean;
  setShow: (show: boolean) => void;
  change: (value: MapLabel) => void;
}) {
  const view = MapViewRef.current as __esri.MapView | null;
  const referenceZoom = value.referenceResolution && view?.resolution
    ? +(view.zoom + Math.log2(view.resolution / value.referenceResolution)).toFixed(1) : null;
  return (
    <div className={styles.fields}>
      <label className={styles.toggle}>
        <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />
        Show map label
      </label>
      {show && <>
        <label>Label text
          <input value={value.text} maxLength={96} placeholder={name || "Use name"}
            onChange={e => change({ ...value, text: e.target.value })} />
        </label>
        <label className={styles.toggle}>
          <input type="checkbox" checked={!!value.referenceResolution} disabled={!view?.resolution}
            onChange={e => change({ ...value, referenceResolution: e.target.checked ? view?.resolution : null })} />
          Scale with map
        </label>
        <small>{referenceZoom != null
          ? "Sizes below use zoom " + referenceZoom + ". Text and offsets stay proportional to the shape on screen and in print."
          : "Text and offsets stay the same size on screen as you zoom."}</small>
        <div className={styles.grid}>
          {([["fontSize", "Label size (px)", 4, 128], ["rotation", "Rotation (°)", -360, 360],
            ["offsetX", "Offset X (px)", -2000, 2000], ["offsetY", "Offset Y (px)", -2000, 2000]] as const)
            .map(([key, title, min, max]) => {
              const factor = key === "fontSize" ? pointsPerPixel : 1;
              return <label key={key}>{title}
                <input type="number" min={min} max={max} step="any"
                  defaultValue={+((value[key] ?? 0) / factor).toFixed(2)}
                  onChange={e => {
                    const n = e.target.valueAsNumber;
                    if (Number.isFinite(n)) change({ ...value, [key]: Math.min(max, Math.max(min, n)) * factor });
                  }}
                  onBlur={e => { e.currentTarget.value = String(+((value[key] ?? 0) / factor).toFixed(2)); }} />
              </label>;
            })}
        </div>
        <small>Positive offsets move right and up. Positive angles turn clockwise.</small>
      </>}
    </div>
  );
}
