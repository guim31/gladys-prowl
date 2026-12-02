// -----------------------------------------------------------------------------
// Prowl API v2 client (https://api.prowl.app/2, JSON; the legacy XML API of
// api.prowlapp.com/publicapi is not used): the two endpoints the integration
// needs.
//
//   POST /verify  { apikey, providerkey? }       → 200 {"valid":true} | 401 Problem
//   POST /add     { apikeys[], application, event, description?, priority?,
//                   url?, providerkey? }          → 200 { notifications: [{ apikey,
//                   status: "sent"|"error", error? }] } (one per key, in order)
//                                                   | 400/401/429/500 Problem
//
// Every answer carries the quota of the caller's IP address (1,000 calls per
// rolling hour, a provider key raises it) in the IETF `RateLimit` header:
// `ratelimit: limit=1000, remaining=997, reset=3584` (reset in seconds). It is
// handed to `onRateLimit` after each call, errors included.
//
// Every failure becomes a ProwlError with a `kind` (ERROR_KINDS) the rest of
// the code translates for the user. The API keys only travel in the JSON body,
// never in a URL nor in a message: whoever has one can notify that iPhone.
// Real answers of the API are in test/fixtures/prowl/.
// -----------------------------------------------------------------------------

import { randomUUID } from 'node:crypto';
import { httpRequest } from './http.js';

export const API_BASE = 'https://api.prowl.app/2';

export const ERROR_KINDS = {
  NO_KEY: 'no_key',
  MALFORMED_KEY: 'malformed_key',
  INVALID_KEY: 'invalid_key',
  INVALID_PROVIDER_KEY: 'invalid_provider_key',
  THROTTLED: 'throttled',
  UNREACHABLE: 'unreachable',
  NOT_PROWL: 'not_prowl',
  REJECTED: 'rejected',
  SERVER_ERROR: 'server_error',
};

// The kinds that say "Prowl cannot be reached", as opposed to "it answered
// no": they drive the online / offline state.
export const UNREACHABLE_KINDS = new Set([ERROR_KINDS.UNREACHABLE, ERROR_KINDS.NOT_PROWL]);

// Prowl answered, but said nothing of the key: verify again later.
export const TRANSIENT_KINDS = new Set([ERROR_KINDS.THROTTLED, ERROR_KINDS.SERVER_ERROR]);

// Worth a second try with the same idempotency key: Prowl drops the duplicate.
export const RETRYABLE_KINDS = new Set([ERROR_KINDS.UNREACHABLE, ERROR_KINDS.SERVER_ERROR]);

export class ProwlError extends Error {
  /**
   * @param {string} kind one of ERROR_KINDS
   * @param {string} message English, for the logs (never a key)
   * @param {{ status?: number, cause?: unknown }} [details]
   */
  constructor(kind, message, { status, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ProwlError';
    this.kind = kind;
    this.status = status;
  }
}

/** Shortens an error text coming from the API before it reaches a log. */
const shorten = (text, max = 200) =>
  typeof text === 'string' && text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Removes any 40-character hex key the API may echo in its error. */
const scrub = (text) => (typeof text === 'string' ? text.replace(/[0-9a-f]{40}/gi, '[key]') : text);

function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * The quota of the `RateLimit` header (IETF draft, as Prowl sends it).
 * @param {Record<string, string|string[]>|undefined} headers
 * @returns {{ limit: number, remaining: number, resetSeconds: number }|null}
 */
export function parseRateLimit(headers) {
  const raw = headers?.ratelimit ?? headers?.RateLimit;
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (typeof text !== 'string') {
    return null;
  }
  const values = Object.fromEntries(
    text
      .split(/[,;]/)
      .map((part) => part.trim().split('='))
      .filter((pair) => pair.length === 2)
      .map(([name, value]) => [name.trim().toLowerCase(), Number(value.trim())]),
  );
  const { limit, remaining, reset } = values;
  if (![limit, remaining].every((value) => Number.isInteger(value) && value >= 0)) {
    return null;
  }
  return {
    limit,
    remaining,
    resetSeconds: Number.isFinite(reset) && reset >= 0 ? Math.round(reset) : null,
  };
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EPIPE',
  'EPROTO',
]);

/** The ProwlError of a Problem answer (RFC 7807, the `code` field). */
function problemError(status, problem) {
  const code = typeof problem?.code === 'string' ? problem.code : '';
  const detail = shorten(scrub(String(problem?.detail ?? problem?.title ?? `HTTP ${status}`)));
  if (code === 'invalid_provider_key') {
    return new ProwlError(ERROR_KINDS.INVALID_PROVIDER_KEY, `Provider key refused: ${detail}`, {
      status,
    });
  }
  if (code === 'invalid_api_key' || status === 401) {
    return new ProwlError(ERROR_KINDS.INVALID_KEY, `API key refused: ${detail}`, { status });
  }
  if (code === 'throttled' || status === 429) {
    return new ProwlError(ERROR_KINDS.THROTTLED, `Prowl quota exhausted: ${detail}`, { status });
  }
  if (status >= 500 || code === 'server_error') {
    return new ProwlError(ERROR_KINDS.SERVER_ERROR, `Prowl error: ${detail}`, { status });
  }
  const fields = Array.isArray(problem?.invalid_params)
    ? problem.invalid_params
        .map((param) => `${param?.name}: ${param?.reason}`)
        .slice(0, 3)
        .join('; ')
    : '';
  return new ProwlError(
    ERROR_KINDS.REJECTED,
    `Prowl refused the request: ${detail}${fields ? ` (${shorten(scrub(fields))})` : ''}`,
    { status },
  );
}

