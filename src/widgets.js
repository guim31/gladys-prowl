// -----------------------------------------------------------------------------
// Dashboard widget "Prowl" (manifest `widgets`, key `prowl`): does the API
// answer, the calls left in Prowl's hourly quota, when the last notification
// went out, how many went out today and how many failed (and why), the last
// notifications sent by scenes, and a button sending a test notification.
// The list and the button can each be hidden (widget settings).
//
// Budget of the core: 8 components, 1 focal, 2 texts, 1 status, 4 buttons.
// Here: 1 status (up to 6 rows), 1 card-list (or 1 caption when empty), 1 button.
// The messages Gladys sends to ONE user are counted, never listed (see
// src/history.js).
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { FAILURE_REASONS, failureReason } from './prowl/client.js';
import { SERVER_STATES, localDay } from './history.js';
import { pick } from './texts.js';

export const WIDGET_KEY = 'prowl';
export const TEST_ACTION = 'test';

// Short texts of the widget: labels of status rows (≤ 40), badges (≤ 16),
// button (≤ 24), caption (≤ 80).
export const TEXT = {
  server: { en: 'Prowl API', fr: 'API Prowl', de: 'Prowl-API', es: 'API de Prowl' },
  quota: {
    en: 'Calls left this hour',
    fr: 'Appels restants (heure)',
    de: 'Aufrufe übrig (Stunde)',
    es: 'Llamadas restantes/hora',
  },
  lastSent: { en: 'Last sent', fr: 'Dernier envoi', de: 'Zuletzt gesendet', es: 'Último envío' },
  never: { en: 'Never', fr: 'Jamais', de: 'Nie', es: 'Nunca' },
  online: { en: 'Online', fr: 'En ligne', de: 'Online', es: 'En línea' },
  offline: { en: 'Offline', fr: 'Hors ligne', de: 'Offline', es: 'Sin conexión' },
  unknown: { en: 'Checking…', fr: 'Vérification…', de: 'Wird geprüft…', es: 'Comprobando…' },
  notConfigured: {
    en: 'Not configured',
    fr: 'Non configuré',
    de: 'Nicht konfiguriert',
    es: 'Sin configurar',
  },
  sent: {
    en: 'Sent today',
    fr: "Envoyées aujourd'hui",
    de: 'Heute gesendet',
    es: 'Enviadas hoy',
  },
  failed: {
    en: 'Failed today',
    fr: "Échecs aujourd'hui",
    de: 'Heute fehlgeschlagen',
    es: 'Fallidas hoy',
  },
  lastError: { en: 'Last failure', fr: 'Dernier échec', de: 'Letzter Fehler', es: 'Último fallo' },
  notDelivered: { en: 'Not sent', fr: 'Non envoyée', de: 'Nicht gesendet', es: 'No enviada' },
  test: {
    en: 'Send a test',
    fr: 'Envoyer un test',
    de: 'Test senden',
    es: 'Enviar una prueba',
  },
  empty: {
    en: 'No notification sent by a scene yet.',
    fr: "Aucune notification envoyée par une scène pour l'instant.",
    de: 'Noch keine Benachrichtigung von einer Szene gesendet.',
    es: 'Ninguna escena ha enviado todavía una notificación.',
  },
};

// The failure reasons (src/prowl/client.js), short enough for a status row.
export const REASON_TEXT = {
  unreachable: {
    en: 'Server unreachable',
    fr: 'Serveur injoignable',
    de: 'Server nicht erreichbar',
    es: 'Servidor inaccesible',
  },
  key: {
    en: 'API key refused',
    fr: 'Clé API refusée',
    de: 'API-Schlüssel abgelehnt',
    es: 'Clave API rechazada',
  },
  quota: {
    en: 'Hourly quota reached',
    fr: 'Quota horaire atteint',
    de: 'Stundenkontingent erreicht',
    es: 'Cuota horaria alcanzada',
  },
  configuration: {
    en: 'Provider key refused',
    fr: 'Clé fournisseur refusée',
    de: 'Anbieterschlüssel abgelehnt',
    es: 'Clave de proveedor rechazada',
  },
  rejected: {
    en: 'Message refused',
    fr: 'Message refusé',
    de: 'Nachricht abgelehnt',
    es: 'Mensaje rechazado',
  },
};

// The priorities, short enough for a badge (≤ 16).
export const PRIORITY_TEXT = {
  very_low: { en: 'Very low', fr: 'Très basse', de: 'Sehr niedrig', es: 'Muy baja' },
  moderate: { en: 'Moderate', fr: 'Modérée', de: 'Mäßig', es: 'Moderada' },
  normal: { en: 'Normal', fr: 'Normale', de: 'Normal', es: 'Normal' },
  high: { en: 'High', fr: 'Haute', de: 'Hoch', es: 'Alta' },
  emergency: { en: 'Emergency', fr: 'Urgence', de: 'Notfall', es: 'Emergencia' },
};

if (FAILURE_REASONS.some((reason) => !REASON_TEXT[reason])) {
  throw new Error('REASON_TEXT must name every failure reason');
}

