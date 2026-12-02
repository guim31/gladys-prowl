// -----------------------------------------------------------------------------
// The whole integration against the fake Gladys of the SDK and an in-memory
// Prowl API answering like the real one.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import {
  ACTION_KEY,
  ActionFailure,
  ACTION_TIMEOUT_MS,
  FAILURE_EVENT_INTERVAL_MS,
  MESSAGE_TIMEOUT_MS,
  RECHECK_DELAY_MS,
  RETRY_INTERVAL_MS,
  SCENE_ACTION_KEY,
  TRIGGERS,
} from '../src/app.js';
import { SERVER_STATES } from '../src/history.js';
import { ERROR_TEXT } from '../src/texts.js';
import { TEST_ACTION, WIDGET_KEY } from '../src/widgets.js';
import {
  KEY_A,
  KEY_B,
  PROVIDER_KEY,
  USER_KEY,
  WRONG_KEY,
  createFakeProwl,
} from './helpers/fakeProwl.js';
import { BASE_CONFIG, createWorld } from './helpers/world.js';

const events = (fake, key) => fake.sceneEvents.filter((event) => event.key === key);
const paths = (prowl) => prowl.calls.map((call) => call.path);
const contentOf = (ack) => ack.data.content ?? ack.data;

test('connecting verifies the keys once and reports connected, no timer left', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, api_keys: `${KEY_A}, ${KEY_B}` } });
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.deepEqual(paths(world.prowl), ['/2/verify', '/2/verify']);
  assert.deepEqual(
    world.prowl.calls.map((call) => call.json.apikey),
    [KEY_A, KEY_B],
  );
  assert.equal(world.prowl.calls[0].url, 'https://api.prowl.app/2/verify');
  assert.equal(world.app.history.server.state, SERVER_STATES.ONLINE);
  assert.deepEqual(world.timers.pending, [], 'no periodic call: each one counts in the quota');
  assert.deepEqual(world.app.history.currentQuota(), {
    limit: 1000,
    remaining: 998,
    resetAt: '2026-12-02T10:30:00.000Z',
  });
  assert.deepEqual(world.fake.discoveredDevices, [], 'a communication integration has no device');
});

test('a reconnection with the same keys spends no call', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const calls = world.prowl.calls.length;
  await world.gladys.disconnect?.();
  world.gladys.emit('connected');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(world.prowl.calls.length, calls);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('a malformed key, a refused key, a refused provider key: said on the status', async (t) => {
  // No shared key is not an error: each user may have their own in "My account".
  const world = await createWorld({ config: { ...BASE_CONFIG, api_keys: '' } });
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.equal(world.prowl.calls.length, 0);
  assert.equal((await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'x' })).success, true);
  const widget = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'en' });
  assert.equal(contentOf(widget).components[0].items[0].value, 'Not configured');

  await world.fake.configUpdated({ ...BASE_CONFIG, api_keys: `${KEY_A}, 1234` });
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.malformed_key,
  });
  assert.equal(world.prowl.calls.length, 1, 'only the personal message');

  await world.fake.configUpdated({ ...BASE_CONFIG, api_keys: `${KEY_A} ${WRONG_KEY}` });
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.invalid_key,
  });

  await world.fake.configUpdated({ ...BASE_CONFIG, provider_key: WRONG_KEY });
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.invalid_provider_key,
  });

  const calls = world.prowl.calls.length;
  await world.fake.configUpdated({ ...BASE_CONFIG, provider_key: 'not-hex' });
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.invalid_provider_key,
  });
  assert.equal(world.prowl.calls.length, calls, 'refused without spending a call');

  await world.fake.configUpdated({ ...BASE_CONFIG, provider_key: PROVIDER_KEY.toUpperCase() });
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.equal(world.prowl.calls.at(-1).json.providerkey, PROVIDER_KEY);
});

