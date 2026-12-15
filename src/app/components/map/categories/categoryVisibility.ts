"use client";

import {
  finalizedLayerRef,
  labelsLayerRef,
  MapViewRef,
  spriteLayerRef,
  eventsLayerRef,
} from "../arcgisRefs";
import { eventKey, type ApiDatePreset, type ApiSourceTab } from "@/app/types/apiSources";
import { campusToday, createSourceMatcher, type SourceFilter } from "../apiSourceFilters";
import { labelSymbol } from "@/app/types/mapLabel";
import {
  getCategoryParentId,
  getCategories,
  ROOT_CATEGORY_ID,
  resolveCategoryId,
} from "./categoryStore";
import { isCategoryAlwaysVisibleInList, isDrawingAlwaysVisibleInList } from "@/app/types/mapVisibility";

let canvasLabels = new Set<string>();
export function setCanvasLabels(ids: string[]) {
  if (ids.length === canvasLabels.size && ids.every(id => canvasLabels.has(id))) return;
  canvasLabels = new Set(ids);
  applyMapVisibility();
}

const categoryOwnVisibility = new Map<string, boolean>();
const itemOwnVisibility = new Map<string, boolean>();
const eventOwnVisibility = new Map<string, boolean>();
const eventSourceVisibility = new Map<string, boolean>();
const sourceFilters = new Map<string, {
  defaultDate?: ApiDatePreset;
  filter: SourceFilter;
  matches: ReturnType<typeof createSourceMatcher>;
}>();
let filterDay = campusToday();
let homeBulkVisibility: boolean | null = null;
let locationFocus: {
  itemId: string;
  categoryIds: Set<string>;
  eventKey?: string;
  searchedSources: Set<string>;
} | null = null;

export const categoryVisibilityEvents = new EventTarget();

function emitVisibilityChange() {
  categoryVisibilityEvents.dispatchEvent(new Event("change"));
}

function graphicsArray(layer: any): any[] {
  const graphics = layer?.graphics;
  if (!graphics) return [];
  if (typeof graphics.toArray === "function") return graphics.toArray();
  if (Array.isArray(graphics.items)) return graphics.items;
  return [];
}

