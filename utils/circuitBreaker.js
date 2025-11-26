const WINDOW_MS = 30_000;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;

const MESSAGES = {
  CLOSED_AFTER_PROBE: 'Circuit closed after successful probe',
  OPENED_BACKOFF: 'Circuit opened; backing off',
};

/**
 * Circuit states used to avoid magic strings.
 * @readonly
 * @enum {string}
 */
const STATES = {
  CLOSED: 'closed',
  OPEN: 'open',
  HALF_OPEN: 'half-open',
};

/**
 * Current epoch time in milliseconds.
 * @returns {number}
 */
const now = () => Date.now();

/**
 * Minimal circuit breaker with rolling failure window, exponential backoff,
 * and half-open probe attempts.
 */
class CircuitBreaker {
  /**
   * @param {Object} params
   * @param {import('./logger').logger} params.logger Logger instance to record transitions.
   */
  constructor({ logger }) {
    this.state = STATES.CLOSED;
    this.failureTimestamps = [];
    this.nextAttemptAt = 0;
    this.backoffMs = BASE_BACKOFF_MS;
    this.logger = logger;
    this.probeInFlight = false;
  }

  /**
   * Drop failure timestamps that fall outside the rolling window.
   * @private
   */
  _prune() {
    const cutoff = now() - WINDOW_MS;
    this.failureTimestamps = this.failureTimestamps.filter((t) => t >= cutoff);
  }

  /**
   * Determine if the circuit allows an attempt right now.
   * Transitions open -> half-open when a probe is permitted.
   * @returns {boolean}
   */
  canAttempt() {
    this._prune();
    if (this.state === STATES.OPEN) {
      if (now() >= this.nextAttemptAt && !this.probeInFlight) {
        this.state = STATES.HALF_OPEN;
        this.probeInFlight = true;
        return true;
      }
      return false;
    }
    return true;
  }

  /**
   * Mark a successful call, closing the circuit and resetting backoff.
   */
  recordSuccess() {
    this.failureTimestamps = [];
    this.backoffMs = BASE_BACKOFF_MS;
    this.probeInFlight = false;
    if (this.state !== STATES.CLOSED) {
      this.state = STATES.CLOSED;
      this.logger?.info?.(MESSAGES.CLOSED_AFTER_PROBE);
    }
  }

  /**
   * Mark a failed call, possibly opening the circuit.
   */
  recordFailure() {
    const timestamp = now();
    this.failureTimestamps.push(timestamp);
    this._prune();
    this.probeInFlight = false;
    if (this.state === STATES.CLOSED && this.failureTimestamps.length >= 3) {
      this._open();
    } else if (this.state === STATES.HALF_OPEN) {
      this._open();
    }
  }

  /**
   * Open the circuit and schedule the next probe time with backoff.
   * @private
   */
  _open() {
    this.state = STATES.OPEN;
    this.nextAttemptAt = now() + this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
    this.logger?.warn?.(MESSAGES.OPENED_BACKOFF, {
      nextAttemptAt: this.nextAttemptAt,
      backoffMs: this.backoffMs,
    });
  }

  /**
   * Get the current circuit snapshot.
   * @returns {{state: string, failureCount: number, nextAttemptAt: number, backoffMs: number}}
   */
  status() {
    this._prune();
    return {
      state: this.state,
      failureCount: this.failureTimestamps.length,
      nextAttemptAt: this.nextAttemptAt,
      backoffMs: this.backoffMs,
    };
  }
}

module.exports = {
  STATES,
  CircuitBreaker,
};