test('a Gladys message goes to the key and priority of the user, headline first', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, default_priority: 'moderate' } });
  t.after(() => world.app.stop());
  const ack = await world.fake.sendMessage(
    { api_key: USER_KEY.toUpperCase(), priority: 'high' },
    { text: 'Washing machine done\nIt took 2 hours.', file: null },
  );
  assert.deepEqual(ack, { success: true });
  assert.deepEqual(world.prowl.notifications, [
    {
      apikeys: [USER_KEY],
      application: 'Gladys',
      event: 'Washing machine done',
      description: 'It took 2 hours.',
      priority: 'high',
    },
  ]);
  const post = world.prowl.calls.at(-1);
  assert.equal(post.timeoutMs, MESSAGE_TIMEOUT_MS);
  assert.equal(post.path, '/2/add', 'the key never travels in the URL');
  assert.match(post.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
  assert.equal(world.app.history.data.lastSent, '2026-12-02T10:00:00.000Z');
  assert.deepEqual(world.app.history.data.recent, [], 'a personal message is never listed');
});

test('a user priority left to default takes the configured one; no key, nothing sent', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, default_priority: 'very_low' } });
  t.after(() => world.app.stop());
  await world.fake.sendMessage({ api_key: USER_KEY, priority: 'default' }, { text: 'Hi' });
  assert.equal(world.prowl.notifications[0].priority, 'very_low');
  assert.equal(world.prowl.notifications[0].event, 'Hi');
  assert.equal(world.prowl.notifications[0].description, undefined);

  const calls = world.prowl.calls.length;
  const ack = await world.fake.sendMessage({ api_key: '' }, { text: 'Hi' });
  assert.deepEqual(ack, { success: true });
  assert.equal(world.prowl.calls.length, calls);
});

test('a camera image is replaced by a line, in the configured language', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, language: 'fr' } });
  t.after(() => world.app.stop());
  await world.fake.sendMessage(
    { api_key: USER_KEY },
    { text: 'Mouvement', file: 'image/png;base64,AAAA' },
  );
  assert.equal(world.prowl.notifications[0].event, 'Mouvement');
  assert.match(world.prowl.notifications[0].description, /^Image non transmise/);
});

test('a refused personal key fails the message, fires the trigger once per 15 minutes', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const first = await world.fake.sendMessage({ api_key: WRONG_KEY }, { text: 'a' });
  assert.equal(first.success, false);
  assert.match(first.error, /API key refused/);
  assert.ok(!first.error.includes(WRONG_KEY), 'the key is not in the error');
  assert.deepEqual(events(world.fake, TRIGGERS.FAILED), [
    {
      key: TRIGGERS.FAILED,
      data: { reason: 'key', origin: 'gladys_message', error: ERROR_TEXT.invalid_key.en },
    },
  ]);

  const malformed = await world.fake.sendMessage({ api_key: 'not-a-key' }, { text: 'b' });
  assert.equal(malformed.success, false);
  assert.match(malformed.error, /40 hexadecimal/);
  assert.equal(events(world.fake, TRIGGERS.FAILED).length, 1, 'same reason within 15 minutes');

  world.clock.time = new Date(world.clock.time.getTime() + FAILURE_EVENT_INTERVAL_MS);
  await world.fake.sendMessage({ api_key: WRONG_KEY }, { text: 'c' });
  assert.equal(events(world.fake, TRIGGERS.FAILED).length, 2);
  assert.equal(world.app.history.today().failed, 3);
  assert.deepEqual(world.fake.connectionStatus, { connected: true }, 'a personal key only');
});

test('the scene action sends one call to every key and returns its outputs', async (t) => {
  const world = await createWorld({
    config: { ...BASE_CONFIG, api_keys: `${KEY_A}, ${KEY_B}`, application: 'Maison' },
  });
  t.after(() => world.app.stop());
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, {
    title: 'Front door',
    message: 'Opened while away',
    priority: 'emergency',
    url: 'https://example.com/camera',
  });
  assert.deepEqual(ack, {
    success: true,
    data: { outputs: { delivered: true, sent_count: 2, error: '' } },
  });
  assert.deepEqual(world.prowl.notifications, [
    {
      apikeys: [KEY_A, KEY_B],
      application: 'Maison',
      event: 'Front door',
      description: 'Opened while away',
      priority: 'emergency',
      url: 'https://example.com/camera',
    },
  ]);
  assert.equal(world.prowl.calls.at(-1).timeoutMs, ACTION_TIMEOUT_MS);
  assert.equal(world.app.history.data.recent[0].title, 'Front door');
  assert.equal(world.app.history.data.recent[0].priority, 'emergency');
  assert.ok(world.fake.widgetRefreshes.includes(WIDGET_KEY));
});

