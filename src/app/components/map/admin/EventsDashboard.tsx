//src/app/components/map/admin/EventsDashboard.tsx
"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import EventNoteOutlinedIcon from "@mui/icons-material/EventNoteOutlined";
import BuilderButton from "../../button/BuilderButton";
import { EventModal } from "./AddEvent";
import { useMapId } from "@/app/context/MapContext";
import { deleteSavedEvent, exportMapEvents } from "@/app/helper/saveMap";
import { waitForMapHydration } from "../mapHydration";

function savedEvents() {
  return exportMapEvents().map(({ attributes, geometry }) => ({ ...attributes, geometry }));
}

type ManagedEvent = ReturnType<typeof savedEvents>[number];

export default function EventsDashboardManager({ canEdit }: { canEdit: boolean }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <BuilderButton
        icon={<EventNoteOutlinedIcon />}
        variant="manage"
        onClick={() => setIsOpen(true)}
        aria-haspopup="dialog"
      >
        Manage Events
      </BuilderButton>

      {isOpen && createPortal(<DashboardOverlay canEdit={canEdit} onClose={() => setIsOpen(false)} />, document.body)}
    </>
  );
}

function DashboardOverlay({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const mapId = useMapId();
  const [events, setEvents] = useState<ManagedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [editingEvent, setEditingEvent] = useState<ManagedEvent | null>(null);

  useEffect(() => {
    let cancelled = false;
    void waitForMapHydration(mapId).then(ready => {
      if (cancelled) return;
      if (ready) setEvents(savedEvents());
      else setError("Could not load saved events. Reload the map and try again.");
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [mapId]);

  const handleDelete = async (event: ManagedEvent) => {
    if (!canEdit || deleting || !confirm(`Remove “${event.event_name}” from this map?`)) return;
    setError("");
    setDeleting(event.id);
    const saved = await deleteSavedEvent(mapId, event.id);
    if (saved) setEvents(current => current.filter(item => item.id !== event.id));
    else setError(`Could not delete “${event.event_name}”. Check your connection and map permissions, then try again.`);
    setDeleting(null);
  };

  const filteredEvents = events.filter(
    (ev) =>
      ev.event_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      ev.location_at?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      ev.location?.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div
      role="dialog"
      aria-label="Event Dashboard"
      aria-modal="true"
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(255, 255, 255, 0.95)",
        zIndex: 999998,
        display: "flex",
        flexDirection: "column",
        padding: "clamp(16px, 4vw, 40px)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "24px",
        }}
      >
        <h1 style={{ margin: 0, fontSize: "clamp(20px, 5vw, 28px)" }}>Event Dashboard</h1>
        <button
          onClick={onClose}
          disabled={!!deleting}
          style={{
            padding: "8px 16px",
            fontSize: "16px",
            cursor: "pointer",
            borderRadius: "6px",
            border: "1px solid #ccc",
          }}
        >
          Close Dashboard
        </button>
      </div>

      {error && <p role="alert" style={{ color: "#b91c1c", margin: "0 0 16px" }}>{error}</p>}
      <input
        type="text"
        placeholder="Search events by name or location..."
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        style={{
          padding: "12px",
          fontSize: "16px",
          width: "100%",
          boxSizing: "border-box",
          maxWidth: "400px",
          marginBottom: "20px",
          borderRadius: "6px",
          border: "1px solid #ccc",
        }}
      />

      <div
        style={{
          flex: 1,
          overflow: "auto",
          paddingBottom: "20px",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))",
            gap: "24px",
          }}
        >
          {loading ? <p role="status">Loading saved events…</p> : filteredEvents.length === 0 ? (
            <div
              style={{
                gridColumn: "1 / -1",
                padding: "40px",
                textAlign: "center",
                color: "#6b7280",
                border: "1px dashed #ccc",
                borderRadius: "8px",
              }}
            >
              No events found.
            </div>
          ) : (
            filteredEvents.map((ev) => (
              <div
                key={ev.id}
                style={{
                  border: "1px solid #eaeaea",
                  borderRadius: "10px",
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                  background: "white",
                  boxShadow: "0 4px 6px rgba(0,0,0,0.05)",
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: "160px",
                    backgroundColor: "#f3f4f6",
                    borderBottom: "1px solid #eaeaea",
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={
                      ev.poster_url ||
                      "https://cdn-icons-png.flaticon.com/512/2558/2558944.png"
                    }
                    alt={ev.event_name}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      display: "block",
                    }}
                  />
                </div>

                <div
                  style={{
                    padding: "16px",
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                  }}
                >
                  <h3
                    style={{
                      margin: 0,
                      fontSize: "18px",
                      color: "#111827",
                      lineHeight: "1.3",
                    }}
                  >
                    {ev.event_name}
                  </h3>

                  <div
                    style={{
                      fontSize: "14px",
                      color: "#4b5563",
                      marginTop: "4px",
                    }}
                  >
                    <span style={{ fontWeight: 600, display: "block" }}>
                      Date & Time
                    </span>
                    {ev.date || "TBD"}{" "}
                    {ev.startAt && (
                      <span style={{ color: "#6b7280" }}>@ {ev.startAt}</span>
                    )}
                  </div>

                  <div style={{ fontSize: "14px", color: "#4b5563" }}>
                    <span style={{ fontWeight: 600, display: "block" }}>
                      Location
                    </span>
                    {ev.location_at || ev.location || ev.locationTag || "N/A"}
                  </div>
                </div>

                <div
                  style={{
                    padding: "12px 16px",
                    background: "#f9fafb",
                    borderTop: "1px solid #eaeaea",
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: "16px",
                  }}
                >
                  <button
                    disabled={!!deleting}
                    onClick={() => setEditingEvent(ev)}
                    style={actionBtnStyle}
                  >
                    Edit
                  </button>
                  <button
                    disabled={!canEdit || !!deleting}
                    title={canEdit ? undefined : "Only the map owner can delete events"}
                    onClick={() => handleDelete(ev)}
                    style={{ ...actionBtnStyle, color: canEdit ? "#b91c1c" : "#64748b" }}
                  >
                    {deleting === ev.id ? "Deleting…" : "Delete"}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {editingEvent && (
        <EventModal
          initialEvent={editingEvent}
          onClose={() => {
            setEditingEvent(null);
            setEvents(savedEvents());
          }}
        />
      )}
    </div>
  );
}

const actionBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "none",
  cursor: "pointer",
  fontWeight: 600,
  color: "#2563eb",
  padding: 0,
};
