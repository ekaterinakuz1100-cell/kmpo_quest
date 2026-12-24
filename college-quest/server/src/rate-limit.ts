import { config } from './config';

interface AttemptEntry {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
}

export interface LimitCheck {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export interface FailureResult extends LimitCheck {
  blocked: boolean;
  attempts: number;
}

/** In-memory rate limiter для попыток входа по кодам. */
export class LoginRateLimiter {
  private attempts = new Map<string, AttemptEntry>();

  constructor(
    private readonly maxAttempts: number = config.loginMaxAttempts,
    private readonly windowMs: number = config.loginWindowMinutes * 60 * 1000,
    private readonly blockMs: number = config.loginBlockMinutes * 60 * 1000,
  ) {}

  private normalize(key: string): AttemptEntry | null {
    const now = Date.now();
    const entry = this.attempts.get(key);
    if (!entry) return null;
    if (entry.blockedUntil > 0) {
      if (entry.blockedUntil > now) return entry;
      this.attempts.delete(key);
      return null;
    }
    if (now - entry.windowStartedAt > this.windowMs) {
      this.attempts.delete(key);
      return null;
    }
    return entry;
  }

  check(key: string): LimitCheck {
    const entry = this.normalize(key);
    if (!entry) return { allowed: true, retryAfterSeconds: 0, remaining: this.maxAttempts };
    if (entry.blockedUntil > Date.now()) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.blockedUntil - Date.now()) / 1000)),
        remaining: 0,
      };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, this.maxAttempts - entry.failures) };
  }

  recordFailure(key: string): FailureResult {
    const now = Date.now();
    let entry = this.normalize(key);
    if (!entry) {
      entry = { failures: 0, windowStartedAt: now, blockedUntil: 0 };
    }
    entry.failures += 1;
    let blocked = false;
    if (entry.failures >= this.maxAttempts) {
      entry.blockedUntil = now + this.blockMs;
      blocked = true;
    }
    this.attempts.set(key, entry);
    return {
      allowed: !blocked,
      blocked,
      attempts: entry.failures,
      retryAfterSeconds: blocked ? Math.ceil(this.blockMs / 1000) : 0,
      remaining: Math.max(0, this.maxAttempts - entry.failures),
    };
  }

  recordSuccess(key: string): void {
    this.attempts.delete(key);
  }

  prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.attempts) {
      if (entry.blockedUntil > 0) {
        if (entry.blockedUntil <= now) this.attempts.delete(key);
      } else if (now - entry.windowStartedAt > this.windowMs) {
        this.attempts.delete(key);
      }
    }
  }

  /** Только для тестов. */
  reset(): void {
    this.attempts.clear();
  }
}

const pruneTimer = setInterval(() => {
  staffLoginLimiter.prune();
  sessionLoginLimiter.prune();
}, 5 * 60 * 1000);
pruneTimer.unref();

export const staffLoginLimiter = new LoginRateLimiter();
export const sessionLoginLimiter = new LoginRateLimiter();
