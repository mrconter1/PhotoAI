// Server-only: the two brakes on the paid AI route. Imported by the API
// routes, never by client code.

import { createHash, timingSafeEqual } from "crypto";

/** Whether this deployment asks for an access code (ACCESS_CODE is set). */
export function accessCodeRequired(): boolean {
  return !!process.env.ACCESS_CODE;
}

/**
 * True when no code is configured, or when the request carries the right one
 * in `x-access-code`. Both sides are hashed first so the comparison is over
 * equal lengths and takes the same time wherever the first difference is.
 */
export function accessCodeOk(req: Request): boolean {
  const expected = process.env.ACCESS_CODE;
  if (!expected) return true;
  const given = req.headers.get("x-access-code") ?? "";
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

const DEFAULT_MAX = 20;
const DEFAULT_WINDOW_SECONDS = 600;

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const hits = new Map<string, { count: number; resetAt: number }>();

/**
 * Best-effort per-IP limit: RATE_LIMIT_MAX requests (default 20; one version
 * of an edit is one request) per RATE_LIMIT_WINDOW_SECONDS (default 600).
 * RATE_LIMIT_MAX=0 turns it off.
 *
 * The counts live in this process's memory. On serverless every instance has
 * its own, and they are gone when the instance is recycled, so this is a
 * brake on casual overuse and not a guarantee. The real guard against a large
 * bill is a spend cap set at the provider.
 *
 * Returns null when the request may go ahead, otherwise the number of seconds
 * until the caller's window resets.
 */
export function rateLimited(req: Request): number | null {
  const max = Math.floor(envNumber("RATE_LIMIT_MAX", DEFAULT_MAX));
  if (max === 0) return null;
  const windowMs = Math.max(1, envNumber("RATE_LIMIT_WINDOW_SECONDS", DEFAULT_WINDOW_SECONDS)) * 1000;

  // The platform puts the client's address first in x-forwarded-for. Without
  // a proxy (local use) there is no header and every caller shares one bucket.
  const ip =
    (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";

  const now = Date.now();
  if (hits.size > 5000) {
    for (const [key, hit] of hits) if (hit.resetAt <= now) hits.delete(key);
  }

  const hit = hits.get(ip);
  if (!hit || hit.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (hit.count >= max) return Math.max(1, Math.ceil((hit.resetAt - now) / 1000));
  hit.count += 1;
  return null;
}