test('a scene notification that fails is an output, a wrong field fails the action', async (t) => {
  const prowl = createFakeProwl();
  const world = await createWorld({
    prowl,
    config: { ...BASE_CONFIG, api_keys: `${KEY_A},${WRONG_KEY}` },
  });
  t.after(() => world.app.stop());
  let ack = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'x', priority: '2' });
  assert.deepEqual(ack.data.outputs, {
    delivered: false,
    sent_count: 1,
    error: ERROR_TEXT.invalid_key.en,
  });
  assert.equal(prowl.notifications[0].priority, 'emergency', 'the legacy number is understood');

  prowl.down = 'ECONNREFUSED';
  ack = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'y' });
  assert.deepEqual(ack.data.outputs, {
    delivered: false,
    sent_count: 0,
    error: ERROR_TEXT.unreachable.en,
  });
  assert.equal(world.app.history.data.recent[0].delivered, false);
  assert.deepEqual(
    events(world.fake, TRIGGERS.FAILED).map((event) => event.data.reason),
    ['key', 'unreachable'],
  );

  const invalid = await world.fake.sceneAction(SCENE_ACTION_KEY, {
    message: 'x',
    url: 'javascript:alert(1)',
  });
  assert.equal(invalid.success, false);
  assert.match(invalid.error, /not allowed/);
  const priority = await world.fake.sceneAction(SCENE_ACTION_KEY, {
    message: 'x',
    priority: 'urgent',
  });
  assert.equal(priority.success, false);
  assert.match(priority.error, /not a Prowl priority/);
});

test('a scene notification Prowl did not take is tried again once, never delivered twice', async (t) => {
  const prowl = createFakeProwl();
  let attempts = 0;
  const flaky = async (url, options) => {
    if (!url.endsWith('/add')) {
      return prowl.request(url, options);
    }
    attempts += 1;
    const answer = await prowl.request(url, options); // Prowl took it…
    if (attempts === 1) {
      const error = new Error('socket hang up'); // …but the answer was lost
      error.code = 'ECONNRESET';
      throw error;
    }
    return answer;
  };
  const world = await createWorld({ prowl: { ...prowl, request: flaky } });
  t.after(() => world.app.stop());
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'once' });
  assert.equal(ack.data.outputs.delivered, true);
  assert.equal(attempts, 2);
  const adds = prowl.calls.filter((call) => call.path === '/2/add');
  assert.equal(adds[0].headers['idempotency-key'], adds[1].headers['idempotency-key']);
  assert.equal(prowl.notifications.length, 1);
});

test('the scene action without any key: an output, not a crash', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, api_keys: '' } });
  t.after(() => world.app.stop());
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'x' });
  assert.deepEqual(ack.data.outputs, {
    delivered: false,
    sent_count: 0,
    error: ERROR_TEXT.no_key.en,
  });
  assert.equal(events(world.fake, TRIGGERS.FAILED)[0].data.reason, 'key');
});

test('the test action succeeds in green, in the four languages', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, true);
  assert.deepEqual(Object.keys(ack.data.message), ['en', 'fr', 'de', 'es']);
  assert.equal(
    ack.data.message.en,
    'Test notification sent to 1 key(s). Calls left this hour: 998.',
  );
  assert.equal(world.prowl.notifications[0].event, 'Gladys test');
  assert.deepEqual(world.fake.sceneEvents, []);
});

test('the test action fails in red: no key, a refused key, Prowl down', async (t) => {
  const prowl = createFakeProwl();
  const world = await createWorld({ config: { ...BASE_CONFIG, api_keys: '' }, prowl });
  t.after(() => world.app.stop());
  let ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /aucune clé API/);
  assert.equal(prowl.notifications.length, 0);

  await world.fake.configUpdated({ ...BASE_CONFIG, api_keys: `${KEY_A} ${WRONG_KEY}` });
  ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /sent to 1 of 2 keys/);
  assert.equal(world.fake.connectionStatus.connected, false);

  prowl.down = 'ECONNREFUSED';
  ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /^Test notification not sent: Prowl does not answer/);
  assert.match(ack.error.fr, /^Notification de test non envoyée : Prowl ne répond pas/);
  assert.ok(new ActionFailure({ en: 'x' }) instanceof Error);
});

