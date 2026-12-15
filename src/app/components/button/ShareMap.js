"use client";
import { useMapId } from "@/app/context/MapContext";
import { PUBLIC_MAP_ORIGIN, publicMapUrl } from "@/app/helper/mapSharing";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import BuilderButton from "./BuilderButton";

export default function ShareMap() {
  const mapId = useMapId();
  const shareMap = () => {
    alert("Embed the following url: " + publicMapUrl(mapId, {}, PUBLIC_MAP_ORIGIN));
  };

  return <BuilderButton icon={<ShareOutlinedIcon />} onClick={shareMap}>Share Map</BuilderButton>;
}
