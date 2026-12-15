const mapId = "6b1f3b442a369ce142aef0a6";
const sharePath = "/share/" + mapId;
export const pixelLossEmbedPath = sharePath + "?embed=pixelloss";

declare global {
  interface Window {
    plausible?: (event: string, options: { url: string }) => void;
  }
}

// The native download link exists only after a PNG has been generated. Never
// send the blob URL, file name, print text or player identity with this event.
export function trackPixelLossDownload() {
  const { origin, pathname, search } = window.location;
  if (origin !== "https://mapbuilder.ucmercedhub.com" ||
      (pathname !== sharePath && pathname !== "/page/" + mapId)) return;
  const embedded = window.parent !== window && pathname + search === pixelLossEmbedPath;
  const url = embedded ? "https://pixelloss.ucmercedhub.com/" : origin + pathname;
  try {
    window.plausible?.("Pixel Loss PNG Download", { url });
  } catch {
    // Analytics must never interrupt a download, even if a blocker replaces the tracker.
  }
}
