import type { Request, Response, NextFunction } from 'express';
import type { RateLimitSettings } from './settings.js';

// In-process limiter for /api/*. Fine for a single Node process (Docker
// default). A max of 0 disables it for tests that fire many requests.

type HitLog = Map<string, number[]>;

interface RateLimitOptions extends RateLimitSettings {
  // Bucket key; defaults to the caller's IP. Null leaves the request out of
  // this limiter.
  keyFn?: (req: Request) => string | null;
}

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

// Drop bucket keys whose every timestamp is older than the window. Called on a
// timer so IPs that are seen once and never again don't accumulate forever on
// a long-running public host.
export function pruneStale(hits: Map<string, number[]>, now: number, windowMs: number): void {
  const cutoff = now - windowMs;
  for (const [key, times] of hits) {
    if (times.every((t) => t <= cutoff)) hits.delete(key);
  }
}

export function rateLimit(options: RateLimitOptions): (req: Request, res: Response, next: NextFunction) => void {
  const hits: HitLog = new Map();
  const { windowMs, max, keyFn } = options;

  // unref() so this timer never keeps the process alive.
  if (max > 0) {
    const sweep = setInterval(() => pruneStale(hits, Date.now(), windowMs), windowMs);
    sweep.unref?.();
  }

  return (req, res, next) => {
    if (max <= 0) {
      next();
      return;
    }

    const key = keyFn ? keyFn(req) : clientIp(req);
    if (key === null) {
      next();
      return;
    }
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= max) {
      res.status(429).json({ error: 'Too many requests' });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

function submittedUsername(req: Request): string {
  const body = req.body as { username?: unknown } | undefined;
  return typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
}

// Stricter limiter for the credential routes (/api/auth/*). Each request counts
// against two buckets: one per address, route and submitted username, and one
// per route and username alone, so guesses at one account spread over many
// addresses still hit the limit.
export function authRateLimit(
  { windowMs, max }: RateLimitSettings,
): (req: Request, res: Response, next: NextFunction) => void {
  const perAddress = rateLimit({ windowMs, max, keyFn: (req) => `${clientIp(req)}|${req.path}|${submittedUsername(req)}` });
  const perAccount = rateLimit({
    windowMs,
    max,
    keyFn: (req) => (submittedUsername(req) ? `${req.path}|${submittedUsername(req)}` : null),
  });
  return (req, res, next) => perAddress(req, res, () => perAccount(req, res, next));
}
