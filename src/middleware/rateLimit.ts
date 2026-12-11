import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimitStore {
  private readonly buckets = new Map<string, Bucket>();
  private readonly cleanupTimer: ReturnType<typeof setInterval>;

  constructor(private readonly windowMs: number, private readonly maxRequests: number) {
    this.cleanupTimer = setInterval(() => this.prune(Date.now()), Math.max(windowMs, 30_000));
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  consume(key: string, nowMs: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    resetAt: number;
  } {
    const existing = this.buckets.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      const next: Bucket = { count: 1, resetAt: nowMs + this.windowMs };
      this.buckets.set(key, next);
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        resetAt: next.resetAt,
      };
    }

    if (existing.count >= this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: existing.resetAt,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      resetAt: existing.resetAt,
    };
  }

  prune(nowMs: number = Date.now()): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (nowMs >= bucket.resetAt) {
        this.buckets.delete(key);
      }
    }
  }
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  message?: string;
}) {
  const store = new RateLimitStore(options.windowMs, options.maxRequests);
  const errorMsg = options.message ?? 'Too many requests. Please wait a moment and try again.';

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const result = store.consume(`${options.keyPrefix}:${ip}`);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));

    if (!result.allowed) {
      res.status(429).json({ error: errorMsg });
      return;
    }

    next();
  };
}

