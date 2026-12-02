// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widget (src/widgets.js):
// connection status, the "Send a test notification" report, the errors of the
// scene action, the line replacing a dropped image. Four languages, the four
// of the Gladys interface; German says "du", Spanish "usted".
// test/i18n.test.js checks every table.
// -----------------------------------------------------------------------------

import { LANGUAGES } from './config.js';
import { ERROR_KINDS } from './prowl/client.js';

export const LANGUAGE_FALLBACK = 'en';

export const pick = (text, language) => text[language] ?? text[LANGUAGE_FALLBACK];

/** Applies `render` to each language of a table of functions. */
export const each = (table, render) =>
  Object.fromEntries(Object.entries(table).map(([lang, value]) => [lang, render(value, lang)]));

// Appended to a Gladys message whose camera image could not follow.
export const IMAGE_DROPPED = {
  en: 'Image not sent: Prowl does not show images.',
  fr: "Image non transmise : Prowl n'affiche pas d'images.",
  de: 'Bild nicht gesendet: Prowl zeigt keine Bilder.',
  es: 'Imagen no enviada: Prowl no muestra imágenes.',
};

// One short explanation per error kind (src/prowl/client.js), plus the
// invalid scene action fields.
export const ERROR_TEXT = {
  [ERROR_KINDS.NO_KEY]: {
    en: 'no API key: copy it from prowlapp.com into the configuration',
    fr: 'aucune clé API : copiez-la depuis prowlapp.com dans la configuration',
    de: 'kein API-Schlüssel: Kopiere ihn von prowlapp.com in die Konfiguration',
    es: 'ninguna clave API: cópiela de prowlapp.com en la configuración',
  },
  [ERROR_KINDS.MALFORMED_KEY]: {
    en: 'an API key is not 40 hexadecimal characters: copy it again from prowlapp.com',
    fr: 'une clé API ne fait pas 40 caractères hexadécimaux : recopiez-la depuis prowlapp.com',
    de: 'ein API-Schlüssel hat nicht 40 Hexadezimalzeichen: Kopiere ihn erneut von prowlapp.com',
    es: 'una clave API no tiene 40 caracteres hexadecimales: cópiela de nuevo de prowlapp.com',
  },
  [ERROR_KINDS.INVALID_KEY]: {
    en: 'API key refused by Prowl: check it on prowlapp.com',
    fr: 'clé API refusée par Prowl : vérifiez-la sur prowlapp.com',
    de: 'API-Schlüssel von Prowl abgelehnt: Prüfe ihn auf prowlapp.com',
    es: 'clave API rechazada por Prowl: compruébela en prowlapp.com',
  },
  [ERROR_KINDS.INVALID_PROVIDER_KEY]: {
    en: 'provider key refused by Prowl: correct it or leave it empty',
    fr: 'clé fournisseur refusée par Prowl : corrigez-la ou laissez-la vide',
    de: 'Anbieterschlüssel von Prowl abgelehnt: Korrigiere ihn oder lass ihn leer',
    es: 'clave de proveedor rechazada por Prowl: corríjala o déjela vacía',
  },
  [ERROR_KINDS.THROTTLED]: {
    en: 'Prowl quota reached (1,000 calls per hour): try again later',
    fr: 'quota Prowl atteint (1 000 appels par heure) : réessayez plus tard',
    de: 'Prowl-Kontingent erreicht (1.000 Aufrufe pro Stunde): Versuche es später erneut',
    es: 'cuota de Prowl alcanzada (1000 llamadas por hora): inténtelo más tarde',
  },
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'Prowl does not answer: check the internet connection of Gladys',
    fr: 'Prowl ne répond pas : vérifiez la connexion internet de Gladys',
    de: 'Prowl antwortet nicht: Prüfe die Internetverbindung von Gladys',
    es: 'Prowl no responde: compruebe la conexión a internet de Gladys',
  },
  [ERROR_KINDS.NOT_PROWL]: {
    en: 'unexpected answer from the Prowl address, see the logs',
    fr: "réponse inattendue à l'adresse de Prowl, voir les logs",
    de: 'unerwartete Antwort unter der Prowl-Adresse, sieh in den Protokollen nach',
    es: 'respuesta inesperada en la dirección de Prowl, consulte los registros',
  },
  [ERROR_KINDS.REJECTED]: {
    en: 'Prowl refused the notification, see the logs',
    fr: 'Prowl a refusé la notification, voir les logs',
    de: 'Prowl hat die Benachrichtigung abgelehnt, sieh in den Protokollen nach',
    es: 'Prowl ha rechazado la notificación, consulte los registros',
  },
  [ERROR_KINDS.SERVER_ERROR]: {
    en: 'Prowl answered with an error, see the logs',
    fr: 'Prowl a répondu par une erreur, voir les logs',
    de: 'Prowl hat mit einem Fehler geantwortet, sieh in den Protokollen nach',
    es: 'Prowl ha respondido con un error, consulte los registros',
  },
  invalid: {
    en: 'invalid notification, see the scene logs',
    fr: 'notification invalide, voir les logs de la scène',
    de: 'ungültige Benachrichtigung, sieh in den Protokollen der Szene nach',
    es: 'notificación no válida, consulte los registros de la escena',
  },
  unknown: {
    en: 'unexpected error, see the logs',
    fr: 'erreur inattendue, voir les logs',
    de: 'unerwarteter Fehler, sieh in den Protokollen nach',
    es: 'error inesperado, consulte los registros',
  },
};

