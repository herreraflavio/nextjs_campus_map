"use client";

import { useEffect } from "react";
import { useMapId } from "@/app/context/MapContext";
import { eventKey, type ApiSourceTab } from "@/app/types/apiSources";
import { eventsLayerRef, GraphicRef, type UnmappedEvent } from "../arcgisRefs";
import { normalizeApiEvent } from "../apiEvents";
import { setSourceStatus } from "../apiSourceStore";
import {
  applyEventVisibility, configureSourceFilters, refreshSourceFilterDay,
} from "../categories/categoryVisibility";
import { toGraphic } from "./eventsLayer";
import type { MapLoadTrace } from "../mapLoadTrace";

export default function DynamicEventLoader({ eventSources, refreshMs, debounceMs = 0, loadTrace }: {
  eventSources: ApiSourceTab[];
  refreshMs?: number;
  debounceMs?: number;
  loadTrace?: MapLoadTrace;
}) {
  const mapId = useMapId();
  // Only URL changes should restart the fetch. Date settings and searches
  // work on the graphics already in the layer.
  const config = JSON.stringify(eventSources);
  const signature = JSON.stringify(eventSources.map(source => source.url));
  useEffect(() => {
    const sources: ApiSourceTab[] = JSON.parse(config);
    configureSourceFilters(sources);
    if (!sources.length) return;
    const timer = window.setInterval(refreshSourceFilterDay, 60_000);
    return () => window.clearInterval(timer);
  }, [mapId, config]);
  useEffect(() => {
    const layer = eventsLayerRef.current;
    const Graphic = GraphicRef.current;
    if (!layer || !Graphic) return;
    let controller: AbortController | null = null;
    let graphics: any[] = [];
    const sources = JSON.parse(signature) as string[];
    const load = async () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      loadTrace?.mark("dynamic-events-start");
      sources.forEach(url => setSourceStatus(url, "loading"));
      await Promise.allSettled(sources.map(async sourceUrl => {
        try {
          const response = await fetch(sourceUrl, { signal: current.signal });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const payload = await response.json();
          const records = Array.isArray(payload) ? payload : payload?.events ?? payload?.items ?? payload?.data ?? payload?.results;
          if (!Array.isArray(records)) throw new Error("API source did not return a list of records");
          const parsed = await Promise.all(records.map(record => normalizeApiEvent(record, sourceUrl, mapId)));
          if (current.signal.aborted) return;
          const pins = new Map<string, __esri.Graphic>();
          const unmapped = new Map<string, { attributes: UnmappedEvent }>();
          for (const event of parsed) {
            if (!event) continue;
            const key = eventKey(event);
            if (pins.has(key)) continue;
            if (event.geometry) {
              pins.set(key, toGraphic(Graphic, event));
              unmapped.delete(key);
            } else unmapped.set(key, { attributes: event });
          }
          const batch = [...pins.values()];
          eventsLayerRef.unmapped.set(sourceUrl, [...unmapped.values()]);
          const previous = graphics.filter(graphic => graphic.attributes?.sourceUrl === sourceUrl);
          layer.removeMany(previous);
          graphics = graphics.filter(graphic => graphic.attributes?.sourceUrl !== sourceUrl);
          layer.addMany(batch);
          graphics.push(...batch);
          applyEventVisibility();
          eventsLayerRef.events.dispatchEvent(new Event("change"));
          setSourceStatus(sourceUrl, "loaded");
          loadTrace?.mark("dynamic-events-source-loaded");
        } catch (error) {
          if (!current.signal.aborted) {
            console.warn(`Could not load API source ${sourceUrl}:`, error);
            setSourceStatus(sourceUrl, "error");
          }
        }
      }));
    };
    const timer = window.setTimeout(() => { void load(); }, debounceMs);
    const refresh = refreshMs && refreshMs > 0 ? window.setInterval(() => { void load(); }, Math.max(5000, refreshMs)) : null;
    return () => {
      window.clearTimeout(timer);
      if (refresh) window.clearInterval(refresh);
      controller?.abort();
      sources.forEach(url => eventsLayerRef.unmapped.delete(url));
      try { layer.removeMany(graphics); } catch { /* MapView may already be destroyed. */ }
      eventsLayerRef.events.dispatchEvent(new Event("change"));
    };
  }, [mapId, signature, refreshMs, debounceMs, loadTrace]);
  return null;
}
