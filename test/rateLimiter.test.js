const test = require('node:test');
const assert = require('node:assert/strict');
const { SlidingWindowRateLimiter } = require('../utils/rateLimiter');

test('SlidingWindowRateLimiter allows up to `max` hits per window, then flags the rest', () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 10_000, max: 3 });
  assert.equal(limiter.hit('a'), false);
  assert.equal(limiter.hit('a'), false);
  assert.equal(limiter.hit('a'), false);
  assert.equal(limiter.hit('a'), true, '4th hit within the window should be flagged');
});

test('SlidingWindowRateLimiter tracks separate keys independently', () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 10_000, max: 1 });
  assert.equal(limiter.hit('a'), false);
  assert.equal(limiter.hit('b'), false, "a different key's count must not be shared with 'a'");
});

test('SlidingWindowRateLimiter forgets hits once the window elapses', async () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 50, max: 1 });
  assert.equal(limiter.hit('a'), false);
  assert.equal(limiter.hit('a'), true);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(limiter.hit('a'), false, 'old hits outside the window should no longer count');
});
