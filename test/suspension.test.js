const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PERMANENT_SUSPENSION,
  isValidDuration,
  computeSuspendedUntil,
  isCurrentlySuspended,
  isPermanentlySuspended
} = require('../utils/suspension');

test('isValidDuration accepts only the defined duration keys', () => {
  assert.equal(isValidDuration('3d'), true);
  assert.equal(isValidDuration('7d'), true);
  assert.equal(isValidDuration('30d'), true);
  assert.equal(isValidDuration('180d'), true);
  assert.equal(isValidDuration('permanent'), true);
  assert.equal(isValidDuration('1000d'), false);
  assert.equal(isValidDuration(''), false);
  assert.equal(isValidDuration(undefined), false);
});

test('computeSuspendedUntil adds the right offset for timed durations', () => {
  const now = 1_000_000_000_000;
  assert.equal(computeSuspendedUntil('3d', now), now + 3 * 24 * 60 * 60 * 1000);
  assert.equal(computeSuspendedUntil('7d', now), now + 7 * 24 * 60 * 60 * 1000);
  assert.equal(computeSuspendedUntil('30d', now), now + 30 * 24 * 60 * 60 * 1000);
  assert.equal(computeSuspendedUntil('180d', now), now + 180 * 24 * 60 * 60 * 1000);
});

test('computeSuspendedUntil returns the permanent sentinel for "permanent"', () => {
  assert.equal(computeSuspendedUntil('permanent', Date.now()), PERMANENT_SUSPENSION);
});

test('isCurrentlySuspended is true only while suspended_until is in the future', () => {
  const now = 1_000_000_000_000;
  assert.equal(isCurrentlySuspended({ suspended_until: now + 1000 }, now), true);
  assert.equal(isCurrentlySuspended({ suspended_until: now - 1000 }, now), false, 'an expired suspension must not count');
  assert.equal(isCurrentlySuspended({ suspended_until: null }, now), false);
  assert.equal(isCurrentlySuspended({}, now), false);
});

test('isPermanentlySuspended only matches the permanent sentinel value', () => {
  assert.equal(isPermanentlySuspended({ suspended_until: PERMANENT_SUSPENSION }), true);
  assert.equal(isPermanentlySuspended({ suspended_until: Date.now() + 999_999_999 }), false);
});
