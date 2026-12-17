import { ObjectId } from "mongodb";
import { auth } from "@/lib/auth";
import { getMongoClient } from "@/lib/mongodb";
import { findUserByEmail } from "@/lib/userModel";
import { guestPlayerId, newGuestKey } from "@/lib/pixelGuest";
import {
  areaError, COLOR_PATTERN, cooldownSecondsFor, DEFAULT_COOLDOWN, isPoint, pickCell, resizePaint, polygonVertices, sameBoundary,
  type Paint, type PixelArea, type PixelBoard,
} from "@/app/types/pixelGrid";
import { validPlacement } from "@/app/types/mapLabel";
import { isDrawingAdminVisibleInList } from "@/app/types/mapVisibility";
import type { DrawingExport } from "@/app/types/myTypes";
import {
  allowanceAt, checkpointDue, EVENT_COLORS, phaseAt, rescheduleEvent, validRate, WHITE,
  type PixelEvent, type SnapshotInfo,
} from "@/app/types/pixelEvent";

type Context = { params: Promise<{ id: string }> };
type StoredArea = PixelArea & { cooldownSince?: number };
type BoardDoc = {
  _id: ObjectId;
  version: number;
  configVersion: number;
  areas: StoredArea[];
  paint?: Record<string, Paint>;
  last?: Record<string, Record<string, number>>;
  allowGuests?: boolean;
  showGridOnLoad?: boolean;
  event?: PixelEvent;
  turns?: Record<string, number[]>;
  lastPaintAt?: number;
};
type Snapshot = SnapshotInfo & { _id: string; paint: Record<string, Paint> };

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function failure(error: string, status = 400) {
  return reply({ error }, status);
}

