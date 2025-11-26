## Event Management Service

Fastify-based demo API that proxies an external event service (mocked locally via MSW). Exposes users/events endpoints and a resilient `addEvent` flow with circuit-breaker/backoff logic.

### Getting started
- Requirements: Node.js 18+ (for native `fetch`), npm.
- Install: `npm install`
- Run (API + mock): `npm start`
- Health check: `GET http://localhost:3000/health` (reports circuit state)

### Endpoints
- `GET /getUsers` – list users
- `GET /getEvents` – list events
- `GET /getEventsByUserId/:id` – user’s events (parallel fetching for speed)
- `POST /addEvent` – add event, resilient to external failures

### Configuration
- `EVENT_BASE_URL` (default `http://event.com`) – base URL for external service.
- `PORT` (default `3000`) – Fastify listen port.
- See `.env.example` for a starter file.

### Performance improvements (Task 2)
- `getEventsByUserId` now fetches events in parallel (instead of sequential `await`), deduplicates IDs, and tolerates individual fetch failures. This cuts latency roughly to the slowest single upstream call (~500ms from the intentional mock delay) instead of N×500ms.

### Resilience improvements (Task 3)
- Added lightweight circuit breaker with rolling 30s window:
  - Opens after ≥3 failures; exponential backoff (5s → 10s → 20s → … capped at 60s).
  - Half-open probes to test recovery; closes on success, reopens on failure.
  - Fast-fail with 503 when open; includes circuit status in responses.
- Upstream call retries: up to 3 attempts with jittered backoff (200ms doubling).
- Timeouts on external requests (4s default) and structured error responses.

### Logging/observability
- Central logger utility used across endpoints.
- `/health` returns service status plus circuit snapshot for quick checks.

### Project hygiene (Task 1)
- Added docs for setup, config, and operational behavior.
- Added a basic unit test for the circuit breaker (`npm test`). Recommend adding lint/format/CI and broader tests if more time is available (ESLint/Prettier, handler tests).

### Testing
- `npm test` runs a lightweight unit test for the circuit breaker: opens after 3 failures, transitions to half-open for a probe, reopens on probe failure, and closes/resets backoff on success.

### How to validate locally
1) Performance: Add multiple events via `POST /addEvent` (first 5 succeed) then call `GET /getEventsByUserId/:id` and observe the latency stays near a single upstream call due to parallel fetches.
2) Resilience: Repeatedly call `POST /addEvent` to trigger the mock failures (after 5 requests it returns 503). Observe circuit opening (503 fast-fail), then recovering after backoff when the mock resets; circuit status visible in responses and `/health`.
