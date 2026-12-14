import { ObjectId } from "mongodb";
import { auth } from "@/lib/auth";
import { getMongoClient } from "@/lib/mongodb";
import { findUserByEmail } from "@/lib/userModel";
import {
  areaError, COLOR_PATTERN, cooldownSecondsFor, DEFAULT_COOLDOWN, isPoint, pickCell, resizePaint,
  type Paint, type PixelArea, type PixelBoard,
} from "@/app/types/pixelGrid";

type Context = { params: Promise<{ id: string }> };
type StoredArea = PixelArea & { cooldownSince?: number };
type BoardDoc = {
  _id: ObjectId;
  version: number;
  configVersion: number;
  areas: StoredArea[];
  paint?: Record<string, Paint>;
  last?: Record<string, Record<string, number>>;
};

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function failure(error: string, status = 400) {
  return reply({ error }, status);
}

async function handle(request: Request, context: Context) {
  const { id } = await context.params;
  if (!ObjectId.isValid(id)) return failure("Invalid map.", 400);
  const _id = new ObjectId(id);
  const db = (await getMongoClient()).db("campusmap");
  const boards = db.collection<BoardDoc>("mapPixelBoards");
  const map = await db.collection("maps").findOne({ _id }, { projection: { isPrivate: 1, ownerId: 1 } });
  if (!map) return failure("Map not found.", 404);

  const session = await auth();
  const email = session?.user?.email;
  const user = email ? await findUserByEmail(email) : null;
  const userId = user?._id?.toString();
  const canManage = !!userId && map.ownerId?.toString() === userId;
  if (map.isPrivate && !canManage) return failure("Private map.", 403);
  if (request.method !== "GET" && !userId) return failure("Sign in to paint.", 401);
  if (request.method === "PATCH" && !canManage) return failure("Only the map owner can change areas.", 403);

  // Read only this account's timers. Paint and timers never enter the map
  // builder's full-document saves or the public map metadata.
  const board = await boards.findOne({ _id }, { projection: {
    areas: 1, version: 1, configVersion: 1,
    ...(request.method !== "POST" ? { paint: 1 } : {}),
    ...(userId ? { ["last." + userId]: 1 } : {}),
  } });
  const areas = board?.areas ?? [];
  const configVersion = board?.configVersion ?? 0;
  const last = userId ? board?.last?.[userId] : undefined;
  const nextTime = (area: StoredArea) => {
    const previous = last?.[area.id];
    const seconds = cooldownSecondsFor(area);
    if (!seconds || previous == null || previous < (area.cooldownSince ?? 0)) return 0;
    return previous + seconds * 1000;
  };

  if (request.method === "GET") {
    const data: PixelBoard = {
      areas, configVersion, paint: board?.paint ?? {}, canManage,
      nextAt: Object.fromEntries(areas.map(area => [area.id, nextTime(area)])),
      serverTime: Date.now(),
    };
    return reply(data);
  }

  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object") return failure("Invalid request.");
  if (input.configVersion !== configVersion) return failure("The areas changed. Refresh and try again.", 409);
  const area = areas.find(item => item.id === input.areaId);
  if (request.method === "POST") {
    if (!area || !board || !userId) return failure("Choose a painting area.");
    const erasing = input.action === "erase";
    if (input.action !== undefined && !erasing) return failure("Invalid pixel action.");
    if (!isPoint(input.point) || typeof input.color !== "string" || !COLOR_PATTERN.test(input.color)) {
      return failure("Choose a map pixel and a valid color.");
    }
    const cell = pickCell(area, input.point);
    if (!cell) return failure("The pixel must be inside the painting area.", 403);
    const now = Date.now();
    const waitMs = cooldownSecondsFor(area) * 1000;
    const nextAt = nextTime(area);
    if (now < nextAt) return reply({ error: "This area is cooling down.", nextAt, serverTime: now }, 429);
    const timer = "last." + userId + "." + area.id;
    const color = input.color.toLowerCase();
    const pixel = "paint." + area.id + "." + cell.key;
    const values: Record<string, string | number> = {};
    if (waitMs) values[timer] = now;
    if (!erasing) values[pixel] = color;
    // Only erase the color the user confirmed. An empty or repainted cell
    // must not spend the user's turn, even during simultaneous edits.
    const result = await boards.updateOne({
      _id, configVersion,
      ...(erasing ? { [pixel]: color } : {}),
      ...(waitMs ? { $or: [
        { [timer]: { $exists: false } },
        { [timer]: { $lte: Math.max(now - waitMs, (area.cooldownSince ?? 0) - 1) } },
      ] } : {}),
    }, {
      ...(Object.keys(values).length ? { $set: values } : {}),
      ...(erasing ? { $unset: { [pixel]: "" as const } } : {}),
      $inc: { version: 1 },
    });
    if (!result.matchedCount) {
      const changed = () => failure("The pixel or area changed. Check your selection and try again.", 409);
      if (!waitMs) return changed();
      const latest = await boards.findOne({ _id }, { projection: {
        [timer]: 1, configVersion: 1, ...(erasing ? { [pixel]: 1 } : {}),
      } });
      if (latest?.configVersion !== configVersion) return failure("The area changed. Pick a pixel again.", 409);
      if (erasing && latest.paint?.[area.id]?.[cell.key] !== color) return changed();
      return reply({ error: "This area is cooling down.", serverTime: Date.now(),
        nextAt: (latest.last?.[userId]?.[area.id] ?? now) + waitMs }, 429);
    }
    return reply({ areaId: area.id, key: cell.key, color: erasing ? null : color,
      nextAt: waitMs ? now + waitMs : 0, serverTime: now });
  }

  if (input.areaId != null && !area) return failure("Area not found.", 404);
  const conflict = () => failure("The board changed. Review the current areas and try again.", 409);
  let updated: StoredArea[];
  const changes: Record<string, Paint> = {};
  if (input.action === "remove" && area) {
    updated = areas.filter(a => a.id !== area.id);
  } else if (input.action === "save") {
    const enabled = input.cooldownEnabled === undefined ? area?.cooldownEnabled : input.cooldownEnabled;
    const value: StoredArea = {
      id: area?.id ?? new ObjectId().toString(),
      name: typeof input.name === "string" ? input.name.trim() : "",
      vertices: area?.vertices ?? input.vertices,
      pixelSize: input.pixelSize,
      cooldownSeconds: input.cooldownSeconds === undefined
        ? area?.cooldownSeconds || DEFAULT_COOLDOWN : input.cooldownSeconds,
      ...(enabled !== undefined ? { cooldownEnabled: enabled } : {}),
    };
    const error = areaError(value, areas);
    if (error) return failure(error);
    // A new cooldown starts with the first placement after re-enabling.
    if (area && cooldownSecondsFor(value)) {
      if (!cooldownSecondsFor(area)) value.cooldownSince = Date.now();
      else if (area.cooldownSince) value.cooldownSince = area.cooldownSince;
    }
    updated = area ? areas.map(a => a.id === area.id ? value : a) : [...areas, value];
    if (area && value.pixelSize !== area.pixelSize) {
      const paint = board?.paint?.[area.id] ?? {};
      const resized = resizePaint(area, value, paint);
      if (Object.keys(resized).length < Object.keys(paint).length && input.confirmResize !== true) {
        return failure("Some painted cells will merge or drop outside the new grid. Confirm the resize first.");
      }
      changes["paint." + area.id] = resized;
    }
  } else {
    return failure("Choose a valid area action.");
  }
  if (!board) {
    try {
      await boards.insertOne({ _id, areas: updated, version: 1, configVersion: 1 });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return conflict();
      throw error;
    }
  } else {
    // Owners can switch cooldowns during a burst of writes. Only changes that
    // replace or remove paint need to guard against intervening pixel writes.
    const changesPaint = input.action === "remove" || Object.keys(changes).length > 0;
    const result = await boards.updateOne({ _id, ...(changesPaint ? { version: board.version } : { configVersion }) }, {
      $set: { areas: updated, ...changes },
      ...(input.action === "remove" ? { $unset: { ["paint." + area!.id]: "" as const } } : {}),
      $inc: { version: 1, configVersion: 1 },
    });
    if (!result.matchedCount) return conflict();
  }
  return reply({ ok: true });
}

async function respond(request: Request, context: Context) {
  try {
    return await handle(request, context);
  } catch (error) {
    console.error("Pixel board request failed", error);
    return failure("Could not update the pixel board. Please try again.", 500);
  }
}

export { respond as GET, respond as POST, respond as PATCH };
