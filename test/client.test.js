// -----------------------------------------------------------------------------
// The Prowl client against the real answers of the API (test/fixtures/prowl).
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  API_BASE,
  ERROR_KINDS,
  FAILURE_REASONS,
  ProwlClient,
  failureReason,
  parseRateLimit,
} from '../src/prowl/client.js';
import { KEY_A, KEY_B, WRONG_KEY, createFakeProwl, fixture } from './helpers/fakeProwl.js';

const answering = (name, extra = {}) => {
  const { status, headers, body } = fixture(name);
  return async () => ({ status, headers: { ...headers, ...extra }, body: JSON.stringify(body) });
};

test('the RateLimit header of Prowl gives the quota', () => {
  assert.deepEqual(parseRateLimit({ ratelimit: 'limit=1000, remaining=997, reset=3584' }), {
    limit: 1000,
    remaining: 997,
    resetSeconds: 3584,
  });
  assert.deepEqual(parseRateLimit({ ratelimit: ['limit=10;remaining=0'] }), {
    limit: 10,
    remaining: 0,
    resetSeconds: null,
  });
  assert.equal(parseRateLimit({}), null);
  assert.equal(parseRateLimit({ ratelimit: 'garbage' }), null);
});

test('verify: the key in the JSON body, the quota handed over', async () => {
  const prowl = createFakeProwl();
  const quotas = [];
  const client = new ProwlClient({ request: prowl.request, onRateLimit: (q) => quotas.push(q) });
  assert.equal(await client.verify(KEY_A), true);
  assert.equal(prowl.calls[0].url, `${API_BASE}/verify`);
  assert.equal(prowl.calls[0].method, 'POST');
  assert.deepEqual(prowl.calls[0].json, { apikey: KEY_A });
  assert.deepEqual(quotas, [{ limit: 1000, remaining: 999, resetSeconds: 1800 }]);
});

test('the real refusals of Prowl become error kinds, never echoing a key', async () => {
  const cases = [
    ['verify-invalid-key', ERROR_KINDS.INVALID_KEY],
    ['verify-invalid-provider-key', ERROR_KINDS.INVALID_PROVIDER_KEY],
    ['add-invalid-priority', ERROR_KINDS.REJECTED],
    ['add-missing-event', ERROR_KINDS.REJECTED],
  ];
  for (const [name, kind] of cases) {
    const quotas = [];
    const client = new ProwlClient({
      request: answering(name),
      onRateLimit: (quota) => quotas.push(quota),
    });
    await assert.rejects(client.verify(WRONG_KEY), (err) => {
      assert.equal(err.kind, kind, name);
      assert.ok(!err.message.includes(WRONG_KEY));
      return true;
    });
    // The provider-key refusal is the one real answer without the header.
    assert.equal(quotas.length, name === 'verify-invalid-provider-key' ? 0 : 1, name);
  }
  const rejected = new ProwlClient({ request: answering('add-invalid-priority') });
  await assert.rejects(rejected.add([KEY_A], { application: 'G', event: 'e' }), {
    message: /priority: Invalid value for enum/,
  });
});

test('add: one call for every key, one result per key', async () => {
  const prowl = createFakeProwl();
  const client = new ProwlClient({ request: prowl.request, providerKey: 'f'.repeat(40) });
  const keysOk = createFakeProwl({ providerKeys: ['f'.repeat(40)] });
  const ok = new ProwlClient({ request: keysOk.request, providerKey: 'f'.repeat(40) });
  const results = await ok.add([KEY_A, WRONG_KEY, KEY_B], {
    application: 'Gladys',
    event: 'Hi',
    description: '',
  });
  assert.deepEqual(
    results.map((result) => [result.sent, result.error?.kind ?? null]),
    [
      [true, null],
      [false, ERROR_KINDS.INVALID_KEY],
      [true, null],
    ],
  );
  assert.deepEqual(keysOk.calls[0].json, {
    apikeys: [KEY_A, WRONG_KEY, KEY_B],
    application: 'Gladys',
    event: 'Hi',
    providerkey: 'f'.repeat(40),
  });
  assert.ok(keysOk.calls[0].headers['idempotency-key']);
  // A provider key Prowl does not know refuses the whole call.
  await assert.rejects(client.add([KEY_A], { application: 'G', event: 'e' }), {
    kind: ERROR_KINDS.INVALID_PROVIDER_KEY,
  });
  await assert.rejects(client.add([], { application: 'G', event: 'e' }), {
    kind: ERROR_KINDS.NO_KEY,
  });
});

test('every key refused, throttled, down, not Prowl', async () => {
  const client = (request) => new ProwlClient({ request });
  await assert.rejects(client(answering('add-invalid-key')).add([WRONG_KEY], { event: 'e' }), {
    kind: ERROR_KINDS.INVALID_KEY,
  });
  const throttled = async () => ({
    status: 429,
    headers: {},
    body: JSON.stringify({ code: 'throttled', status: 429, detail: 'Slow down.' }),
  });
  await assert.rejects(client(throttled).verify(KEY_A), { kind: ERROR_KINDS.THROTTLED });
  const down = async () => {
    const error = new Error('connect ETIMEDOUT');
    error.code = 'ETIMEDOUT';
    throw error;
  };
  await assert.rejects(client(down).verify(KEY_A), {
    kind: ERROR_KINDS.UNREACHABLE,
    message: 'Prowl does not answer (ETIMEDOUT)',
  });
  const portal = async () => ({ status: 200, headers: {}, body: '<html>Wi-Fi login</html>' });
  await assert.rejects(client(portal).verify(KEY_A), { kind: ERROR_KINDS.NOT_PROWL });
  const broken = async () => ({ status: 502, headers: {}, body: 'Bad gateway' });
  await assert.rejects(client(broken).verify(KEY_A), { kind: ERROR_KINDS.SERVER_ERROR });
});

test('every error kind has a failure reason of the trigger', () => {
  for (const kind of Object.values(ERROR_KINDS)) {
    assert.ok(FAILURE_REASONS.includes(failureReason(kind)), kind);
  }
  assert.equal(failureReason(ERROR_KINDS.THROTTLED), 'quota');
  assert.equal(failureReason(undefined), 'rejected');
});
