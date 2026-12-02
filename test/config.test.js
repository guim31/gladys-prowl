// -----------------------------------------------------------------------------
// The configuration and the "My account" values, as the code reads them.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  MAX_API_KEYS,
  normalizeConfig,
  normalizeContact,
  parseApiKeys,
  parsePriority,
} from '../src/config.js';

const A = 'a'.repeat(40);
const B = 'B'.repeat(40);

test('an empty configuration gives the defaults', () => {
  assert.deepEqual(normalizeConfig(undefined), {
    api_keys: [],
    malformed_keys: 0,
    application: 'Gladys',
    provider_key: '',
    default_priority: 'normal',
    quota_alert: 100,
    language: 'fr',
  });
  assert.equal(DEFAULT_CONFIG.language, 'fr');
});

test('API keys: any separator, any case, no duplicate, the malformed ones counted', () => {
  assert.deepEqual(parseApiKeys(` ${A},\n${B} ; ${A.toUpperCase()}`), {
    keys: [A, B.toLowerCase()],
    malformed: 0,
  });
  assert.deepEqual(parseApiKeys(`${A} 1234 https://prowlapp.com`), { keys: [A], malformed: 2 });
  assert.deepEqual(parseApiKeys(undefined), { keys: [], malformed: 0 });
  const many = Array.from({ length: 30 }, (_, i) => i.toString(16).padStart(40, '0')).join(',');
  assert.equal(parseApiKeys(many).keys.length, MAX_API_KEYS);
});

test('priorities: names in any form, the legacy numbers, nothing else', () => {
  assert.equal(parsePriority('Very low'), 'very_low');
  assert.equal(parsePriority('very-low'), 'very_low');
  assert.equal(parsePriority('EMERGENCY'), 'emergency');
  assert.equal(parsePriority('-2'), 'very_low');
  assert.equal(parsePriority(2), 'emergency');
  assert.equal(parsePriority('+1'), 'high');
  assert.equal(parsePriority('3'), null);
  assert.equal(parsePriority('default'), null);
  assert.equal(parsePriority(''), null);
});

test('the other fields fall back to their defaults when wrong', () => {
  const config = normalizeConfig({
    application: '  ',
    default_priority: 'loud',
    quota_alert: -5,
    language: 'it',
    provider_key: ` ${B} `,
  });
  assert.equal(config.application, 'Gladys');
  assert.equal(config.default_priority, 'normal');
  assert.equal(config.quota_alert, 100);
  assert.equal(config.language, 'fr');
  assert.equal(config.provider_key, B.toLowerCase());
  assert.equal(normalizeConfig({ quota_alert: '0' }).quota_alert, 0);
  assert.equal(normalizeConfig({ quota_alert: 12.7 }).quota_alert, 12);
});

test('"My account": the key and the priority of one user', () => {
  assert.deepEqual(normalizeContact({ api_key: A, priority: '1' }), {
    keys: [A],
    malformed: 0,
    priority: 'high',
  });
  assert.deepEqual(normalizeContact(null), { keys: [], malformed: 0, priority: null });
  assert.deepEqual(normalizeContact({ api_key: 'oops', priority: 'default' }), {
    keys: [],
    malformed: 1,
    priority: null,
  });
});
