// -----------------------------------------------------------------------------
// Integration configuration (the `config_schema` of the manifest) and the
// per-user "My account" values (`contact_schema`), normalized so the rest of
// the code never deals with `undefined`, keys typed with spaces or a priority
// Prowl does not know.
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

// The five priorities of Prowl, as its API v2 names them, lowest first. The
// legacy API numbered them -2 to 2: a scene variable may still say "2".
export const PRIORITIES = ['very_low', 'moderate', 'normal', 'high', 'emergency'];
export const PRIORITY_DEFAULT = 'default';

// A Prowl API key: 40 hexadecimal characters (the API refuses anything else).
export const API_KEY_PATTERN = /^[0-9a-f]{40}$/;

// More keys in one configuration is a mistake, not a household.
export const MAX_API_KEYS = 20;

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest (test/manifest.test.js).
export const DEFAULT_CONFIG = {
  api_keys: '',
  application: 'Gladys',
  provider_key: '',
  default_priority: 'normal',
  quota_alert: 100,
  language: 'fr',
};

// Prowl's limit for the application name, in UTF-8 bytes.
export const MAX_APPLICATION_BYTES = 256;

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * A priority as Prowl takes it, or null for "the default". Accepts any case,
 * spaces or dashes ("Very low", "very-low") and the numbers of the legacy API
 * (-2 to 2).
 * @param {unknown} value
 * @returns {string|null}
 */
export function parsePriority(value) {
  const text = typeof value === 'number' ? String(value) : trimmed(value);
  if (/^[+-]?[0-2]$/.test(text)) {
    return PRIORITIES[Number(text) + 2] ?? null;
  }
  const name = text.toLowerCase().replace(/[\s-]+/g, '_');
  return PRIORITIES.includes(name) ? name : null;
}

/**
 * The API keys typed by the user: separated by commas, semicolons, spaces or
 * new lines, any case. Duplicates are dropped; the order is kept.
 * @param {unknown} value
 * @returns {{ keys: string[], malformed: number }} the valid keys, and how many parts are not keys
 */
export function parseApiKeys(value) {
  const parts = trimmed(value)
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((part) => part.toLowerCase());
  const keys = [...new Set(parts.filter((part) => API_KEY_PATTERN.test(part)))];
  return {
    keys: keys.slice(0, MAX_API_KEYS),
    malformed: parts.filter((part) => !API_KEY_PATTERN.test(part)).length,
  };
}

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} [raw] config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const config = raw ?? {};
  const { keys, malformed } = parseApiKeys(config.api_keys);
  const alert = Number(config.quota_alert);
  return {
    api_keys: keys,
    malformed_keys: malformed,
    application: trimmed(config.application) || DEFAULT_CONFIG.application,
    provider_key: trimmed(config.provider_key).toLowerCase(),
    default_priority: parsePriority(config.default_priority) ?? DEFAULT_CONFIG.default_priority,
    quota_alert:
      config.quota_alert === undefined || config.quota_alert === null || config.quota_alert === ''
        ? DEFAULT_CONFIG.quota_alert
        : Number.isFinite(alert) && alert >= 0
          ? Math.floor(alert)
          : DEFAULT_CONFIG.quota_alert,
    language: LANGUAGES.includes(config.language) ? config.language : DEFAULT_CONFIG.language,
  };
}

/**
 * The "My account" values of one user, as Gladys hands them to onSendMessage.
 * No key: the user receives nothing (the keys of the configuration are other
 * people's phones, never a fallback for a personal message).
 * @param {Record<string, unknown>} [contact]
 * @returns {{ keys: string[], malformed: number, priority: string|null }}
 */
export function normalizeContact(contact = {}) {
  const values = contact ?? {};
  const { keys, malformed } = parseApiKeys(values.api_key);
  return { keys, malformed, priority: parsePriority(values.priority) };
}
