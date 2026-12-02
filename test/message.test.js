// -----------------------------------------------------------------------------
// Gladys messages and scene fields → the fields of a Prowl notification.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HEADLINE_CHARACTERS,
  MAX_DESCRIPTION_BYTES,
  MAX_EVENT_BYTES,
  fromGladysMessage,
  fromSceneAction,
  shortenBytes,
  splitText,
} from '../src/prowl/message.js';

const CONFIG = { application: 'Gladys', default_priority: 'normal' };

test('a text without a title: its first line is the headline, the rest the description', () => {
  assert.deepEqual(splitText('Door open'), { event: 'Door open' });
  assert.deepEqual(splitText('\n  Door open \n\nSince 10:00\nKitchen'), {
    event: 'Door open',
    description: 'Since 10:00\nKitchen',
  });
  const long = 'x'.repeat(HEADLINE_CHARACTERS + 10);
  const split = splitText(long);
  assert.equal(Array.from(split.event).length, HEADLINE_CHARACTERS);
  assert.equal(split.description, long, 'a cut headline keeps the whole text below');
});

test('a Gladys message: the configured application and priority, no empty text', () => {
  assert.deepEqual(
    fromGladysMessage(
      { text: 'Hello' },
      { priority: 'high', application: 'Maison', language: 'en' },
    ),
    { application: 'Maison', event: 'Hello', priority: 'high' },
  );
  assert.throws(
    () => fromGladysMessage({ text: '  ' }, { priority: null, application: 'G', language: 'en' }),
    { name: 'InvalidMessageError' },
  );
  const image = fromGladysMessage(
    { file: 'image/jpeg;base64,AA' },
    { priority: null, application: 'G', language: 'de' },
  );
  assert.equal(image.event, 'Bild nicht gesendet: Prowl zeigt keine Bilder.');
});

test('the scene action: title, message, priority and link', () => {
  assert.deepEqual(
    fromSceneAction(
      { title: ' Alarm ', message: 'Smoke', priority: 'emergency', url: 'tel:+33100000000' },
      CONFIG,
    ),
    {
      application: 'Gladys',
      event: 'Alarm',
      description: 'Smoke',
      priority: 'emergency',
      url: 'tel:+33100000000',
    },
  );
  assert.equal(fromSceneAction({ message: 'x', priority: 'default' }, CONFIG).priority, 'normal');
  assert.equal(fromSceneAction({ message: 42 }, CONFIG).event, '42');
});

test('the scene action refuses an empty message, a wrong priority, a wrong link', () => {
  for (const fields of [
    { message: '' },
    { message: 'x', priority: 'loud' },
    { message: 'x', url: 'not a url' },
    { message: 'x', url: 'file:///etc/passwd' },
    { message: 'x', url: `https://example.com/${'a'.repeat(600)}` },
  ]) {
    assert.throws(() => fromSceneAction(fields, CONFIG), { name: 'InvalidMessageError' });
  }
});

test('texts are cut to the limits of Prowl, in UTF-8 bytes', () => {
  const notification = fromSceneAction(
    { title: 'é'.repeat(MAX_EVENT_BYTES), message: '€'.repeat(MAX_DESCRIPTION_BYTES) },
    CONFIG,
  );
  assert.ok(Buffer.byteLength(notification.event) <= MAX_EVENT_BYTES);
  assert.ok(Buffer.byteLength(notification.description) <= MAX_DESCRIPTION_BYTES);
  assert.ok(notification.description.endsWith('…'));
  assert.equal(shortenBytes('short', 10), 'short');
  assert.equal(shortenBytes('abcdefghij', 6), 'abc…');
});
