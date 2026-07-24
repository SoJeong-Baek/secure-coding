// Minimal in-memory sliding-window rate limiter. Good enough for a single-process
// deployment; a multi-instance deployment would need a shared store (e.g. Redis)
// since this state does not cross processes.
class SlidingWindowRateLimiter {
  constructor({ windowMs, max }) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map(); // key -> timestamps[]
  }

  // Records one hit for `key` and returns true if it exceeds the limit.
  hit(key) {
    const now = Date.now();
    const timestamps = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    timestamps.push(now);
    this.hits.set(key, timestamps);
    return timestamps.length > this.max;
  }

  reset(key) {
    this.hits.delete(key);
  }
}

module.exports = { SlidingWindowRateLimiter };