/** The error text of any error, in one language. */
export function errorText(err, language) {
  const kind = err?.name === 'InvalidMessageError' ? 'invalid' : err?.kind;
  return pick(ERROR_TEXT[kind] ?? ERROR_TEXT.unknown, language);
}

/** The same, as a multi-language object (connection status, action reports). */
export function errorTexts(err) {
  return Object.fromEntries(LANGUAGES.map((lang) => [lang, errorText(err, lang)]));
}

// The "Send a test notification" report and the test notification itself.
export const REPORT_TEXT = {
  en: {
    sent: (count) => `Test notification sent to ${count} key(s).`,
    partly: (sent, total, reason) =>
      `Test notification sent to ${sent} of ${total} keys; the others: ${reason}.`,
    failed: (reason) => `Test notification not sent: ${reason}.`,
    remaining: (count) => `Calls left this hour: ${count}.`,
    title: 'Gladys test',
    message: 'Gladys can send you notifications through Prowl.',
  },
  fr: {
    sent: (count) => `Notification de test envoyée à ${count} clé(s).`,
    partly: (sent, total, reason) =>
      `Notification de test envoyée à ${sent} clé(s) sur ${total} ; les autres : ${reason}.`,
    failed: (reason) => `Notification de test non envoyée : ${reason}.`,
    remaining: (count) => `Appels restants cette heure : ${count}.`,
    title: 'Test de Gladys',
    message: 'Gladys peut vous envoyer des notifications par Prowl.',
  },
  de: {
    sent: (count) => `Testbenachrichtigung an ${count} Schlüssel gesendet.`,
    partly: (sent, total, reason) =>
      `Testbenachrichtigung an ${sent} von ${total} Schlüsseln gesendet; die anderen: ${reason}.`,
    failed: (reason) => `Testbenachrichtigung nicht gesendet: ${reason}.`,
    remaining: (count) => `Verbleibende Aufrufe in dieser Stunde: ${count}.`,
    title: 'Gladys-Test',
    message: 'Gladys kann dir Benachrichtigungen über Prowl senden.',
  },
  es: {
    sent: (count) => `Notificación de prueba enviada a ${count} clave(s).`,
    partly: (sent, total, reason) =>
      `Notificación de prueba enviada a ${sent} de ${total} claves; las demás: ${reason}.`,
    failed: (reason) => `Notificación de prueba no enviada: ${reason}.`,
    remaining: (count) => `Llamadas restantes esta hora: ${count}.`,
    title: 'Prueba de Gladys',
    message: 'Gladys puede enviarle notificaciones a través de Prowl.',
  },
};
