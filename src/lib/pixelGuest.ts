import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// This key identifies one browser's allowance on one map. It never represents
// an account, grants ownership, or appears in a public roster or snapshot.
function signature(mapId: string, nonce: string) {
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) throw new Error("Guest painting requires the server's auth secret.");
  return createHmac("sha256", secret).update("pixel-guest:v1:" + mapId + ":" + nonce).digest("base64url");
}

export function newGuestKey(mapId: string) {
  const nonce = randomBytes(16).toString("hex");
  return nonce + "." + signature(mapId, nonce);
}

export function guestPlayerId(mapId: string, key: string | null) {
  if (!key || !/^[a-f0-9]{32}\.[a-zA-Z0-9_-]{43}$/.test(key)) return;
  const [nonce, proof] = key.split(".");
  if (timingSafeEqual(Buffer.from(proof), Buffer.from(signature(mapId, nonce)))) {
    return "guest_" + nonce;
  }
}
