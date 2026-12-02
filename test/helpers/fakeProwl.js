// -----------------------------------------------------------------------------
// An in-memory Prowl API v2 answering with the real answers captured in
// test/fixtures/prowl/: a drop-in replacement of src/prowl/http.js.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

// Invented keys, shaped like Prowl's 40 hexadecimal characters.
export const KEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1';
export const KEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2';
export const USER_KEY = 'cccccccccccccccccccccccccccccccccccccc03';
export const WRONG_KEY = 'dddddddddddddddddddddddddddddddddddddd04';
export const PROVIDER_KEY = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee05';

export const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/prowl/${name}.json`, import.meta.url), 'utf8'));

const answer = ({ status, headers, body }, rateLimit) => ({
  status,
  headers: {
    ...headers,
    ...(rateLimit && headers.ratelimit ? { ratelimit: rateLimit } : {}),
  },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

export function createFakeProwl({
  keys = [KEY_A, KEY_B, USER_KEY],
  providerKeys = [PROVIDER_KEY],
} = {}) {
  const fake = {
    /** Every request received: { method, url, path, json, headers, timeoutMs }. */
    calls: [],
    /** The notifications accepted: the JSON bodies. */
    notifications: [],
    /** A network error code (ECONNREFUSED…) to throw, or null. */
    down: null,
    /** Calls left announced in the RateLimit header (decremented at each call). */
    remaining: 1000,
    limit: 1000,
    /** Idempotency keys already seen: a repeated one is not delivered twice. */
    seen: new Set(),
    /** Replaces the answer of one path: a function of the call, or a fixed answer. */
    overrides: new Map(),

    async request(url, { method = 'GET', json, headers = {}, timeoutMs } = {}) {
      const target = new URL(url);
      const call = { method, url, path: target.pathname, json, headers, timeoutMs };
      fake.calls.push(call);
      if (fake.down) {
        const error = new Error(`connect ${fake.down}`);
        error.code = fake.down;
        throw error;
      }
      fake.remaining = Math.max(0, fake.remaining - 1);
      const rateLimit = `limit=${fake.limit}, remaining=${fake.remaining}, reset=1800`;
      const override = fake.overrides.get(target.pathname);
      if (override) {
        return answer(typeof override === 'function' ? override(call) : override, rateLimit);
      }
      if (json?.providerkey !== undefined && !providerKeys.includes(json.providerkey)) {
        return answer(fixture('verify-invalid-provider-key'));
      }
      if (method === 'POST' && target.pathname === '/2/verify') {
        return answer(
          fixture(keys.includes(json?.apikey) ? 'verify-success' : 'verify-invalid-key'),
          rateLimit,
        );
      }
      if (method === 'POST' && target.pathname === '/2/add') {
        if (!json?.event) {
          return answer(fixture('add-missing-event'), rateLimit);
        }
        if (
          json.priority !== undefined &&
          !['very_low', 'moderate', 'normal', 'high', 'emergency'].includes(json.priority)
        ) {
          return answer(fixture('add-invalid-priority'), rateLimit);
        }
        const apikeys = json.apikeys ?? [];
        if (!apikeys.some((key) => keys.includes(key))) {
          return answer(fixture('add-invalid-key'), rateLimit);
        }
        const idempotency = headers['idempotency-key'];
        if (!fake.seen.has(idempotency)) {
          fake.seen.add(idempotency);
          fake.notifications.push(json);
        }
        const success = fixture('add-success');
        return answer(
          {
            ...success,
            body: {
              notifications: apikeys.map((apikey) =>
                keys.includes(apikey)
                  ? { apikey, status: 'sent' }
                  : { apikey, error: 'invalid_api_key', status: 'error' },
              ),
            },
          },
          rateLimit,
        );
      }
      return { status: 404, headers: {}, body: 'Not Found' };
    },
  };
  fake.request = fake.request.bind(fake);
  return fake;
}

/** A store kept in memory (same interface as src/store.js). */
export function createMemoryStore(initial = {}) {
  return {
    data: structuredClone(initial),
    saves: 0,
    async load() {
      return structuredClone(this.data);
    },
    save(data) {
      this.data = structuredClone(data);
      this.saves += 1;
      return Promise.resolve();
    },
    flush() {
      return Promise.resolve();
    },
  };
}

/** Timers run by hand: `timers.pending` lists them, `timers.runAll()` fires them. */
export function createManualTimers() {
  const timers = {
    pending: [],
    set(callback, delay) {
      const timer = { callback, delay };
      timers.pending.push(timer);
      return timer;
    },
    clear(timer) {
      timers.pending = timers.pending.filter((entry) => entry !== timer);
    },
    /** Fires every pending timer once; resolves once the callbacks settled. */
    async runAll() {
      const due = timers.pending;
      timers.pending = [];
      due.forEach((timer) => timer.callback());
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
  return timers;
}