function serverRow(server, configured, language) {
  const value = (key) => pick(TEXT[key], language);
  if (!configured) {
    return { label: value('server'), value: value('notConfigured'), color: WIDGET_COLORS.WARNING };
  }
  if (server.state === SERVER_STATES.ONLINE) {
    return {
      label: value('server'),
      value: value('online'),
      color: WIDGET_COLORS.SUCCESS,
      icon: 'check-circle',
    };
  }
  if (server.state === SERVER_STATES.OFFLINE) {
    return {
      label: value('server'),
      value: value('offline'),
      color: WIDGET_COLORS.DANGER,
      icon: 'alert-triangle',
    };
  }
  return { label: value('server'), value: value('unknown'), color: WIDGET_COLORS.NEUTRAL };
}

function quotaRow(quota, threshold, language) {
  const { limit, remaining } = quota;
  let color = WIDGET_COLORS.NEUTRAL;
  if (remaining === 0) {
    color = WIDGET_COLORS.DANGER;
  } else if (threshold > 0 && remaining <= threshold) {
    color = WIDGET_COLORS.WARNING;
  }
  return { label: pick(TEXT.quota, language), value: `${remaining} / ${limit}`, color };
}

/**
 * A time of the last days, in the time zone of the process (Gladys injects
 * TZ): the hour today, the date and hour before.
 * @param {string} iso
 * @param {string} language
 * @param {Date} now
 */
export function formatWhen(iso, language, now) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  if (localDay(date) === localDay(now)) {
    return time;
  }
  const day = date.toLocaleDateString(language, { day: 'numeric', month: 'short' });
  return `${day} ${time}`.slice(0, 40);
}

/** First line of a message, as a title when the notification has none. */
const firstLine = (text) => {
  const line = (text ?? '').split('\n').find((part) => part.trim() !== '') ?? '';
  const characters = Array.from(line.trim());
  return characters.length > 60 ? `${characters.slice(0, 59).join('')}…` : line.trim();
};

function notificationItem(entry, language) {
  const item = {
    title: entry.title || firstLine(entry.message) || 'Prowl',
    date: entry.at,
    description: entry.message,
  };
  if (!entry.delivered) {
    item.badge = { text: pick(TEXT.notDelivered, language), color: WIDGET_COLORS.DANGER };
  } else if (PRIORITY_TEXT[entry.priority]) {
    item.badge = {
      text: pick(PRIORITY_TEXT[entry.priority], language),
      color: ['high', 'emergency'].includes(entry.priority)
        ? WIDGET_COLORS.WARNING
        : WIDGET_COLORS.NEUTRAL,
    };
  }
  return item;
}

/**
 * The content of the widget.
 * @param {object} state
 * @param {{ state: string }} state.server
 * @param {boolean} state.configured
 * @param {{ limit: number, remaining: number }|null} state.quota
 * @param {string|null} state.lastSent ISO time of the last notification sent
 * @param {number} state.quotaAlert the threshold of the quota_low trigger (0: none)
 * @param {Date} state.now
 * @param {{ sent: number, failed: number, lastError: { kind: string }|null }} state.today
 * @param {Array<object>} state.recent
 * @param {string} language
 * @param {{ show_recent?: boolean, show_test_button?: boolean }} [settings] widget settings
 */
export function buildWidgetContent(
  { server, configured, quota, lastSent, quotaAlert, today, recent, now },
  language,
  settings = {},
) {
  const showRecent = settings?.show_recent !== false;
  const showTest = settings?.show_test_button !== false;
  const items = [
    serverRow(server, configured, language),
    ...(quota ? [quotaRow(quota, quotaAlert, language)] : []),
    {
      label: pick(TEXT.lastSent, language),
      value: lastSent ? formatWhen(lastSent, language, now) : pick(TEXT.never, language),
      color: WIDGET_COLORS.NEUTRAL,
    },
    { label: pick(TEXT.sent, language), value: today.sent, color: WIDGET_COLORS.NEUTRAL },
    {
      label: pick(TEXT.failed, language),
      value: today.failed,
      color: today.failed > 0 ? WIDGET_COLORS.DANGER : WIDGET_COLORS.NEUTRAL,
    },
  ];
  if (today.lastError) {
    items.push({
      label: pick(TEXT.lastError, language),
      value: pick(REASON_TEXT[failureReason(today.lastError.kind)], language),
      color: WIDGET_COLORS.WARNING,
    });
  }
  const components = [{ type: 'status', items }];
  if (!showRecent) {
    // List hidden by the user.
  } else if (recent.length > 0) {
    components.push({
      type: 'card-list',
      display: 'list',
      items: recent.slice(0, 8).map((entry) => notificationItem(entry, language)),
    });
  } else {
    components.push({ type: 'text', variant: 'caption', text: pick(TEXT.empty, language) });
  }
  if (showTest) {
    components.push({
      type: 'button',
      label: pick(TEXT.test, language),
      icon: 'send',
      style: 'secondary',
      action: { key: TEST_ACTION, confirm: true },
    });
  }
  return { ttl_seconds: 300, components };
}