test('a test that succeeds clears a refused key from the status', async (t) => {
  const keys = [KEY_B];
  const world = await createWorld({ prowl: createFakeProwl({ keys }) });
  t.after(() => world.app.stop());
  assert.equal(world.fake.connectionStatus.connected, false);
  keys.push(KEY_A); // the account was fixed on prowlapp.com
  const ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, true);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('offline after two unanswered checks, then every 15 minutes, back on a delivery', async (t) => {
  const prowl = createFakeProwl();
  prowl.down = 'ETIMEDOUT';
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  // Nothing known yet: the first failure says it at once.
  assert.equal(world.app.history.server.state, SERVER_STATES.OFFLINE);
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.unreachable,
  });
  assert.deepEqual(
    world.timers.pending.map((timer) => timer.delay),
    [RECHECK_DELAY_MS],
  );
  await world.timers.runAll();
  assert.deepEqual(
    world.timers.pending.map((timer) => timer.delay),
    [RETRY_INTERVAL_MS],
  );

  prowl.down = null;
  const ack = await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'back' });
  assert.deepEqual(ack, { success: true });
  assert.equal(world.app.history.server.state, SERVER_STATES.ONLINE);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.deepEqual(world.timers.pending, [], 'no more retries');
});

test('one unanswered check while online is a blip', async (t) => {
  const prowl = createFakeProwl();
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  prowl.down = 'ECONNRESET';
  await world.app.check();
  assert.equal(world.app.history.server.state, SERVER_STATES.ONLINE);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  prowl.down = null;
  await world.timers.runAll();
  assert.equal(world.app.history.server.state, SERVER_STATES.ONLINE);
  assert.deepEqual(world.timers.pending, []);
});

test('quota_low fires once when the calls left drop to the threshold', async (t) => {
  const prowl = createFakeProwl();
  prowl.remaining = 53;
  const world = await createWorld({ prowl, config: { ...BASE_CONFIG, quota_alert: 50 } });
  t.after(() => world.app.stop());
  assert.deepEqual(events(world.fake, TRIGGERS.QUOTA_LOW), []); // 52 left
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: '1' }); // 51
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: '2' }); // 50
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: '3' }); // 49
  assert.deepEqual(events(world.fake, TRIGGERS.QUOTA_LOW), [
    { key: TRIGGERS.QUOTA_LOW, data: { remaining: 50, limit: 1000, reset_minutes: 30 } },
  ]);
  prowl.remaining = 1000; // the window rolled over: re-armed
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: '4' });
  prowl.remaining = 10;
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: '5' });
  assert.equal(events(world.fake, TRIGGERS.QUOTA_LOW).length, 2);
});

test('quota_alert at 0 turns the trigger off; a throttled call is the quota reason', async (t) => {
  const prowl = createFakeProwl();
  const world = await createWorld({ prowl, config: { ...BASE_CONFIG, quota_alert: 0 } });
  t.after(() => world.app.stop());
  prowl.overrides.set('/2/add', {
    status: 429,
    headers: { 'content-type': 'application/json', ratelimit: 'x' },
    body: { code: 'throttled', status: 429, title: 'Throttled.', detail: 'Slow down.' },
  });
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'x' });
  assert.deepEqual(ack.data.outputs, {
    delivered: false,
    sent_count: 0,
    error: ERROR_TEXT.throttled.en,
  });
  assert.equal(events(world.fake, TRIGGERS.FAILED)[0].data.reason, 'quota');
  assert.deepEqual(events(world.fake, TRIGGERS.QUOTA_LOW), []);
});

