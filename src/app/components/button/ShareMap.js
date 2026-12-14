"use client";
import { useMapId } from "@/app/context/MapContext";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import BuilderButton from "./BuilderButton";

export default function ShareMap() {
  const mapId = useMapId();
  const shareMap = () => {
    alert(
      "Embed the following url: https://mapbuilder.ucmercedhub.com/share/" +
        mapId
    );
  };

  return <BuilderButton icon={<ShareOutlinedIcon />} onClick={shareMap}>Share Map</BuilderButton>;
}