function drawingId(graphic: any): string | null {
  const id = graphic?.attributes?.id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

function sourceDrawingId(graphic: any): string | null {
  const explicit = graphic?.attributes?.sourceDrawingId;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  return drawingId(graphic);
}

function parentId(label: any): string | null {
  const id = label?.attributes?.parentId;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

function finalizedGraphicsById(): Map<string, any> {
  const byId = new Map<string, any>();

  graphicsArray(finalizedLayerRef.current).forEach((graphic) => {
    const id = drawingId(graphic);
    if (id) byId.set(id, graphic);
  });

  return byId;
}

function zoomAllowsLabel(label: any, zoom: number): boolean {
  const showAtZoom = label?.attributes?.showAtZoom;
  const hideAtZoom = label?.attributes?.hideAtZoom;

  const min =
    typeof showAtZoom === "number" && Number.isFinite(showAtZoom)
      ? showAtZoom
      : -Infinity;
  const max =
    typeof hideAtZoom === "number" && Number.isFinite(hideAtZoom)
      ? hideAtZoom
      : Infinity;

  return zoom >= min && zoom <= max;
}

export function resetMapVisibility(): void {
  canvasLabels.clear();
  categoryOwnVisibility.clear();
  itemOwnVisibility.clear();
  eventOwnVisibility.clear();
  eventSourceVisibility.clear();
  sourceFilters.clear();
  homeBulkVisibility = null;
  locationFocus = null;
  applyMapVisibility();
  emitVisibilityChange();
}

export function getCategoryOwnVisibility(categoryId: string): boolean {
  if (categoryId === ROOT_CATEGORY_ID) return true;
  if (isCategoryVisibilityLocked(categoryId)) return true;
  return categoryOwnVisibility.get(categoryId) ??
    homeBulkVisibility ??
    (locationFocus ? locationFocus.categoryIds.has(categoryId) : true);
}

export function getItemOwnVisibility(itemId: string, graphic?: any): boolean {
  if (graphic ? isGraphicVisibilityLocked(graphic) : isItemVisibilityLocked(itemId)) return true;
  return itemVisibility(itemId);
}

function itemVisibility(itemId: string): boolean {
  return itemOwnVisibility.get(itemId) ??
    homeBulkVisibility ??
    (locationFocus ? locationFocus.itemId === itemId : true);
}

export function isCategoryVisibilityLocked(categoryId: string): boolean {
  return isCategoryAlwaysVisibleInList(getCategories(), categoryId);
}

export function isGraphicVisibilityLocked(graphic: any): boolean {
  return isDrawingAlwaysVisibleInList(getCategories(), graphic?.attributes);
}

export function isItemVisibilityLocked(itemId: string): boolean {
  const graphic = finalizedGraphicsById().get(itemId);
  return !!graphic && isGraphicVisibilityLocked(graphic);
}

export function setMapLocationFocus(itemId: string | null, categoryId?: string | null, selectedEventKey?: string): void {
  const categoryIds = new Set<string>();
  let current = resolveCategoryId(categoryId);
  while (current !== ROOT_CATEGORY_ID && !categoryIds.has(current)) {
    categoryIds.add(current);
    current = getCategoryParentId(current);
  }
  categoryOwnVisibility.clear();
  itemOwnVisibility.clear();
  eventOwnVisibility.clear();
  eventSourceVisibility.clear();
  homeBulkVisibility = null;
  locationFocus = itemId ? { itemId, categoryIds, eventKey: selectedEventKey, searchedSources: new Set() } : null;
  applyMapVisibility();
  emitVisibilityChange();
}

export function isCategoryEffectivelyVisible(categoryId: string): boolean {
  if (isCategoryVisibilityLocked(categoryId)) return true;
  let current = resolveCategoryId(categoryId);
  const seen = new Set<string>();

  while (current !== ROOT_CATEGORY_ID) {
    if (seen.has(current)) return true;
    seen.add(current);

    if (!getCategoryOwnVisibility(current)) return false;
    current = getCategoryParentId(current);
  }

  return true;
}

export function isGraphicEffectivelyVisible(graphic: any): boolean {
  if (isGraphicVisibilityLocked(graphic)) return true;
  const id = drawingId(graphic);
  const categoryId = resolveCategoryId(graphic?.attributes?.categoryId);
  const itemVisible = id ? itemVisibility(id) : !locationFocus;

  return itemVisible && isCategoryEffectivelyVisible(categoryId);
}

export function isItemEffectivelyVisibleById(itemId: string): boolean {
  const graphic = finalizedGraphicsById().get(itemId);
  if (graphic) return isGraphicEffectivelyVisible(graphic);
  return itemVisibility(itemId);
}

export function toggleCategoryVisibility(categoryId: string): void {
  if (categoryId === ROOT_CATEGORY_ID || isCategoryVisibilityLocked(categoryId)) return;

  categoryOwnVisibility.set(
    categoryId,
    !getCategoryOwnVisibility(categoryId),
  );
  applyMapVisibility();
  emitVisibilityChange();
}

export function toggleItemVisibility(itemId: string): void {
  if (isItemVisibilityLocked(itemId)) return;
  itemOwnVisibility.set(itemId, !itemVisibility(itemId));
  applyMapVisibility();
  emitVisibilityChange();
}

export function setItemVisibility(itemId: string, visible: boolean): void {
  if (isItemVisibilityLocked(itemId)) return;
  itemOwnVisibility.set(itemId, visible);
  applyMapVisibility();
  emitVisibilityChange();
}

export function revealDrawing(graphic: any): void {
  const id = drawingId(graphic);
  if (id) itemOwnVisibility.set(id, true);
  let categoryId = resolveCategoryId(graphic?.attributes?.categoryId);
  const seen = new Set<string>();
  while (categoryId !== ROOT_CATEGORY_ID && !seen.has(categoryId)) {
    seen.add(categoryId);
    categoryOwnVisibility.set(categoryId, true);
    categoryId = getCategoryParentId(categoryId);
  }
  applyMapVisibility();
  emitVisibilityChange();
}

export function setHomeVisibility(visible: boolean): void {
  homeBulkVisibility = visible;
  categoryOwnVisibility.clear();
  itemOwnVisibility.clear();
  applyMapVisibility();
  emitVisibilityChange();
}

export function getEventOwnVisibility(graphic: any): boolean {
  const attributes = graphic?.attributes ?? {};
  return eventOwnVisibility.get(eventKey(attributes)) ??
    eventSourceVisibility.get(attributes.sourceUrl || "") ??
    (!locationFocus || locationFocus.searchedSources.has(attributes.sourceUrl || "") ||
      locationFocus.eventKey === eventKey(attributes));
}

export function setEventVisibility(graphic: any, visible: boolean): void {
  eventOwnVisibility.set(eventKey(graphic.attributes ?? {}), visible);
  applyMapVisibility();
  emitVisibilityChange();
}

export function setEventSourcesVisibility(urls: string[], visible: boolean): void {
  urls.forEach(url => eventSourceVisibility.set(url, visible));
  graphicsArray(eventsLayerRef.current).forEach(graphic => {
    if (urls.includes(graphic.attributes?.sourceUrl || "")) eventOwnVisibility.delete(eventKey(graphic.attributes));
  });
  applyMapVisibility();
  emitVisibilityChange();
}

// Settings are per URL. A visitor's changes apply to every source sharing a tab,
// including saved events on the Events tab, without modifying the map settings.
export function configureSourceFilters(sources: ApiSourceTab[]): void {
  sourceFilters.clear();
  filterDay = campusToday();
  for (const { url, dateFilter } of sources) {
    sourceFilters.set(url, {
      defaultDate: dateFilter, filter: {}, matches: createSourceMatcher({ dateFilter }, filterDay),
    });
  }
  applyEventFilters();
}

export function getSourceFilter(url: string): SourceFilter {
  return sourceFilters.get(url)?.filter ?? {};
}

export function setSourceFilter(urls: string[], filter: SourceFilter): void {
  for (const url of urls) {
    // Following a shared link initially isolates one pin. A new search takes
    // over that tab without clearing manual visibility choices or other tabs.
    locationFocus?.searchedSources.add(url);
    const defaultDate = sourceFilters.get(url)?.defaultDate;
    const matches = createSourceMatcher({ dateFilter: defaultDate, ...filter }, filterDay);
    sourceFilters.set(url, { defaultDate, filter, matches });
  }
  applyEventFilters();
}

export function refreshSourceFilterDay(): void {
  const today = campusToday();
  if (today === filterDay) return;
  filterDay = today;
  for (const source of sourceFilters.values()) {
    source.matches = createSourceMatcher({ dateFilter: source.defaultDate, ...source.filter }, today);
  }
  applyEventFilters();
}

export function eventMatchesFilters(graphic: any): boolean {
  const attributes = graphic.attributes ?? {};
  return attributes.runtimeCalendarVisible !== false &&
    (sourceFilters.get(attributes.sourceUrl || "")?.matches(attributes) ?? true);
}

function pinMatchesFilters(graphic: any): boolean {
  const attributes = graphic.attributes ?? {};
  // A link can open an older pin without counting it as a match in the list.
  if (locationFocus?.eventKey && !locationFocus.searchedSources.has(attributes.sourceUrl || "") &&
      locationFocus.eventKey === eventKey(attributes)) return true;
  return eventMatchesFilters(graphic);
}

export function applyEventVisibility(): void {
  graphicsArray(eventsLayerRef.current).forEach(graphic => {
    graphic.visible = getEventOwnVisibility(graphic) && pinMatchesFilters(graphic);
  });
}

export function applyEventFilters(): void {
  applyEventVisibility();
  const view = MapViewRef.current;
  const selected = view?.popup?.selectedFeature;
  if (selected?.attributes?.sourceUrl && !pinMatchesFilters(selected)) view.closePopup();
  emitVisibilityChange();
}

export function applyMapVisibility(zoom = MapViewRef.current?.zoom ?? 0): void {
  applyEventVisibility();
  const finalizedGraphics = graphicsArray(finalizedLayerRef.current);
  const byId = new Map<string, any>();

  finalizedGraphics.forEach((graphic) => {
    const id = drawingId(graphic);
    if (id) byId.set(id, graphic);
    graphic.visible = isGraphicEffectivelyVisible(graphic);
  });

  graphicsArray(labelsLayerRef.current).forEach((label) => {
    const id = parentId(label);
    const parent = id ? byId.get(id) : null;
    const parentVisible = parent
      ? isGraphicEffectivelyVisible(parent)
      : id
        ? getItemOwnVisibility(id)
        : true;

    label.visible = parentVisible && !(id && canvasLabels.has(id)) && zoomAllowsLabel(label, zoom);
    if (label.visible && label.attributes?.referenceResolution) {
      const view = MapViewRef.current;
      label.symbol = labelSymbol(label.attributes, view?.resolution, view?.rotation);
    }
  });

  graphicsArray(spriteLayerRef.current).forEach((graphic) => {
    const id = sourceDrawingId(graphic);
    if (!id) return;
    const baseVisible = graphic.attributes?.runtimeBaseVisible;
    graphic.visible =
      isItemEffectivelyVisibleById(id) &&
      (typeof baseVisible === "boolean" ? baseVisible : true);
  });
}

export function subscribeVisibility(listener: () => void): () => void {
  categoryVisibilityEvents.addEventListener("change", listener);
  return () => categoryVisibilityEvents.removeEventListener("change", listener);
}