test('the widget: status, quota, last sent, scene notifications, within the budget', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, quota_alert: 999 } });
  t.after(() => world.app.stop());
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'Private' });
  await world.fake.sceneAction(SCENE_ACTION_KEY, {
    title: 'Garage',
    message: 'Left open',
    priority: 'high',
  });
  for (const language of ['en', 'fr', 'de', 'es']) {
    const ack = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language, units: 'metric' });
    assert.deepEqual(validateWidgetContent(contentOf(ack)), [], language);
  }
  const ack = await world.fake.widgetGet(WIDGET_KEY, {
    settings: {},
    language: 'en',
    units: 'metric',
  });
  const [status, list, button] = contentOf(ack).components;
  const rows = Object.fromEntries(status.items.map((item) => [item.label, item]));
  assert.equal(rows['Prowl API'].value, 'Online');
  assert.equal(rows['Calls left this hour'].value, '997 / 1000');
  assert.equal(rows['Calls left this hour'].color, 'warning');
  assert.equal(
    rows['Last sent'].value,
    new Date('2026-12-02T10:00:00Z').toLocaleTimeString('en', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
  assert.equal(rows['Sent today'].value, 2);
  assert.deepEqual(
    list.items.map((item) => item.title),
    ['Garage'],
    'the personal message is counted, not listed',
  );
  assert.equal(list.items[0].badge.text, 'High');
  assert.equal(button.action.key, TEST_ACTION);
  assert.ok(!JSON.stringify(contentOf(ack)).includes('Private'));
});

test('the widget settings hide the list and the test button; the button sends a test', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  let ack = await world.fake.widgetGet(WIDGET_KEY, {
    settings: { show_recent: false, show_test_button: false },
    language: 'en',
    units: 'metric',
  });
  assert.deepEqual(validateWidgetContent(contentOf(ack)), []);
  assert.deepEqual(
    contentOf(ack).components.map((component) => component.type),
    ['status'],
  );
  ack = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'fr', units: 'metric' });
  const rows = contentOf(ack).components[0].items;
  assert.equal(rows.find((row) => row.label === 'Dernier envoi').value, 'Jamais');
  assert.equal(contentOf(ack).components[1].type, 'text');

  const toast = await world.fake.widgetAction(WIDGET_KEY, TEST_ACTION, {}, { settings: {} });
  assert.equal(toast.success, true);
  assert.equal(world.prowl.notifications.length, 1);
  const unknown = await world.fake.widgetAction(WIDGET_KEY, 'nope', {}, { settings: {} });
  assert.equal(unknown.success, false);
});

test('the quota shown comes back to the limit once its window is past', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.equal(world.app.history.currentQuota().remaining, 999);
  world.clock.time = new Date(world.clock.time.getTime() + 31 * 60 * 1000);
  assert.deepEqual(world.app.history.currentQuota(), {
    limit: 1000,
    remaining: 1000,
    resetAt: null,
  });
});

test('the counters restart at local midnight', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'x' });
  assert.equal(world.app.history.today().sent, 1);
  world.clock.time = new Date(world.clock.time.getTime() + 24 * 3600 * 1000);
  assert.equal(world.app.history.today().sent, 0);
});

test('stop clears the timer and stops checking', async () => {
  const prowl = createFakeProwl();
  prowl.down = 'ECONNREFUSED';
  const world = await createWorld({ prowl });
  assert.equal(world.timers.pending.length, 1);
  await world.app.stop();
  assert.deepEqual(world.timers.pending, []);
  const calls = prowl.calls.length;
  await world.app.check();
  assert.equal(prowl.calls.length, calls);
});

test('nothing secret is stored, nor in the status, the events or the outputs', async (t) => {
  const world = await createWorld({ config: { ...BASE_CONFIG, provider_key: PROVIDER_KEY } });
  t.after(() => world.app.stop());
  const scene = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'x' });
  const message = await world.fake.sendMessage({ api_key: WRONG_KEY }, { text: 'y' });
  const everything = JSON.stringify([
    world.store.data,
    world.fake.connectionStatuses,
    world.fake.sceneEvents,
    scene,
    message,
  ]);
  for (const key of [KEY_A, USER_KEY, WRONG_KEY, PROVIDER_KEY]) {
    assert.ok(!everything.includes(key));
  }
});

