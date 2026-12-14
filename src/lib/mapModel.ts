// lib/mapModel.js
import { getMongoClient } from "./mongodb";
import { ObjectId } from "mongodb";

export type MapSettings = {
  topBar?: import("@/app/types/mapTopBar").MapTopBarSettings;
  sidebar?: import("@/app/types/mapSidebar").MapSidebarSettings | null;
  popup?: import("@/app/types/mapPopup").MapPopupSettings | null;
  zoom: number;
  center: [number, number]; // [x, y] in Web Mercator
  constraints?: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
  } | null;
};

export async function createMap(mapData: {
  ownerId: string;
  polygons: any[];
  labels: any[];
  events?: any[]; // ⬅️ NEW
  categories?: any[];
  featureLayers: any[];
  settings: MapSettings;

  title?: string;
  url?: string;
  description?: string;
  isPrivate: boolean;
}) {
  const db = (await getMongoClient()).db();
  const generatedId = new ObjectId();
  const mapURL = `/maps/${generatedId}`;

  const newMapDoc = {
    _id: generatedId,
    ownerId: new ObjectId(mapData.ownerId),
    title: mapData.title || null,
    url: mapURL || null,
    description: mapData.description || null,
    polygons: mapData.polygons || [],
    labels: mapData.labels || [],
    events: mapData.events || [], // ⬅️ NEW: persist events
    categories: mapData.categories || [],
    featureLayers: mapData.featureLayers || [],
    settings: mapData.settings,
    createdAt: new Date(),
    updatedAt: new Date(),
    isPrivate: mapData.isPrivate,
  };

  await db.collection("maps").insertOne(newMapDoc);
  return newMapDoc;
}

export async function getMapById(mapId: string, projection?: Record<string, 1>) {
  const db = (await getMongoClient()).db();
  return db.collection("maps").findOne({ _id: new ObjectId(mapId) }, { projection });
}

export async function getMapsByUser(userId: string) {
  const db = (await getMongoClient()).db();
  return db
    .collection("maps")
    .find({ ownerId: new ObjectId(userId) })
    .toArray();
}

export async function getMapsByOwnerId(ownerId: string) {
  const client = await getMongoClient();
  const db = client.db();
  const maps = await db
    .collection("maps")
    .find(
      { ownerId: new ObjectId(ownerId) },
      {
        projection: {
          ownerId: 1,
          title: 1,
          url: 1,
          description: 1,
          thumbnailUrl: 1,
          createdAt: 1,
          updatedAt: 1,
          isPrivate: 1,
        },
      },
    )
    .toArray();

  return maps.map(({ _id, ...rest }) => ({
    _id: _id.toString(),
    ...rest,
  }));
}
