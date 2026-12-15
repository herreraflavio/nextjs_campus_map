"use client";

import {
  useEffect,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import {
  getCategoryName,
  getCategoryParentId,
  isCategoryAdminVisibleValue,
  ROOT_CATEGORY_ID,
  resolveCategoryId,
} from "../categories/categoryStore";
import {
  getCategoryOwnVisibility,
  getItemOwnVisibility,
  isCategoryEffectivelyVisible,
  isGraphicEffectivelyVisible,
  isCategoryVisibilityLocked,
  isGraphicVisibilityLocked,
  revealDrawing,
  subscribeVisibility,
  toggleCategoryVisibility,
  toggleItemVisibility,
} from "../categories/categoryVisibility";
import { useMapCategories } from "../categories/useMapCategories";
import type { MapCategory } from "@/app/types/myTypes";
import { isDrawingAdminVisibleInList, publicMapCategories } from "@/app/types/mapVisibility";
import styles from "./MapSidebar.module.css";
import { useMapAreas } from "@/app/context/MapContext";
import { normalizeSearchText } from "@/app/helper/searchLocation";
import { labelsLayerRef, settingsEvents } from "../arcgisRefs";
import { zoomToArea } from "./useMapDrawings";
import CopyLocationLinkButton from "./CopyLocationLinkButton";

export type MapSidebarGraphic = {
  attributes?: {
    id?: string;
    name?: string;
    order?: number;
    categoryId?: string | null;
    iconUrl?: string | null;
    [key: string]: any;
  };
  geometry?: {
    type?: string;
    [key: string]: any;
  };
  [key: string]: any;
};

type SidebarContext = {
  activeCategoryId: string;
  activeCategoryName: string;
};

export type MapSidebarProps = {
  drawings: MapSidebarGraphic[];
  onGoTo: (graphic: MapSidebarGraphic) => void;
  headerActions?: (context: SidebarContext) => ReactNode;
  onEditCategory?: (category: MapCategory) => void;
  onEditItem?: (graphic: MapSidebarGraphic) => void;
  onActiveCategoryChange?: (categoryId: string) => void;
  showItemType?: boolean;
  includeAdminHiddenCategories?: boolean;
};

export function MapSidebarButton({
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const classes = [styles.actionButton, className].filter(Boolean).join(" ");

  return (
    <button type="button" className={classes} {...props}>
      {children}
    </button>
  );
}

function sortByOrderThenName<T extends { order?: number; name?: string }>(
  items: T[],
): T[] {
  return [...items].sort((a, b) => {
    const orderA = typeof a.order === "number" ? a.order : 0;
    const orderB = typeof b.order === "number" ? b.order : 0;
    if (orderA !== orderB) return orderA - orderB;
    return String(a.name ?? "").localeCompare(String(b.name ?? ""));
  });
}

function itemId(graphic: MapSidebarGraphic, index: number): string {
  return graphic.attributes?.id ?? `drawing-${index}`;
}

function IconSlot({
  src,
  fallback,
}: {
  src?: string | null;
  fallback: string;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt=""
        className={styles.iconImage}
        loading="lazy"
      />
    );
  }

  return (
    <span className={styles.iconFallback} aria-hidden="true">
      {fallback}
    </span>
  );
}

export function EditIconButton({
  label,
  onClick,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={styles.editIconButton}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <svg
        className={styles.editIcon}
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M4 16.5V20h3.5L18.1 9.4l-3.5-3.5L4 16.5Zm12.9-12.9 3.5 3.5-1.7 1.7-3.5-3.5 1.7-1.7Z"
          fill="currentColor"
        />
      </svg>
    </button>
  );
}

export default function MapSidebar({
  drawings,
  onGoTo,
  headerActions,
  onEditCategory,
  onEditItem,
  onActiveCategoryChange,
  showItemType = true,
  includeAdminHiddenCategories = false,
}: MapSidebarProps) {
  const categories = useMapCategories();
  const areas = useMapAreas();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const term = normalizeSearchText(query);
  const searching = !!term || kind !== "all";
  const boundaries = useMemo(() => new Map(areas.map(a => [a.polygonId || "pixel:" + a.id, a])), [areas]);
  const [activeCategoryId, setActiveCategoryId] = useState(ROOT_CATEGORY_ID);
  const [, setVisibilityVersion] = useState(0);

  const visibleCategories = useMemo(() => {
    if (includeAdminHiddenCategories) return categories;
    return publicMapCategories(categories, drawings);
  }, [categories, drawings, includeAdminHiddenCategories]);

  const categoryIds = useMemo(
    () => new Set(visibleCategories.map((category) => category.id)),
    [visibleCategories],
  );

  useEffect(() => {
    const unsubscribe = subscribeVisibility(() => {
      setVisibilityVersion((version) => version + 1);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (
      activeCategoryId !== ROOT_CATEGORY_ID &&
      !categoryIds.has(activeCategoryId)
    ) {
      setActiveCategoryId(ROOT_CATEGORY_ID);
    }
  }, [activeCategoryId, categoryIds]);

  useEffect(() => {
    onActiveCategoryChange?.(activeCategoryId);
  }, [activeCategoryId, onActiveCategoryChange]);

  const activeCategoryName = getCategoryName(activeCategoryId);

  const childCategories = useMemo(() => {
    const parentId =
      activeCategoryId === ROOT_CATEGORY_ID ? null : activeCategoryId;

    return sortByOrderThenName(
      visibleCategories
        .filter((category) => (category.parentId ?? null) === parentId)
        .map((category) => ({
          ...category,
          order: category.order,
          name: category.name,
        })),
    );
  }, [activeCategoryId, visibleCategories]);

  const { directDrawings, labels } = useMemo(() => {
    const labels = new Map<string, string>();
    if (term) for (const graphic of labelsLayerRef.current?.graphics?.items ?? []) {
      labels.set(graphic.attributes?.parentId, graphic.attributes?.text ?? "");
    }
    if (term) for (const area of areas) {
      if (!area.polygonId && area.label) labels.set("pixel:" + area.id, area.label.text);
    }
    // Area-only records participate in navigation and visibility, but are
    // never inserted into the graphics layer or the builder save payload.
    const standalone: MapSidebarGraphic[] = areas.filter(a => !a.polygonId).map(a => ({
      attributes: { id: "pixel:" + a.id, name: a.name }, geometry: { type: "boundary" },
    }));
    const directDrawings = [...drawings, ...standalone].filter(graphic => {
      const attrs = graphic.attributes;
      if (!includeAdminHiddenCategories && !isDrawingAdminVisibleInList(categories, attrs)) return false;
      const id = attrs?.id ?? "";
      const boundary = boundaries.get(id);
      if (kind === "boundaries" && !boundary) return false;
      if (kind === "polygons" && graphic.geometry?.type !== "polygon") return false;
      if (!searching) return resolveCategoryId(attrs?.categoryId) === activeCategoryId;
      return !term || [attrs?.name, labels.get(id), boundary?.name]
        .some(name => name && normalizeSearchText(name).includes(term));
    }).sort((a, b) => (a.attributes?.order ?? 0) - (b.attributes?.order ?? 0));
    return { directDrawings, labels };
  }, [activeCategoryId, categories, drawings, includeAdminHiddenCategories, areas, boundaries, kind, searching, term]);

  function navigate(graphic: MapSidebarGraphic) {
    const area = boundaries.get(graphic.attributes?.id ?? "");
    if ((searching || area) && !isGraphicEffectivelyVisible(graphic)) revealDrawing(graphic);
    // Event roofs carry an explicit lock state. Fit their actual footprint,
    // including small buildings that would be hard to see at a fixed zoom.
    if (area && (!area.polygonId || kind === "boundaries" || area.locked !== undefined)) void zoomToArea(area);
    else onGoTo(graphic);
  }

  const goBack = () => {
    setActiveCategoryId(getCategoryParentId(activeCategoryId));
  };

  const handleItemKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    graphic: MapSidebarGraphic,
  ) => {
    if (event.defaultPrevented || event.target !== event.currentTarget) return;

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigate(graphic);
    }
  };

  return (
    <section className={styles.sidebarSection}>
      <div className={styles.search}>
        <input type="search" aria-label="Search map items" placeholder="Search names and labels"
          value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Filter map items" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">All items</option>
          <option value="polygons">Polygons</option>
          <option value="boundaries">Pixel areas</option>
        </select>
      </div>
      {searching && <div className={styles.searchStatus}>
        <span role="status">{directDrawings.length} {directDrawings.length === 1 ? "match" : "matches"} across map</span>
        <MapSidebarButton onClick={() => { setQuery(""); setKind("all"); }}>Clear</MapSidebarButton>
      </div>}
      {!searching && activeCategoryId !== ROOT_CATEGORY_ID && (
        <button type="button" className={styles.backButton} onClick={goBack}>
          <span className={styles.backChevron} aria-hidden="true" />
          Back
        </button>
      )}

      <div className={styles.header}>
        <h3 className={styles.title}>{searching ? "Results" : activeCategoryName}</h3>
      </div>

      <div className={styles.divider} />

      <div className={styles.list} role="list">
        {!searching && childCategories.map((category) => {
          const ownVisible = getCategoryOwnVisibility(category.id);
          const effectiveVisible = isCategoryEffectivelyVisible(category.id);
          const adminVisible = isCategoryAdminVisibleValue(category);
          const locked = isCategoryVisibilityLocked(category.id);

          return (
            <div key={category.id} role="listitem">
              <div
                className={[
                  styles.categoryRow,
                  effectiveVisible ? "" : styles.muted,
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <button
                  type="button"
                  className={styles.categoryLabel}
                  onClick={() => setActiveCategoryId(category.id)}
                >
                  <IconSlot src={category.iconUrl} fallback="C" />
                  <span className={styles.categoryText}>
                    <span className={styles.categoryName}>
                      {category.name}
                    </span>
                    {includeAdminHiddenCategories && !adminVisible && (
                      <span className={styles.statusBadge}>Hidden</span>
                    )}
                  </span>
                </button>

                <div className={styles.rowControls}>
                  {onEditCategory && (
                    <EditIconButton
                      label={`Edit ${category.name}`}
                      onClick={() => onEditCategory(category)}
                    />
                  )}

                  <button
                    type="button"
                    className={styles.visibilityButton}
                    disabled={locked}
                    aria-pressed={ownVisible}
                    aria-label={locked ? `${category.name} always remains visible` : `${ownVisible ? "Hide" : "Show"} ${category.name}`}
                    title={locked ? "Always remain visible (set by admin)" : `${ownVisible ? "Hide" : "Show"} ${category.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleCategoryVisibility(category.id);
                    }}
                  >
                    {ownVisible ? "✓" : ""}
                  </button>
                </div>

                <button
                  type="button"
                  className={styles.drillButton}
                  aria-label={`Open ${category.name}`}
                  onClick={() => setActiveCategoryId(category.id)}
                >
                  <span className={styles.chevron} aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}

        {directDrawings.map((graphic, index) => {
          const id = itemId(graphic, index);
          const area = boundaries.get(id);
          const standalone = area && !area.polygonId;
          const name = graphic.attributes?.name ?? "Unnamed drawing";
          const label = labels.get(id);
          const geometryType = graphic.geometry?.type ?? "unknown";
          const ownVisible = getItemOwnVisibility(id, graphic);
          const effectiveVisible = isGraphicEffectivelyVisible(graphic);
          const locked = isGraphicVisibilityLocked(graphic);

          return (
            <div
              key={id}
              className={[
                styles.item,
                styles.clickableItem,
                effectiveVisible ? "" : styles.muted,
              ]
                .filter(Boolean)
                .join(" ")}
              role="listitem"
              tabIndex={0}
              aria-label={`Go to ${name}`}
              onClick={() => navigate(graphic)}
              onKeyDown={(event) => handleItemKeyDown(event, graphic)}
            >
              <div className={styles.itemTopLine}>
                <div className={styles.itemLabel}>
                  <IconSlot src={graphic.attributes?.iconUrl} fallback={area ? "▦" : "I"} />
                  <span>{name}</span>
                  {area?.locked && <span className={styles.statusBadge}>Locked</span>}
                  {includeAdminHiddenCategories && graphic.attributes?.adminVisible === false && !locked && (
                    <span className={styles.statusBadge}>Hidden</span>
                  )}
                </div>

                <div className={styles.rowControls}>
                  {onEditItem && (
                    <EditIconButton
                      label={`Edit ${name}`}
                      onClick={() => {
                        if (!standalone) return onEditItem(graphic);
                        navigate(graphic);
                        settingsEvents.dispatchEvent(new CustomEvent("edit-pixel-areas", { detail: { areaId: area.id } }));
                      }}
                    />
                  )}

                  {!standalone && <CopyLocationLinkButton
                    name={name}
                    location={graphic.attributes?.name?.trim() || graphic.attributes?.id?.trim() || ""}
                  />}

                  <button
                    type="button"
                    className={styles.visibilityButton}
                    disabled={locked}
                    aria-pressed={ownVisible}
                    aria-label={locked ? `${name} always remains visible` : `${ownVisible ? "Hide" : "Show"} ${name}`}
                    title={locked ? "Always remain visible (set by admin)" : `${ownVisible ? "Hide" : "Show"} ${name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleItemVisibility(id);
                    }}
                  >
                    {ownVisible ? "✓" : ""}
                  </button>
                </div>
              </div>

              {(showItemType || area || searching) && (
                <div className={styles.type}>{area
                  ? (area.polygonId ? "Polygon · " : "") + "Pixel area · " + area.pixelSize + " m"
                  : geometryType}
                  {label && label !== name && " · " + label}
                  {searching && graphic.attributes?.categoryId && " · " + getCategoryName(graphic.attributes.categoryId)}
                </div>
              )}
            </div>
          );
        })}

        {(searching || childCategories.length === 0) && directDrawings.length === 0 && (
          <div className={styles.empty}>{searching ? "No matching map items." : "No items here yet."}</div>
        )}
      </div>

      {headerActions && (
        <div className={styles.footerActions}>
          {headerActions({ activeCategoryId, activeCategoryName })}
        </div>
      )}
    </section>
  );
}
