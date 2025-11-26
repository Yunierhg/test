const server = require('fastify')({ logger: true });
const listenMock = require('../mock-server');
const { logger } = require('../utils/logger');
const { CircuitBreaker, STATES } = require('../utils/circuitBreaker');

const BASE_URL = process.env.EVENT_BASE_URL || 'http://event.com';
const REQUEST_TIMEOUT_MS = 4_000;
const PORT = Number(process.env.PORT) || 3000;

const breaker = new CircuitBreaker({ logger });

/**
 * Sleep helper.
 * @param {number} ms milliseconds
 * @returns {Promise<void>}
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch JSON with timeout and basic error handling.
 * @param {string} url
 * @param {RequestInit & {timeout?: number}} [options]
 * @returns {Promise<any>}
 */
const fetchJson = async (url, options = {}) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeout || REQUEST_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
      signal: controller.signal,
    });

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`HTTP ${resp.status}: ${text || 'request failed'}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timeoutId);
  }
};

/**
 * Call upstream to add an event with limited retries and jittered backoff.
 * @param {Record<string, any>} payload
 * @returns {Promise<any>}
 */
const addEventExternal = async (payload) => {
  let attempt = 0;
  let lastError;
  let backoff = 200;

  while (attempt < 3) {
    try {
      const data = await fetchJson(`${BASE_URL}/addEvent`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (!data?.success) {
        throw new Error(data?.message || 'External service returned failure');
      }
      return data;
    } catch (err) {
      lastError = err;
      attempt += 1;
      if (attempt >= 3) break;
      const jitter = Math.floor(Math.random() * 100);
      await sleep(backoff + jitter);
      backoff = Math.min(backoff * 2, 2_000);
    }
  }
  throw lastError;
};

/**
 * GET /health
 * @param {import('fastify').FastifyRequest} _request
 * @param {import('fastify').FastifyReply} reply
 */
const handleHealth = async (_request, reply) => {
  reply.send({ status: 'ok', circuit: breaker.status() });
};

/**
 * GET /getUsers
 */
const handleGetUsers = async (_request, reply) => {
  try {
    const data = await fetchJson(`${BASE_URL}/getUsers`);
    reply.send(data);
  } catch (err) {
    logger.error('Failed to fetch users', err);
    reply.code(502).send({ error: 'upstream_failure', message: 'Unable to fetch users' });
  }
};

/**
 * POST /addEvent
 */
const handleAddEvent = async (request, reply) => {
  if (!breaker.canAttempt()) {
    return reply.code(503).send({
      success: false,
      error: 'external_unavailable',
      message: 'External event service temporarily unavailable; please retry shortly.',
      circuit: breaker.status(),
    });
  }

  try {
    const payload = {
      id: Date.now(),
      ...request.body,
    };
    const data = await addEventExternal(payload);
    breaker.recordSuccess();
    reply.send(data);
  } catch (err) {
    breaker.recordFailure();
    logger.error('Failed to add event', err);
    const statusCode = breaker.state === STATES.OPEN ? 503 : 502;
    reply.code(statusCode).send({
      success: false,
      error: 'external_unavailable',
      message: 'Unable to add event right now; please try again later.',
      details: err?.message,
      circuit: breaker.status(),
    });
  }
};

/**
 * GET /getEvents
 */
const handleGetEvents = async (_request, reply) => {
  try {
    const data = await fetchJson(`${BASE_URL}/getEvents`);
    reply.send(data);
  } catch (err) {
    logger.error('Failed to fetch events', err);
    reply.code(502).send({ error: 'upstream_failure', message: 'Unable to fetch events' });
  }
};

/**
 * GET /getEventsByUserId/:id
 */
const handleGetEventsByUser = async (request, reply) => {
  const { id } = request.params;
  try {
    const userData = await fetchJson(`${BASE_URL}/getUserById/${id}`);
    if (!userData) {
      return reply.code(404).send({ error: 'not_found', message: 'User not found' });
    }
    const userEvents = Array.isArray(userData.events) ? [...new Set(userData.events)] : [];
    if (userEvents.length === 0) {
      return reply.send([]);
    }

    const eventPromises = userEvents.map((eventId) =>
      fetchJson(`${BASE_URL}/getEventById/${eventId}`).catch((err) => {
        logger.warn('Failed to fetch event', { eventId, error: err?.message });
        return null;
      })
    );
    const eventArray = (await Promise.all(eventPromises)).filter(Boolean);
    reply.send(eventArray);
  } catch (err) {
    logger.error('Failed to fetch events by user', err);
    reply.code(502).send({ error: 'upstream_failure', message: 'Unable to fetch user events' });
  }
};

// Route wiring
server.get('/health', handleHealth);
server.get('/getUsers', handleGetUsers);
server.post('/addEvent', handleAddEvent);
server.get('/getEvents', handleGetEvents);
server.get('/getEventsByUserId/:id', handleGetEventsByUser);

// Startup
server.listen({ port: PORT }, (err) => {
  listenMock();
  if (err) {
    server.log.error(err);
    process.exit();
  }
});
