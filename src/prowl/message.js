// -----------------------------------------------------------------------------
// Gladys message / scene action → the fields of a Prowl notification (POST
// /add, the API keys added by the client). Pure functions, no I/O.
//
// - Prowl requires an `event` (the headline, 1,024 bytes) and takes an optional
//   `description` (10,000 bytes). Without a title, the first line of the text
//   is the headline and the rest the description: nothing is shown twice.
// - Prowl takes no image: the camera image of a Gladys message is left out,
//   and a line says so instead of losing the message.
// -----------------------------------------------------------------------------

import { MAX_APPLICATION_BYTES, PRIORITY_DEFAULT, parsePriority } from '../config.js';
import { IMAGE_DROPPED, pick } from '../texts.js';

export const MAX_EVENT_BYTES = 1024;
export const MAX_DESCRIPTION_BYTES = 10000;
// The legacy API capped the link at 512 characters; kept, a longer one is a mistake.
export const MAX_URL_LENGTH = 512;
// A first line longer than this is not a headline: it is cut, and the whole
// text goes to the description.
export const HEADLINE_CHARACTERS = 120;

// A tap on the notification may open a web page or another app.
export const URL_SCHEMES = ['http:', 'https:', 'shortcuts:', 'tel:', 'mailto:', 'maps:', 'sms:'];

/** A message the user typed wrong (a scene action field): shown as is. */
export class InvalidMessageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InvalidMessageError';
  }
}

const asText = (value) =>
  typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';

/** Cuts a text to a number of UTF-8 bytes, an ellipsis included. */
export function shortenBytes(text, maxBytes) {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return text;
  }
  const characters = Array.from(text);
  let bytes = 3; // the ellipsis
  let end = 0;
  while (
    end < characters.length &&
    bytes + Buffer.byteLength(characters[end], 'utf8') <= maxBytes
  ) {
    bytes += Buffer.byteLength(characters[end], 'utf8');
    end += 1;
  }
  return `${characters.slice(0, end).join('')}…`;
}

/**
 * Headline and description of a text without a title.
 * @param {string} text non-empty, trimmed
 * @returns {{ event: string, description?: string }}
 */
export function splitText(text) {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim() !== '');
  const headline = lines[first].trim();
  const characters = Array.from(headline);
  if (characters.length > HEADLINE_CHARACTERS) {
    return {
      event: `${characters.slice(0, HEADLINE_CHARACTERS - 1).join('')}…`,
      description: text,
    };
  }
  const rest = lines
    .slice(first + 1)
    .join('\n')
    .trim();
  return rest === '' ? { event: headline } : { event: headline, description: rest };
}

/** Assembles the fields, every text cut to the limits of Prowl. */
function finish({ application, title, text, priority, url }) {
  const parts = title ? { event: title, description: text } : splitText(text);
  return Object.fromEntries(
    Object.entries({
      application: shortenBytes(application, MAX_APPLICATION_BYTES),
      event: shortenBytes(parts.event, MAX_EVENT_BYTES),
      description: parts.description
        ? shortenBytes(parts.description, MAX_DESCRIPTION_BYTES)
        : undefined,
      priority: priority ?? undefined,
      url,
    }).filter(([, value]) => value !== undefined && value !== ''),
  );
}

/**
 * The notification for a message Gladys sends to a user (onSendMessage).
 * @param {{ text?: unknown, file?: unknown }} gladysMessage
 * @param {{ priority: string|null, application: string, language: string }} options
 */
export function fromGladysMessage(gladysMessage, { priority, application, language }) {
  const { text, file } = gladysMessage ?? {};
  let body = asText(text);
  if (file) {
    const note = pick(IMAGE_DROPPED, language);
    body = body === '' ? note : `${body}\n\n${note}`;
  }
  if (body === '') {
    throw new InvalidMessageError('Empty message: nothing to send to Prowl');
  }
  return finish({ application, text: body, priority });
}

/** A link opened by a tap, or undefined when the field is empty. */
export function parseLink(value) {
  const text = asText(value);
  if (text === '') {
    return undefined;
  }
  if (text.length > MAX_URL_LENGTH) {
    throw new InvalidMessageError(`url: longer than ${MAX_URL_LENGTH} characters`);
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new InvalidMessageError('url: not a URL');
  }
  if (!URL_SCHEMES.includes(url.protocol)) {
    throw new InvalidMessageError(`url: "${url.protocol}" links are not allowed`);
  }
  return text;
}

/**
 * The notification of the "Send a Prowl notification" scene action.
 * @param {Record<string, unknown>} fields the resolved scene action fields
 * @param {{ default_priority: string, application: string }} config
 */
export function fromSceneAction(fields, config) {
  const text = asText(fields?.message);
  if (text === '') {
    throw new InvalidMessageError('message: the text of the notification is empty');
  }
  const rawPriority = asText(fields?.priority);
  const priority = parsePriority(rawPriority);
  if (rawPriority !== '' && rawPriority !== PRIORITY_DEFAULT && priority === null) {
    throw new InvalidMessageError(`priority: "${rawPriority}" is not a Prowl priority`);
  }
  return finish({
    application: config.application,
    title: asText(fields?.title),
    text,
    priority: priority ?? config.default_priority,
    url: parseLink(fields?.url),
  });
}
