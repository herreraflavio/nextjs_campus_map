import { createHash } from "node:crypto";
import { ObjectId, type Db } from "mongodb";
import { auth } from "@/lib/auth";
import { getMongoClient } from "@/lib/mongodb";
import { findUserByEmail } from "@/lib/userModel";
import { isPoint, type XY } from "@/app/types/pixelGrid";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };
type Visitor = { _id: string; mapId: ObjectId; tab: string; point: XY | null; expires: Date };
const members = (db: Db) => db.collection<Visitor>("mapPixelPresence");
const noStore = { "Cache-Control": "private, no-store, no-transform" };
const empty = (status: number) => new Response(null, { status, headers: noStore });
const key = /^[a-f0-9]{32}$/;
const lifetime = 18_000;

let indexes: Promise<unknown> | undefined;
function ensureIndexes(db: Db) {
  return indexes ??= members(db).createIndexes([
    { key: { expires: 1 }, expireAfterSeconds: 0 },
    { key: { mapId: 1, expires: -1 } },
  ]).catch(error => { indexes = undefined; throw error; });
}

// Reuse short-lived reads across viewers on this process. MongoDB is the
// shared source of truth even when a stream reconnects on a different host.
function shared<T>(read: (db: Db, id: ObjectId) => Promise<T>, ms: number) {
  const cache = new Map<string, Promise<T>>();
  return (db: Db, id: ObjectId) => {
    const k = String(id);
    let pending = cache.get(k);
    if (!pending) {
      pending = read(db, id);
      cache.set(k, pending);
      setTimeout(() => cache.delete(k), ms);
    }
    return pending;
  };
}

const boardInfo = shared(async (db, _id) => {
  const [map, board] = await Promise.all([
    db.collection("maps").findOne({ _id }, { projection: { isPrivate: 1, ownerId: 1 } }),
    db.collection("mapPixelBoards").findOne({ _id, event: { $type: "object" } },
      { projection: { version: 1 } }),
  ]);
  if (!map || !board) return null;
  return { restrictedTo: map.isPrivate ? String(map.ownerId) : null, version: board.version };
}, 900);

const roster = shared(async (db, mapId) => {
  // TTL removes old records asynchronously. Check the deadline on every read.
  const filter = { mapId, expires: { $gt: new Date() } };
  const rows = await members(db).find(filter, { projection: { point: 1 } })
    .sort({ expires: -1 }).limit(32).toArray();
  const online = rows.length < 32 ? rows.length : await members(db).countDocuments(filter);
  const peers = rows.map(({ _id, point }) => ({ id: _id, point }));
  return { online, peers };
}, 320);

async function access(context: Context) {
  const { id } = await context.params;
  if (!ObjectId.isValid(id)) return null;
  const mapId = new ObjectId(id);
  const db = (await getMongoClient()).db("campusmap");
  const info = await boardInfo(db, mapId);
  if (!info) return null;
  if (info.restrictedTo !== null) {
    const email = (await auth())?.user?.email;
    const owner = email && await findUserByEmail(email);
    if (!owner || !owner._id || String(owner._id) !== info.restrictedTo) return null;
  }
  return { db, mapId, restrictedTo: info.restrictedTo };
}

export async function POST(request: Request, context: Context) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") return empty(403);
  if (Number(request.headers.get("content-length")) > 512) return empty(413);
  const body = await request.json().catch(() => null);
  if (typeof body?.key !== "string" || !key.test(body.key) || typeof body.tab !== "string" ||
      !key.test(body.tab) || (body.point !== null && !isPoint(body.point))) return empty(400);
  const map = await access(context);
  if (!map) return empty(404);
  const { db, mapId } = map;
  // Public aliases cannot be used to post another viewer's cursor. Neither
  // account details nor the original browser key are stored in this table.
  const _id = createHash("sha256").update(mapId + ":" + body.key).digest("hex").slice(0, 24);
  const tab: string = body.tab;
  if (body.leave === true) {
    await members(db).deleteOne({ _id, tab });
    return empty(204);
  }
  await ensureIndexes(db);
  const point: XY | null = body.point && [Math.round(body.point[0] * 4) / 4, Math.round(body.point[1] * 4) / 4];
  const expires = new Date(Date.now() + lifetime);
  await members(db).updateOne({ _id }, { $set: { mapId, tab, point, expires } }, { upsert: true });
  return Response.json({ id: _id }, { headers: noStore });
}

export async function GET(request: Request, context: Context) {
  const map = await access(context);
  if (!map) return empty(404);
  const { db, mapId, restrictedTo } = map;
  const encoder = new TextEncoder();
  const until = Date.now() + 50_000;
  let cancelled = false;
  let previous = "";
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      // Bound each response. EventSource reconnects to a fresh request after
      // closure, rechecking map access and recovering the latest positions.
      while (!cancelled && !request.signal.aborted && Date.now() < until) {
        const [info, live] = await Promise.all([boardInfo(db, mapId), roster(db, mapId)]);
        if (cancelled) return;
        if (!info || info.restrictedTo !== restrictedTo) break;
        const json = JSON.stringify({ ...live, version: info.version });
        if (json !== previous || Date.now() - sent > 7000) {
          controller.enqueue(encoder.encode("retry: 800\ndata: " + json + "\n\n"));
          previous = json;
          sent = Date.now();
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      if (!cancelled) controller.close();
    },
    cancel() { cancelled = true; },
  });
  return new Response(stream, { headers: { ...noStore, "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" } });
}
