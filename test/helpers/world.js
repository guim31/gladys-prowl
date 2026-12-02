// -----------------------------------------------------------------------------
// The integration wired to the fake Gladys of the SDK and to the fake Prowl.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { KEY_A, createFakeProwl, createManualTimers, createMemoryStore } from './fakeProwl.js';

export const BASE_CONFIG = { api_keys: KEY_A, language: 'en' };

export async function createWorld({
  config = BASE_CONFIG,
  stored = {},
  prowl = createFakeProwl(),
  connect = true,
  now,
} = {}) {
  const gladys = createFakeGladys({ config });
  const store = createMemoryStore(stored);
  const timers = createManualTimers();
  const clock = { time: new Date('2026-12-02T10:00:00Z') };
  const app = registerHandlers(gladys, {
    request: prowl.request,
    store,
    now: now ?? (() => new Date(clock.time)),
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  if (connect) {
    await gladys.connect();
  }
  return { gladys, fake: gladys.fake, prowl, store, timers, clock, app };
}