test('a verification of previous keys ending after a new configuration is ignored', async (t) => {
  // KEY_B's verification hangs; meanwhile the user switches to a wrong key.
  const prowl = createFakeProwl();
  let release;
  const request = async (url, options) => {
    if (options.json?.apikey === KEY_B) {
      await new Promise((resolve) => {
        release = resolve;
      });
    }
    return prowl.request(url, options);
  };
  const world = await createWorld({ prowl: { ...prowl, request } });
  t.after(() => world.app.stop());
  const switchToB = world.fake.configUpdated({ ...BASE_CONFIG, api_keys: KEY_B });
  for (let i = 0; i < 50 && !release; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(release, 'the verification of B is pending');
  const switchToWrong = world.fake.configUpdated({ ...BASE_CONFIG, api_keys: WRONG_KEY });
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await Promise.all([switchToB, switchToWrong]);
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.invalid_key,
  });
});

// --- Status regressions found in review -------------------------------------

test('a test that fails while Prowl is down keeps the "does not answer" status', async (t) => {
  const prowl = createFakeProwl();
  prowl.down = 'ECONNREFUSED';
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  const ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.unreachable,
  });
  assert.equal(world.timers.pending.length, 1, 'the retry is still there');
});

test('a key refused before any call does not bring Prowl back online', async (t) => {
  const prowl = createFakeProwl();
  prowl.down = 'ECONNREFUSED';
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  await world.fake.sendMessage({ api_key: 'malformed' }, { text: 'x' });
  assert.equal(world.app.history.server.state, SERVER_STATES.OFFLINE);
  assert.equal(world.timers.pending.length, 1);
  assert.equal(world.fake.connectionStatus.connected, false);
});

test('Prowl back through a personal message: the shared keys are verified then', async (t) => {
  const prowl = createFakeProwl();
  prowl.down = 'ENETUNREACH';
  const world = await createWorld({ prowl, config: { ...BASE_CONFIG, api_keys: WRONG_KEY } });
  t.after(() => world.app.stop());
  prowl.down = null;
  await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'back' });
  await world.app.check();
  assert.ok(prowl.calls.filter((call) => call.path === '/2/verify').length >= 2);
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.invalid_key,
  });
});

test('a Prowl error or the quota during verification is retried, not kept as a key error', async (t) => {
  const prowl = createFakeProwl();
  prowl.overrides.set('/2/verify', {
    status: 500,
    headers: { 'content-type': 'application/json' },
    body: { code: 'server_error', status: 500, title: 'Server error.', detail: 'Oops.' },
  });
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.server_error,
  });
  assert.deepEqual(
    world.timers.pending.map((timer) => timer.delay),
    [RETRY_INTERVAL_MS],
  );
  prowl.overrides.clear();
  await world.timers.runAll();
  assert.deepEqual(world.fake.connectionStatus, { connected: true });

  // Fixing a malformed key while the quota is exhausted says so at once.
  await world.fake.configUpdated({ ...BASE_CONFIG, api_keys: 'malformed' });
  prowl.overrides.set('/2/verify', {
    status: 429,
    headers: { 'content-type': 'application/json' },
    body: { code: 'throttled', status: 429, title: 'Throttled.', detail: 'Slow down.' },
  });
  await world.fake.configUpdated(BASE_CONFIG);
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.throttled,
  });
});

test('a scene delivered to every shared key clears a stale key error', async (t) => {
  const keys = [KEY_B];
  const world = await createWorld({ prowl: createFakeProwl({ keys }) });
  t.after(() => world.app.stop());
  assert.equal(world.fake.connectionStatus.connected, false);
  keys.push(KEY_A);
  await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'x' });
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('a 200 with one key refused proves Prowl answers; a malformed provider key is left out', async (t) => {
  const prowl = createFakeProwl();
  prowl.down = 'ECONNREFUSED';
  const world = await createWorld({
    prowl,
    config: { ...BASE_CONFIG, api_keys: `${KEY_A},${WRONG_KEY}` },
  });
  t.after(() => world.app.stop());
  prowl.down = null;
  const ack = await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'x' });
  assert.equal(ack.data.outputs.sent_count, 1);
  assert.equal(world.app.history.server.state, SERVER_STATES.ONLINE);
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.invalid_key,
  });

  await world.fake.configUpdated({ ...BASE_CONFIG, provider_key: 'abc' });
  const message = await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'still' });
  assert.equal(message.success, true);
  assert.equal(prowl.calls.at(-1).json.providerkey, undefined);
});
