"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Dialog } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import CloseIcon from "@mui/icons-material/Close";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import { useMapId } from "@/app/context/MapContext";
import { copyToClipboard, mapLink } from "@/app/helper/mapSharing";
import type { PixelBoard } from "@/app/types/pixelGrid";
import { MapViewRef } from "./arcgisRefs";
import BasemapPicker from "./BasemapPicker";
import styles from "./MapActions.module.css";

const PrintStudio = dynamic(() => import("./print/PrintStudio"), { ssr: false });

type Props = {
  title: string;
  isPrivate: boolean;
  board: PixelBoard | null;
  loading: boolean;
};

function ShareLink({ title, isPrivate }: Pick<Props, "title" | "isPrivate">) {
  const mapId = useMapId();
  const url = mapLink(mapId, new URL(window.location.href));
  const [feedback, setFeedback] = useState("");
  const link = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await copyToClipboard(url);
      setFeedback("Link copied");
    } catch {
      link.current?.select();
      setFeedback("Select the link above and copy it manually.");
    }
  }
  async function share() {
    try {
      await navigator.share({ title: title || "Map", url });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setFeedback("Sharing is unavailable here. Copy the link instead.");
      }
    }
  }

  return (
    <>
      {isPrivate && <p>This map is private. Only the owner can open this link.</p>}
      <input aria-label="Map link" readOnly ref={link} value={url} onFocus={e => e.target.select()} />
      <div className={styles.buttons}>
        <button type="button" className={styles.primary} onClick={copy}>
          {feedback === "Link copied" ? <CheckRoundedIcon fontSize="small" /> : <ContentCopyOutlinedIcon fontSize="small" />}
          Copy link
        </button>
        {typeof navigator.share === "function" && (
          <button type="button" onClick={share}><ShareOutlinedIcon fontSize="small" /> Share via…</button>
        )}
      </div>
      <p role="status">{feedback}</p>
    </>
  );
}

export default function MapActions({ title, isPrivate, board, loading }: Props) {
  const [dialog, setDialog] = useState<"share" | "download" | null>(null);
  const close = () => setDialog(null);
  return (
    <>
      <BasemapPicker />
      <button type="button" aria-label="Share map" title="Share map" aria-haspopup="dialog"
        onClick={() => setDialog("share")}>
        <ShareOutlinedIcon />
      </button>
      <button type="button" aria-label="Download map" title="Export and print map"
        aria-haspopup="dialog" disabled={loading} onClick={() => setDialog("download")}>
        <FileDownloadOutlinedIcon />
      </button>
      {dialog === "download" && board && <PrintStudio title={title} board={board} view={MapViewRef.current} close={close} />}
      {(dialog === "share" || (dialog === "download" && !board)) && (
        <Dialog open onClose={close} aria-labelledby="map-action-heading" sx={{ zIndex: 2100 }}
          slotProps={{ paper: { className: styles.dialog } }}>
          <div className={styles.heading}>
            <h2 id="map-action-heading">{dialog === "share" ? "Share map" : "Download map"}</h2>
            <button type="button" onClick={close} aria-label={"Close " + dialog + " dialog"}><CloseIcon fontSize="small" /></button>
          </div>
          {title && <p className={styles.title}>{title}</p>}
          {dialog === "share" ? <ShareLink title={title} isPrivate={isPrivate} /> :
            <p role="alert">Pixel data is unavailable. Reload the map to retry.</p>}
        </Dialog>
      )}
    </>
  );
}