async function handle(request: Request, context: Context, retryBody?: object): Promise<Response> {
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
  if (request.method === "PATCH" && !canManage) return failure("Only the map owner can change areas.", 403);

  // Only a signed-in account can manage the map. A guest key identifies a
  // timer only, and is ignored whenever a real account is signed in.
  const playerId = userId ?? guestPlayerId(String(_id), request.headers.get("X-Pixel-Guest"));
  // Read only this player's timers. Paint and timers never enter the map
  // builder's full-document saves or the public map metadata.
  const params = request.method === "GET" ? new URL(request.url).searchParams : null;
  const history = params?.get("history") ?? null;
  const since = params?.get("since");
  const knownVersion = since && /^\d+$/.test(since) ? Number(since) : null;
  if (history !== null && !canManage) return failure("Only the map owner can view snapshots.", 403);
  const board = await boards.findOne({ _id }, { projection: {
    areas: 1, version: 1, configVersion: 1, allowGuests: 1, showGridOnLoad: 1, event: 1, lastPaintAt: 1,
    // A full campus can have over 150k painted cells. Reuse them when
    // only the clock or allowance changed since this viewer's last poll.
    ...(request.method !== "POST" && history === null ? {
      paint: knownVersion == null ? 1 : { $cond: [{ $eq: ["$version", knownVersion] }, "$$REMOVE", "$paint"] },
    } : {}),
    ...(playerId ? { ["last." + playerId]: 1, ["turns." + playerId]: 1 } : {}),
  } });
  const event = board?.event;
  // An event always controls its own access, even if the map used to allow guests.
  const guestAccess = !map.isPrivate && (event ? event.allowGuests : board?.allowGuests) === true;
  if (request.method === "POST" && !userId) {
    if (!guestAccess) return failure("Sign in to paint.", 401);
    if (!playerId) return failure("Refresh the map to continue as a guest.", 401);
  }
  const snapshots = db.collection<Snapshot>("mapPixelSnapshots");
  const prefix = _id + ":" + (event?.archiveStartAt ?? event?.startAt) + ":";
  // Keep a single immutable checkpoint per changed hour, plus manual saves
  // and the full-color finale. An idle interval needs no scheduled job.
  async function checkpoint(kind: SnapshotInfo["kind"]) {
    if (!board || !event) return false;
    const source = board.paint ? board : await boards.findOne({ _id, version: board.version },
      { projection: { paint: 1 } });
    if (!source) return false;
    const key = prefix + board.version;
    await snapshots.updateOne({ _id: key }, {
      $setOnInsert: { version: board.version, at: board.lastPaintAt ?? Date.now(), paint: source.paint ?? {},
        ...(kind !== "color" && { kind }) },
      ...(kind === "color" && { $set: { kind } }),
    }, { upsert: true });
    return true;
  }
  if (history !== null) {
    if (!event) return failure("No pixel event.", 404);
    if (history === "list") {
      const items = await snapshots.find({ _id: { $gte: prefix, $lt: prefix + "\uffff" } },
        { projection: { _id: 0, version: 1, at: 1, kind: 1 } }).sort({ version: -1 }).toArray();
      return reply({ items });
    }
    if (!/^\d+$/.test(history)) return failure("Invalid snapshot.");
    const item = await snapshots.findOne({ _id: prefix + history }, { projection: { _id: 0 } });
    return item ? reply(item) : failure("Snapshot not found.", 404);
  }
  const areas = board?.areas ?? [];
  // Only load geometry for linked areas. The server always checks a saved
  // polygon, never a client-supplied replacement for its shape.
  async function linkedDrawings(ids: string[]) {
    const found = new Map<string, DrawingExport>();
    if (!ids.length) return found;
    const data = await db.collection("maps").findOne({ _id }, { projection: {
      categories: 1, polygons: { $filter: { input: "$polygons", as: "p",
        cond: { $in: ["$$p.attributes.id", { $literal: ids }] } } },
    } });
    for (const g of (data?.polygons ?? []) as DrawingExport[]) {
      if (g.geometry.type === "polygon" && g.attributes.id &&
          (canManage || isDrawingAdminVisibleInList(data?.categories ?? [], g.attributes))) {
        found.set(g.attributes.id, g);
      }
    }
    return found;
  }
  const configVersion = board?.configVersion ?? 0;
  const last = playerId ? board?.last?.[playerId] : undefined;
  const nextTime = (area: StoredArea) => {
    const previous = last?.[area.id];
    const seconds = cooldownSecondsFor(area);
    if (!seconds || previous == null || previous < (area.cooldownSince ?? 0)) return 0;
    return previous + seconds * 1000;
  };

  if (request.method === "GET") {
    const polygons = await linkedDrawings(areas.flatMap(a => a.polygonId ? [a.polygonId] : []));
    const now = Date.now();
    const allowance = event ? allowanceAt(event, board?.turns?.[playerId ?? ""] ?? [], now).allowance : undefined;
    const visible = areas.flatMap(a => {
      const lock = event ? { locked: !(event.unlocks[a.id] <= now) } : {};
      if (!a.polygonId) return [{ ...a, ...lock }];
      const drawing = polygons.get(a.polygonId);
      const needsSync = !sameBoundary(a.vertices, polygonVertices(drawing?.geometry));
      if (needsSync && !canManage) return [];
      return [{ ...a, ...lock, name: drawing?.attributes.name?.trim().slice(0, 64) || a.name, needsSync }];
    });
    const data: PixelBoard = {
      areas: visible, configVersion, canManage, allowGuests: guestAccess,
      showGridOnLoad: board?.showGridOnLoad === true,
      paint: Object.fromEntries(visible.filter(a => board?.paint?.[a.id]).map(a => [a.id, board!.paint![a.id]])),
      nextAt: Object.fromEntries(visible.map(area => [area.id, allowance?.nextAt ?? nextTime(area)])),
      serverTime: now,
      ...(event && { event, allowance }),
    };
    const response = board && knownVersion === board.version
      ? reply({ ...data, version: board.version, unchanged: true })
      : reply(event ? { ...data, version: board?.version } : data);
    if (guestAccess && !playerId) {
      response.headers.set("X-Pixel-Guest", newGuestKey(String(_id)));
    }
    return response;
  }

  const input = retryBody ?? await request.json().catch(() => null);
  if (!input || typeof input !== "object") return failure("Invalid request.");
  if (input.configVersion !== configVersion) return failure("The areas changed. Refresh and try again.", 409);
  const area = areas.find(item => item.id === input.areaId);
  if (request.method === "POST") {
    if (!area || !board || !playerId) return failure("Choose a painting area.");
    if (area.polygonId) {
      const drawing = (await linkedDrawings([area.polygonId])).get(area.polygonId);
      if (!sameBoundary(area.vertices, polygonVertices(drawing?.geometry))) {
        return failure("This polygon changed. Painting is paused until the owner reviews its boundary.", 409);
      }
    }
    const erasing = input.action === "erase";
    if (input.action !== undefined && !erasing) return failure("Invalid pixel action.");
    if (!isPoint(input.point) || typeof input.color !== "string" || !COLOR_PATTERN.test(input.color)) {
      return failure("Choose a map pixel and a valid color.");
    }
    const cell = pickCell(area, input.point);
    if (!cell) return failure("The pixel must be inside the painting area.", 403);
    const now = Date.now();
    if (event) {
      const phase = phaseAt(event, now);
      if (phase === "closed") return failure("The event has ended.", 403);
      if (phase === "waiting" || !(event.unlocks[area.id] <= now)) return failure("This roof is locked.", 403);
      if (erasing && !canManage) return failure("Only the owner can erase pixels.", 403);
      const color = input.color.toLowerCase();
      if (!erasing && !(phase === "white" ? color === WHITE : EVENT_COLORS.includes(color))) {
        return failure(phase === "white" ? "Only white is available until painting closes." : "Choose a palette color.", 403);
      }
      const previous = board.turns?.[playerId];
      const { times, allowance } = allowanceAt(event, previous ?? [], now);
      if (!allowance.remaining) return reply({ error: "Waiting for the next pixel.", ...allowance, serverTime: now }, 429);
      const kind = checkpointDue(event, board.lastPaintAt, now);
      // Several players can arrive at the same checkpoint. Only one can
      // advance that revision. Re-read once for the others, including all
      // phase, quota and config checks. Never replay a successful write.
      const conflict = () => kind && !retryBody
        ? handle(request, context, input)
        : failure("The pixel or your allowance changed. Try again.", 409);
      if (kind && !await checkpoint(kind)) return conflict();
      const timer = "turns." + playerId;
      const pixel = "paint." + area.id + "." + cell.key;
      const updated = [...times, now];
      // Compare just this player's previous window. Concurrent writes from
      // other players are independent, even when they repaint the same cell.
      const result = await boards.updateOne({
        _id, configVersion, [timer]: previous ?? { $exists: false },
        ...(kind && { version: board.version }),
        ...(erasing && { [pixel]: color }),
        ...(phase === "color" && { $or: [{ lastPaintAt: { $exists: false } }, { lastPaintAt: { $lt: event.whiteAt } }] }),
      }, {
        $set: { [timer]: updated, ...(!erasing && { [pixel]: color }) },
        ...(erasing && { $unset: { [pixel]: "" as const } }),
        $max: { lastPaintAt: now }, $inc: { version: 1 },
      });
      if (!result.matchedCount) return conflict();
      const next = allowanceAt(event, updated, now).allowance;
      return reply({ areaId: area.id, key: cell.key, color: erasing ? null : color,
        allowance: next, nextAt: next.nextAt, serverTime: now });
    }
    if (erasing && !userId) return failure("Guests cannot erase pixels.", 403);
    const waitMs = cooldownSecondsFor(area) * 1000;
    const nextAt = nextTime(area);
    if (now < nextAt) return reply({ error: "This area is cooling down.", nextAt, serverTime: now }, 429);
    const timer = "last." + playerId + "." + area.id;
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
        nextAt: (latest.last?.[playerId]?.[area.id] ?? now) + waitMs }, 429);
    }
    return reply({ areaId: area.id, key: cell.key, color: erasing ? null : color,
      nextAt: waitMs ? now + waitMs : 0, serverTime: now });
  }

  const conflict = () => failure("The board changed. Review the current areas and try again.", 409);
  async function createBoard(areas: StoredArea[], settings: Pick<BoardDoc, "allowGuests" | "showGridOnLoad"> = {}) {
    try {
      await boards.insertOne({ _id, areas, allowGuests: false, ...settings, version: 1, configVersion: 1 });
      return reply({ ok: true });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return conflict();
      throw error;
    }
  }
  async function updateToggle(field: "allowGuests" | "event.allowGuests" | "showGridOnLoad", value: boolean) {
    const result = await boards.updateOne({ _id, configVersion }, {
      $set: { [field]: value },
      $inc: { configVersion: 1, version: 1 },
    });
    return result.matchedCount ? reply({ ok: true }) : failure("Settings changed. Refresh and retry.", 409);
  }
  if (input.action === (event ? "eventGuests" : "boardGuests")) {
    if (typeof input.allowGuests !== "boolean" || (input.allowGuests && map.isPrivate)) {
      return failure("Guest painting is only available on public maps.");
    }
    if (!board) return createBoard([], { allowGuests: input.allowGuests });
    return updateToggle(event ? "event.allowGuests" : "allowGuests", input.allowGuests);
  }
  if (!event && input.action === "boardGrid") {
    if (typeof input.showGridOnLoad !== "boolean") return failure("Choose whether to show the grid on load.");
    if (!board) return createBoard([], { showGridOnLoad: input.showGridOnLoad });
    return updateToggle("showGridOnLoad", input.showGridOnLoad);
  }
  if (event && board) {
    if (input.action === "snapshot") {
      await checkpoint("manual");
      return reply({ ok: true });
    }
    if (input.action === "eventSchedule") {
      const updated = rescheduleEvent(event, input.startAt, input.whiteAt, input.endAt);
      if (!updated) return failure("Set the opening before the white-only phase and the close after it.");
      const result = await boards.updateOne({ _id, configVersion }, {
        $set: { event: updated }, $inc: { configVersion: 1, version: 1 },
      });
      return result.matchedCount ? reply({ ok: true }) : failure("Settings changed. Refresh and retry.", 409);
    }
    if (input.action === "eventRate") {
      const { limit, seconds } = input;
      if (!validRate(limit, seconds)) return failure("Choose 1–500 pixels and 1–86,400 seconds.");
      const result = await boards.updateOne({ _id, configVersion }, {
        $set: { "event.limit": limit, "event.seconds": seconds }, $inc: { configVersion: 1, version: 1 },
      });
      return result.matchedCount ? reply({ ok: true }) : failure("Settings changed. Refresh and retry.", 409);
    }
    return failure("Event grids are fixed to keep the painting history aligned.", 409);
  }
  if (input.areaId != null && !area) return failure("Area not found.", 404);
  let updated: StoredArea[];
  const changes: Record<string, Paint> = {};
  if (input.action === "remove" && area) {
    updated = areas.filter(a => a.id !== area.id);
  } else if (input.action === "detach" && area?.polygonId) {
    const { polygonId, ...standalone } = area;
    updated = areas.map(a => a.id === area.id ? standalone : a);
  } else if (input.action === "save") {
    const enabled = input.cooldownEnabled === undefined ? area?.cooldownEnabled : input.cooldownEnabled;
    const polygonId = area?.polygonId ?? input.polygonId;
    let vertices = area?.vertices ?? input.vertices;
    let shapeChanged = false;
    if (polygonId !== undefined) {
      if (typeof polygonId !== "string" || !polygonId || polygonId.length > 256) return failure("Invalid polygon.");
      if (areas.some(a => a.id !== area?.id && a.polygonId === polygonId)) return failure("This polygon already has a pixel boundary.");
      const drawing = (await linkedDrawings([polygonId])).get(polygonId);
      const ring = polygonVertices(drawing?.geometry);
      if (!ring) return failure("Choose a saved polygon with a single outline and no holes.");
      if (!Array.isArray(input.vertices) || !input.vertices.every(isPoint) || !sameBoundary(input.vertices, ring)) {
        return failure("The polygon changed. Reload the map and check its outline.", 409);
      }
      shapeChanged = !!area && !sameBoundary(area.vertices, ring);
      if (shapeChanged && input.confirmShape !== true) return failure("Review the changed outline before applying it.");
      if (!area || shapeChanged) vertices = ring;
    }
    const label = polygonId ? undefined : input.label === undefined ? area?.label : input.label;
    if (label != null && (typeof label.text !== "string" || !label.text.trim() || label.text.length > 96 ||
        !Number.isFinite(label.fontSize) || label.fontSize < 3 || label.fontSize > 96 || !validPlacement(label))) {
      return failure("Check the label text, size, offsets and rotation.");
    }
    const borderWidth = input.borderWidth === undefined ? area?.borderWidth : input.borderWidth;
    const value: StoredArea = {
      id: area?.id ?? new ObjectId().toString(),
      name: typeof input.name === "string" ? input.name.trim() : "",
      vertices,
      ...(polygonId ? { polygonId } : {}),
      ...(borderWidth !== undefined ? { borderWidth } : {}),
      ...(label ? { label: { text: label.text.trim(), fontSize: label.fontSize,
        ...(label.referenceResolution !== undefined ? { referenceResolution: label.referenceResolution } : {}),
        offsetX: label.offsetX ?? 0, offsetY: label.offsetY ?? 0, rotation: label.rotation ?? 0 } } : {}),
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
    if (area && (shapeChanged || value.pixelSize !== area.pixelSize)) {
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
  if (!board) return createBoard(updated);
  // Owners can switch cooldowns during a burst of writes. Only changes that
  // replace or remove paint need to guard against intervening pixel writes.
  const changesPaint = input.action === "remove" || Object.keys(changes).length > 0;
  const result = await boards.updateOne({ _id, ...(changesPaint ? { version: board.version } : { configVersion }) }, {
    $set: { areas: updated, ...changes },
    ...(input.action === "remove" ? { $unset: { ["paint." + area!.id]: "" as const } } : {}),
    $inc: { version: 1, configVersion: 1 },
  });
  return result.matchedCount ? reply({ ok: true }) : conflict();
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
