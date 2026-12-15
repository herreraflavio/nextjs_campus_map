"use client";

import { API_DATE_PRESETS, isApiDatePreset, type ApiDatePreset } from "@/app/types/apiSources";
import { getSourceFilter, setSourceFilter } from "../categories/categoryVisibility";
import styles from "./MapSidebar.module.css";

export default function SourceSearch({ name, urls, defaults, count, total }: {
  name: string;
  urls: string[];
  defaults: Set<ApiDatePreset>;
  count: number;
  total: number;
}) {
  const filter = getSourceFilter(urls[0]);
  const initial = defaults.size === 1 ? [...defaults][0] : "default";
  const preset = filter.dateFilter ?? initial;
  const invalid = filter.from && filter.to && filter.from > filter.to;
  const changed = !!filter.query || preset !== initial;

  return (
    <>
      <div className={`${styles.search} ${styles.sourceSearch}`}>
        <input type="search" aria-label={`Search ${name}`} placeholder={`Search ${name}`}
          value={filter.query ?? ""} onChange={e => setSourceFilter(urls, { ...filter, query: e.target.value })} />
        <select aria-label={`Filter ${name} by date`} value={preset} onChange={e => {
          const value = e.target.value;
          const query = filter.query;
          if (value === initial) setSourceFilter(urls, { query });
          else if (value === "custom" || isApiDatePreset(value)) setSourceFilter(urls, { query, dateFilter: value });
        }}>
          {initial === "default" && <option value="default">Map defaults</option>}
          {Object.entries(API_DATE_PRESETS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          <option value="custom">Custom range</option>
        </select>
      </div>
      {preset === "custom" && (
        <div className={`${styles.search} ${styles.dateRange}`}>
          <label>From
            <input type="date" value={filter.from ?? ""} max={filter.to || undefined}
              onChange={e => setSourceFilter(urls, { ...filter, from: e.target.value })} />
          </label>
          <label>Through
            <input type="date" value={filter.to ?? ""} min={filter.from || undefined}
              onChange={e => setSourceFilter(urls, { ...filter, to: e.target.value })} />
          </label>
        </div>
      )}
      <div className={styles.searchStatus}>
        <span role="status">{invalid ? "Choose an end date on or after the start." :
          `${count} of ${total} ${total === 1 ? "result" : "results"}`}</span>
        {changed && <button type="button" className={styles.actionButton}
          onClick={() => setSourceFilter(urls, {})}>Reset</button>}
      </div>
    </>
  );
}
