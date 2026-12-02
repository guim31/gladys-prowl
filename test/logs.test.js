// -----------------------------------------------------------------------------
// What reaches `docker logs`: the lifecycle at info level, everything per
// message at debug level, repeated failures once. The retries while Prowl is
// unreachable run on the integration's own timer, never on the core polling.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RETRY_INTERVAL_MS, SCENE_ACTION_KEY } from '../src/app.js';
import { SERVER_STATES } from '../src/history.js';
import { Store } from '../src/store.js';
import { KEY_A, USER_KEY, WRONG_KEY, createFakeProwl } from './helpers/fakeProwl.js';
import { createWorld } from './helpers/world.js';

/**
 * Captures the lines of the SDK logger (console.log for debug/info,
 * console.error for warn/error), at every level.
 */
function captureLogs(t) {
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = 'debug';
  const lines = [];
  // The SDK logger writes `[time] [LEVEL] [name]` then the arguments.
  const capture = (prefix, ...args) => {
    const [, level, name] = /\[(DEBUG|INFO|WARN|ERROR)\](?: \[([^\]]+)\])?/.exec(prefix) ?? [];
    const text = args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(' ');
    lines.push({ level: level?.toLowerCase(), name, text });
  };
  t.mock.method(console, 'log', capture);
  t.mock.method(console, 'error', capture);
  t.after(() => {
    if (previous === undefined) {
      delete process.env.LOG_LEVEL;
    } else {
      process.env.LOG_LEVEL = previous;
    }
  });
  return {
    lines,
    at: (...levels) => lines.filter((line) => levels.includes(line.level)).map((l) => l.text),
    clear: () => lines.splice(0),
  };
}

test('the retries run on their own timer, without any onPoll call', async (t) => {
  captureLogs(t); // keeps the test output quiet
  const prowl = createFakeProwl();
  prowl.down = 'ECONNREFUSED';
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  const ack = await world.fake.poll({ external_id: 'prowl:anything', features: [] });
  assert.equal(ack.success, false, 'no onPoll handler: the core polling is never relied on');
  await world.timers.runAll();
  await world.timers.runAll();
  assert.equal(world.app.history.server.state, SERVER_STATES.OFFLINE);
  prowl.down = null;
  await world.timers.runAll();
  assert.equal(world.app.history.server.state, SERVER_STATES.ONLINE);
  assert.equal(prowl.calls.length, 4, 'four verifications, driven by the timer alone');
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.deepEqual(world.timers.pending, []);
});

test('a normal cycle writes nothing at info level, and never a key', async (t) => {
  const logs = captureLogs(t);
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.deepEqual(logs.at('info', 'warn', 'error'), ['Prowl API key(s) verified: 1']);
  logs.clear();

  await world.fake.sendMessage({ api_key: USER_KEY }, { text: 'Hello' });
  await world.fake.sceneAction(SCENE_ACTION_KEY, { message: 'Door opened' });
  await world.timers.runAll();

  assert.deepEqual(logs.at('info', 'warn', 'error'), []);
  assert.ok(![KEY_A, USER_KEY].some((key) => JSON.stringify(logs.lines).includes(key)));
});

test('a refused key is logged without the key', async (t) => {
  const logs = captureLogs(t);
  const world = await createWorld({ config: { api_keys: WRONG_KEY, language: 'en' } });
  t.after(() => world.app.stop());
  await world.fake.sendMessage({ api_key: WRONG_KEY }, { text: 'Hello' });
  assert.equal(logs.at('warn').length, 2);
  assert.ok(!JSON.stringify(logs.lines).includes(WRONG_KEY));
});

test('Prowl down logs once when it goes, once when it comes back', async (t) => {
  const logs = captureLogs(t);
  const prowl = createFakeProwl();
  prowl.down = 'ENOTFOUND';
  const world = await createWorld({ prowl });
  t.after(() => world.app.stop());
  for (let i = 0; i < 6; i += 1) {
    await world.timers.runAll();
  }
  assert.deepEqual(logs.at('info', 'warn', 'error'), [
    'Prowl does not answer: Prowl does not answer (ENOTFOUND)',
  ]);
  assert.deepEqual(
    world.timers.pending.map((timer) => timer.delay),
    [RETRY_INTERVAL_MS],
  );
  logs.clear();
  prowl.down = null;
  await world.timers.runAll();
  assert.deepEqual(logs.at('info', 'warn', 'error'), [
    'Prowl answers again',
    'Prowl API key(s) verified: 1',
  ]);
});

test('a connection status Gladys refuses is logged once, and its return once', async (t) => {
  const logs = captureLogs(t);
  const prowl = createFakeProwl();
  prowl.down = 'ECONNREFUSED';
  const world = await createWorld({ prowl, connect: false });
  t.after(() => world.app.stop());
  let refuse = true;
  const original = world.gladys.setConnectionStatus.bind(world.gladys);
  t.mock.method(world.gladys, 'setConnectionStatus', async (...args) => {
    if (refuse) {
      throw new Error('HTTP 500');
    }
    return original(...args);
  });
  await world.gladys.connect();
  for (let i = 0; i < 4; i += 1) {
    await world.timers.runAll();
  }
  assert.deepEqual(logs.at('warn', 'error'), [
    'Prowl does not answer: Prowl does not answer (ECONNREFUSED)',
    'Cannot publish the connection status: HTTP 500',
  ]);
  logs.clear();
  refuse = false;
  await world.timers.runAll();
  assert.deepEqual(logs.at('info', 'warn', 'error'), ['Connection status published again']);
});

test('a volume that refuses every write is logged once, and its return once', async (t) => {
  const logs = captureLogs(t);
  const directory = await mkdtemp(join(tmpdir(), 'gladys-prowl-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // A file where the directory should be: every write fails.
  const blocked = join(directory, 'data');
  await writeFile(blocked, '');
  const store = new Store(blocked);
  for (let i = 0; i < 4; i += 1) {
    await store.save({ i });
  }
  assert.equal(logs.at('warn').length, 1);
  assert.match(logs.at('warn')[0], /^Cannot write /);
  assert.equal(logs.lines.find((line) => line.level === 'warn').name, 'prowl-store');

  await rm(blocked);
  await store.save({ i: 5 });
  assert.equal(logs.at('warn').length, 1);
  assert.equal(logs.at('info').length, 1);
  assert.match(logs.at('info')[0], /Writing .* works again$/);
});
