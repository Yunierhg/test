const assert = require('assert');
const { CircuitBreaker, STATES } = require('../utils/circuitBreaker');

const originalNow = Date.now;

const setNow = (value) => {
  Date.now = () => value;
};

const resetNow = () => {
  Date.now = originalNow;
};

const mockLogger = {
  info: () => {},
  warn: () => {},
};

const run = () => {
  // Opens after 3 failures within window
  setNow(0);
  const breaker = new CircuitBreaker({ logger: mockLogger });
  breaker.recordFailure();
  breaker.recordFailure();
  breaker.recordFailure();
  assert.strictEqual(breaker.state, STATES.OPEN, 'Breaker should open after 3 failures');
  assert.strictEqual(breaker.status().backoffMs, 10_000, 'Backoff should double after opening');

  // Half-open allows a probe after nextAttemptAt
  setNow(6_000); // beyond initial nextAttemptAt (5s)
  assert.strictEqual(breaker.canAttempt(), true, 'Breaker should allow probe in half-open');
  assert.strictEqual(breaker.state, STATES.HALF_OPEN, 'State should transition to half-open');

  // Failing in half-open reopens and increases backoff
  breaker.recordFailure();
  assert.strictEqual(breaker.state, STATES.OPEN, 'Breaker should reopen after failure in half-open');
  assert.strictEqual(breaker.status().backoffMs, 20_000, 'Backoff should increase on reopen');

  // Success closes and resets backoff
  setNow(30_000); // advance time to allow probe
  breaker.canAttempt(); // moves to half-open
  breaker.recordSuccess();
  assert.strictEqual(breaker.state, STATES.CLOSED, 'Breaker should close after successful probe');
  assert.strictEqual(breaker.status().backoffMs, 5_000, 'Backoff should reset to base');
};

try {
  run();
  console.log('circuitBreaker.test.js passed');
} catch (err) {
  console.error('circuitBreaker.test.js failed', err);
  process.exitCode = 1;
} finally {
  resetNow();
}