export class ProwlClient {
  /**
   * @param {object} [options]
   * @param {typeof httpRequest} [options.request] replaced by the tests
   * @param {string} [options.providerKey] optional provider key (raises the quota)
   * @param {(quota: { limit: number, remaining: number, resetSeconds: number|null }) => void} [options.onRateLimit]
   * @param {number} [options.timeoutMs]
   */
  constructor({
    request = httpRequest,
    providerKey = '',
    onRateLimit = () => {},
    timeoutMs = 10_000,
  } = {}) {
    this.request = request;
    this.providerKey = providerKey;
    this.onRateLimit = onRateLimit;
    this.timeoutMs = timeoutMs;
  }

  async call(path, json, { timeoutMs = this.timeoutMs, headers = {} } = {}) {
    let response;
    try {
      response = await this.request(`${API_BASE}${path}`, {
        method: 'POST',
        json: this.providerKey ? { ...json, providerkey: this.providerKey } : json,
        headers,
        timeoutMs,
      });
    } catch (err) {
      const code = err?.code;
      const reason = NETWORK_CODES.has(code) ? code : (code ?? err?.message ?? 'network error');
      throw new ProwlError(ERROR_KINDS.UNREACHABLE, `Prowl does not answer (${reason})`, {
        cause: err,
      });
    }
    const quota = parseRateLimit(response.headers);
    if (quota) {
      try {
        this.onRateLimit(quota);
      } catch {
        // A bookkeeping hook never fails a call.
      }
    }
    const { status } = response;
    const data = parseJson(response.body);
    if (status >= 200 && status < 300 && data !== null && typeof data === 'object') {
      return data;
    }
    const isProblem = data !== null && typeof data === 'object' && typeof data.code === 'string';
    if (isProblem || status === 401 || status === 429) {
      throw problemError(status, data);
    }
    throw new ProwlError(
      status >= 500 ? ERROR_KINDS.SERVER_ERROR : ERROR_KINDS.NOT_PROWL,
      `Not a Prowl answer (HTTP ${status})`,
      { status },
    );
  }

  /**
   * Is this API key valid? Costs one call of the quota.
   * @param {string} apiKey
   * @returns {Promise<true>} rejects with a ProwlError (INVALID_KEY when refused)
   */
  async verify(apiKey, { timeoutMs } = {}) {
    const data = await this.call('/verify', { apikey: apiKey }, { timeoutMs });
    if (data.valid !== true) {
      throw new ProwlError(ERROR_KINDS.INVALID_KEY, 'API key refused');
    }
    return true;
  }

  /**
   * Sends one notification to every key, in one call.
   * @param {string[]} apiKeys
   * @param {{ application: string, event: string, description?: string, priority?: string, url?: string }} notification
   * @param {{ timeoutMs?: number, idempotencyKey?: string }} [options]
   * @returns {Promise<Array<{ apiKey: string, sent: boolean, error: ProwlError|null }>>} one per key, in order
   */
  async add(apiKeys, notification, { timeoutMs, idempotencyKey = randomUUID() } = {}) {
    if (!Array.isArray(apiKeys) || apiKeys.length === 0) {
      throw new ProwlError(ERROR_KINDS.NO_KEY, 'No Prowl API key');
    }
    const body = Object.fromEntries(
      Object.entries({ apikeys: apiKeys, ...notification }).filter(
        ([, value]) => value !== undefined && value !== '',
      ),
    );
    const data = await this.call('/add', body, {
      timeoutMs,
      headers: { 'idempotency-key': idempotencyKey },
    });
    const results = Array.isArray(data.notifications) ? data.notifications : null;
    if (!results) {
      throw new ProwlError(ERROR_KINDS.NOT_PROWL, 'Not a Prowl answer (no notifications)');
    }
    return apiKeys.map((apiKey, index) => {
      const result = results.find((entry) => entry?.apikey === apiKey) ?? results[index];
      if (result?.status === 'sent') {
        return { apiKey, sent: true, error: null };
      }
      const error =
        result?.error === 'invalid_api_key'
          ? new ProwlError(ERROR_KINDS.INVALID_KEY, 'API key refused', { status: 200 })
          : new ProwlError(
              ERROR_KINDS.SERVER_ERROR,
              `Prowl could not deliver (${shorten(String(result?.error ?? 'no result'), 60)})`,
              // The answer itself came: Prowl is up, only this key failed.
              { status: 200 },
            );
      return { apiKey, sent: false, error };
    });
  }
}

// The reasons a delivery fails, as the "Notification not sent" trigger and the
// widget name them: the stable values of the trigger filter.
export const FAILURE_REASONS = ['unreachable', 'key', 'quota', 'configuration', 'rejected'];

/**
 * The failure reason of an error kind (anything unknown is "rejected").
 * @param {string|undefined} kind
 * @returns {string} one of FAILURE_REASONS
 */
export function failureReason(kind) {
  if (UNREACHABLE_KINDS.has(kind)) {
    return 'unreachable';
  }
  if ([ERROR_KINDS.NO_KEY, ERROR_KINDS.MALFORMED_KEY, ERROR_KINDS.INVALID_KEY].includes(kind)) {
    return 'key';
  }
  if (kind === ERROR_KINDS.THROTTLED) {
    return 'quota';
  }
  if (kind === ERROR_KINDS.INVALID_PROVIDER_KEY) {
    return 'configuration';
  }
  return 'rejected';
}
