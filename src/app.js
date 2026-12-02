// -----------------------------------------------------------------------------
// The integration: wires the Gladys SDK to the Prowl client.
//
// - onSendMessage: Gladys sends a message to ONE user (a scene "Send a
//   message", the replies of the brain, the system messages). The user's
//   "My account" values (contact_schema) give the API key of their Prowl
//   account and the priority; no key, no message (never the shared keys).
// - Scene action `send_notification`: title, message, priority and link, to
//   the API keys of the configuration, in one call.
// - Action `test_connection` and the widget button: send a test notification
//   to the API keys of the configuration.
// - The keys of the configuration are verified (POST /verify) when the
//   configuration is applied, never periodically: Prowl counts every call in
//   its quota of 1,000 per hour and per IP address. The result is the
//   connection status of the Configuration screen. When Prowl does not answer,
//   a second check follows 30 s later, then one every 15 minutes until it does.
// - Every answer carries the quota: the widget shows it, and the `quota_low`
//   trigger fires once when the calls left drop to the configured threshold.
// - Trigger `delivery_failed`: at most once per reason per 15 minutes, so a
//   scene answering it with another Prowl notification cannot loop.
// -----------------------------------------------------------------------------

import { randomUUID } from 'node:crypto';
import { createLogger } from '@gladysassistant/integration-sdk';
import { API_KEY_PATTERN, normalizeConfig, normalizeContact } from './config.js';
import {
  ERROR_KINDS,
  ProwlClient,
  ProwlError,
  RETRYABLE_KINDS,
  TRANSIENT_KINDS,
  UNREACHABLE_KINDS,
  failureReason,
} from './prowl/client.js';
import { InvalidMessageError, fromGladysMessage, fromSceneAction } from './prowl/message.js';
import { httpRequest } from './prowl/http.js';
import { History, SERVER_STATES } from './history.js';
import { createFailureLog } from './log.js';
import { Store } from './store.js';
import { REPORT_TEXT, each, errorText, errorTexts } from './texts.js';
import { TEST_ACTION, WIDGET_KEY, buildWidgetContent } from './widgets.js';

const logger = createLogger({ name: 'prowl' });

/**
 * A failed user action: Gladys shows in red what a handler throws, in green
 * what it returns. The message is the multi-language object of the report.
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

export const ACTION_KEY = 'test_connection';
export const SCENE_ACTION_KEY = 'send_notification';
export const TRIGGERS = {
  FAILED: 'delivery_failed',
  QUOTA_LOW: 'quota_low',
};

export const RECHECK_DELAY_MS = 30 * 1000;
export const RETRY_INTERVAL_MS = 15 * 60 * 1000;
export const FAILURE_EVENT_INTERVAL_MS = 15 * 60 * 1000;
// Gladys waits 5 s for the ack of a message: answer before, even if Prowl is slow.
export const MESSAGE_TIMEOUT_MS = 4000;
// Two tries of 8 s at most: under the 20 s of the scene action and the 30 s of the test.
export const ACTION_TIMEOUT_MS = 8000;

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} [options] replaced by the tests
 * @param {typeof httpRequest} [options.request]
 * @param {{ load(): Promise<object>, save(data: object): Promise<void>, flush(): Promise<void> }} [options.store]
 * @param {() => Date} [options.now]
 * @param {typeof setTimeout} [options.setTimer]
 * @param {typeof clearTimeout} [options.clearTimer]
 */
export function registerHandlers(gladys, options = {}) {
  const {
    request = httpRequest,
    store = new Store(),
    now = () => new Date(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = options;

  const history = new History({ store, now });
  const loaded = history.load();

  let config = normalizeConfig({});
  let configError = new ProwlError(ERROR_KINDS.NO_KEY, 'Not configured yet');
  let client = null;
  let keysError = null; // what the last verification or test said of the configured keys
  let pendingError = null; // why the keys could not be verified yet (quota, Prowl error)
  let unreachableError = null; // why Prowl did not answer, while offline
  let verified = false; // the configured keys got an answer from Prowl in this generation
  let generation = 0; // bumped at each configuration: stale checks are ignored
  let failures = 0; // consecutive checks Prowl did not answer
  let timer = null;
  let checking = null;
  let stopped = false;
  let lastStatus = null; // the last connection status published, to publish changes only
  let appliedRaw = null; // the configuration verified last, as received
  let quotaAlerted = false; // quota_low fired, not re-armed until the quota is back above
  const lastFailureEvent = new Map(); // reason → time of the last delivery_failed event
  // Logs, at info level the lifecycle only.
  let loggedState = null;
  const statusLog = createFailureLog(logger, { recovered: 'Connection status published again' });
  const checkLog = createFailureLog(logger, { level: 'error' });

  // --- Gladys side effects, never fatal --------------------------------------

  async function publishStatus(connected, message) {
    const key = JSON.stringify([connected, message ?? null]);
    if (key === lastStatus || !gladys.connected) {
      return;
    }
    try {
      await gladys.setConnectionStatus(connected, message);
      lastStatus = key;
      statusLog.ok();
    } catch (err) {
      statusLog.fail(`Cannot publish the connection status: ${err.message}`);
    }
  }

  /**
   * The status of the Configuration screen, from the most to the least
   * pressing: the configuration itself, Prowl not answering, a key refused,
   * keys not verified yet.
   */
  function publishKeysStatus() {
    const offline = history.server.state === SERVER_STATES.OFFLINE ? unreachableError : null;
    const error = configError ?? offline ?? keysError ?? pendingError;
    return error ? publishStatus(false, errorTexts(error)) : publishStatus(true);
  }

  async function fire(key, data) {
    try {
      await gladys.publishSceneEvent(key, data);
    } catch (err) {
      logger.warn(`Cannot fire the "${key}" trigger: ${err.message}`);
    }
  }

  function refreshWidget() {
    try {
      gladys.requestWidgetRefresh(WIDGET_KEY);
    } catch (err) {
      logger.debug(`Widget refresh not requested: ${err.message}`);
    }
  }

  // --- Quota -------------------------------------------------------------------

  function onRateLimit(quota) {
    history.setQuota(quota);
    const threshold = config.quota_alert;
    if (threshold > 0 && quota.remaining <= threshold) {
      if (!quotaAlerted) {
        quotaAlerted = true;
        logger.warn(`Prowl quota low: ${quota.remaining} of ${quota.limit} calls left`);
        fire(TRIGGERS.QUOTA_LOW, {
          remaining: quota.remaining,
          limit: quota.limit,
          reset_minutes: quota.resetSeconds === null ? 0 : Math.ceil(quota.resetSeconds / 60),
        });
      }
    } else if (quotaAlerted) {
      quotaAlerted = false;
    }
  }

  // --- API state -----------------------------------------------------------------

  function setServerState(state, error) {
    const previous = history.setServer(state);
    if (previous !== state) {
      refreshWidget();
    }
    if (state === loggedState) {
      return;
    }
    const first = loggedState === null;
    loggedState = state;
    if (state === SERVER_STATES.ONLINE) {
      if (!first) {
        logger.info('Prowl answers again');
      }
    } else {
      logger.warn(`Prowl does not answer: ${error?.message}`);
    }
  }

  function schedule(delay) {
    if (timer) {
      clearTimer(timer);
    }
    timer = stopped
      ? null
      : setTimer(() => {
          timer = null;
          check()
            .then(() => checkLog.ok())
            .catch((err) => checkLog.fail('Key verification failed', err));
        }, delay);
    timer?.unref?.();
  }

  async function runCheck() {
    const current = generation;
    await loaded;
    if (configError || !client || config.api_keys.length === 0) {
      // Nothing to verify: no shared key (each user may still have their own
      // in "My account"), or a configuration Prowl would refuse anyway.
      failures = 0;
      verified = configError === null && client !== null;
      await publishKeysStatus();
      refreshWidget();
      return;
    }
    const checked = client;
    const keys = config.api_keys;
    const results = await Promise.allSettled(keys.map((key) => checked.verify(key)));
    if (current !== generation) {
      return; // the configuration changed meanwhile: this result is about other keys
    }
    const errors = results
      .filter((result) => result.status === 'rejected')
      .map((result) => result.reason);
    const unreachable = errors.find((err) => UNREACHABLE_KINDS.has(err?.kind));
    if (unreachable) {
      failures += 1;
      logger.debug(`Key verification failed: ${unreachable.message}`);
      if (failures >= 2 || history.server.state !== SERVER_STATES.ONLINE) {
        unreachableError = unreachable;
        setServerState(SERVER_STATES.OFFLINE, unreachable);
        await publishKeysStatus();
      }
      schedule(failures === 1 ? RECHECK_DELAY_MS : RETRY_INTERVAL_MS);
      return;
    }
    failures = 0;
    setServerState(SERVER_STATES.ONLINE);
    const refused = errors.find((err) => !TRANSIENT_KINDS.has(err?.kind)) ?? null;
    const transient = errors.find((err) => TRANSIENT_KINDS.has(err?.kind)) ?? null;
    if (refused) {
      logger.warn(
        `${errors.length} of ${keys.length} Prowl API key(s) not verified: ${refused.message}`,
      );
      keysError = refused;
      pendingError = null;
      verified = true;
    } else if (transient) {
      // Quota exhausted or a Prowl error: nothing wrong with the keys so far,
      // try again once the quota has rolled over a bit.
      logger.debug(`Key verification postponed: ${transient.message}`);
      pendingError = transient;
      schedule(RETRY_INTERVAL_MS);
    } else {
      logger.info(`Prowl API key(s) verified: ${keys.length}`);
      keysError = null;
      pendingError = null;
      verified = true;
    }
    await publishKeysStatus();
  }

  /** One check at a time; a check requested meanwhile shares it. */
  function check() {
    if (stopped) {
      return Promise.resolve();
    }
    if (!checking) {
      checking = runCheck().finally(() => {
        checking = null;
      });
    }
    return checking;
  }

  async function applyConfig(raw) {
    appliedRaw = JSON.stringify(raw ?? {});
    config = normalizeConfig(raw);
    generation += 1;
    failures = 0;
    keysError = null;
    pendingError = null;
    verified = false;
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
    if (config.malformed_keys > 0) {
      configError = new ProwlError(ERROR_KINDS.MALFORMED_KEY, 'An API key is malformed');
    } else if (config.provider_key !== '' && !API_KEY_PATTERN.test(config.provider_key)) {
      // Prowl would answer 400 to every call: say it here, without spending one.
      configError = new ProwlError(
        ERROR_KINDS.INVALID_PROVIDER_KEY,
        'The provider key is not 40 hexadecimal characters',
      );
    } else {
      // No shared key is not an error: each user may have their own key.
      configError = null;
    }
    // The client also serves the personal keys of "My account": built even
    // when the shared keys are missing.
    client = new ProwlClient({
      request,
      // A malformed provider key is the configuration error above; personal
      // messages still go out, without it (Prowl would refuse every call).
      providerKey: API_KEY_PATTERN.test(config.provider_key) ? config.provider_key : '',
      onRateLimit,
      timeoutMs: ACTION_TIMEOUT_MS,
    });
    await checking; // let a check of the previous configuration end (its result is ignored)
    await check();
  }

  // --- Deliveries ----------------------------------------------------------------

  /**
   * Sends one notification to the keys, in one call; a second try with the
   * same idempotency key when Prowl did not answer (it drops a duplicate).
   * @returns {Promise<{ sent: number, total: number, error: Error|null }>} the first error, if any
   */
  async function send(keys, notification, { timeoutMs, retry }) {
    if (!client) {
      throw configError;
    }
    const idempotencyKey = randomUUID();
    let results;
    try {
      results = await client.add(keys, notification, { timeoutMs, idempotencyKey });
    } catch (err) {
      if (!retry || !RETRYABLE_KINDS.has(err?.kind)) {
        throw err;
      }
      logger.debug(`Prowl did not take the notification, second try: ${err.message}`);
      results = await client.add(keys, notification, { timeoutMs, idempotencyKey });
    }
    const failed = results.filter((result) => !result.sent);
    failed.forEach((result) =>
      logger.debug(
        `Delivery to key ${keys.indexOf(result.apiKey) + 1} failed: ${result.error.message}`,
      ),
    );
    return {
      sent: results.length - failed.length,
      total: results.length,
      error: failed[0]?.error ?? null,
    };
  }

  /**
   * A send to the shared keys says what a verification would: every key took
   * it, or Prowl refused a key (or the provider key). Anything else (Prowl
   * down, quota, a Prowl error) says nothing of the keys.
   */
  function learnFromDelivery(error) {
    if (
      error === null ||
      [ERROR_KINDS.INVALID_KEY, ERROR_KINDS.INVALID_PROVIDER_KEY].includes(error.kind)
    ) {
      keysError = error;
      pendingError = null;
      verified = true;
    }
  }

  async function afterDelivery({ origin, delivered, error, notification }) {
    await loaded;
    history.record({ origin, delivered, kind: error?.kind, notification });
    refreshWidget();
    // Only an HTTP answer proves Prowl is back: a key refused before any call
    // (malformed, missing) says nothing about it.
    const answered =
      delivered ||
      (error instanceof ProwlError &&
        error.status !== undefined &&
        !UNREACHABLE_KINDS.has(error.kind));
    if (answered) {
      if (history.server.state === SERVER_STATES.OFFLINE) {
        failures = 0;
        if (timer) {
          clearTimer(timer);
          timer = null;
        }
        setServerState(SERVER_STATES.ONLINE);
        if (verified) {
          await publishKeysStatus();
        } else {
          // The shared keys were never verified: do it now that Prowl answers.
          check().catch(() => {});
        }
      }
    } else if (
      UNREACHABLE_KINDS.has(error?.kind) &&
      history.server.state === SERVER_STATES.ONLINE
    ) {
      check().catch(() => {});
    }
    if (delivered || origin === 'test') {
      return; // the user is looking at the result of a test already
    }
    const reason = failureReason(error instanceof InvalidMessageError ? undefined : error?.kind);
    const last = lastFailureEvent.get(reason);
    if (last !== undefined && now().getTime() - last < FAILURE_EVENT_INTERVAL_MS) {
      return;
    }
    lastFailureEvent.set(reason, now().getTime());
    const event = fire(TRIGGERS.FAILED, {
      reason,
      origin,
      error: errorText(error, config.language),
    });
    // A Gladys message is acked within 5 s: its trigger is not waited for
    // (fire never rejects).
    if (origin !== 'gladys_message') {
      await event;
    }
  }

  /** Sends the test notification to the keys of the configuration: the action and the widget button. */
  async function testConnection() {
    // Captured once: a configuration saved during the test must not mix keys.
    const settings = config;
    const failure = configError;
    const current = generation;
    if (failure) {
      throw new ActionFailure(each(REPORT_TEXT, (t, lang) => t.failed(errorText(failure, lang))));
    }
    const text = REPORT_TEXT[settings.language];
    let result;
    try {
      const notification = fromSceneAction({ title: text.title, message: text.message }, settings);
      result = await send(settings.api_keys, notification, {
        timeoutMs: ACTION_TIMEOUT_MS,
        retry: true,
      });
    } catch (err) {
      result = { sent: 0, total: settings.api_keys.length, error: err };
    }
    const { sent, total, error } = result;
    logger.info(`Test notification: ${sent} of ${total} key(s) reached`);
    if (current === generation) {
      learnFromDelivery(error);
    }
    await afterDelivery({ origin: 'test', delivered: error === null, error });
    if (current === generation) {
      await publishKeysStatus();
    }
    const quota = history.currentQuota();
    const remaining = (t) => (quota ? ` ${t.remaining(quota.remaining)}` : '');
    if (error === null) {
      return each(REPORT_TEXT, (t) => `${t.sent(sent)}${remaining(t)}`);
    }
    throw new ActionFailure(
      each(REPORT_TEXT, (t, lang) =>
        sent > 0
          ? `${t.partly(sent, total, errorText(error, lang))}${remaining(t)}`
          : `${t.failed(errorText(error, lang))}${remaining(t)}`,
      ),
    );
  }

  // --- Handlers ----------------------------------------------------------------

  gladys.onSendMessage(async (contact, message) => {
    const { keys, malformed, priority } = normalizeContact(contact);
    if (keys.length === 0 && malformed === 0) {
      // "My account" saved without a key: the user asked for nothing.
      return;
    }
    try {
      if (keys.length === 0) {
        throw new ProwlError(ERROR_KINDS.MALFORMED_KEY, 'The personal API key is malformed');
      }
      const notification = fromGladysMessage(message, {
        priority: priority ?? config.default_priority,
        application: config.application,
        language: config.language,
      });
      const { error } = await send(keys, notification, {
        timeoutMs: MESSAGE_TIMEOUT_MS,
        retry: false,
      });
      if (error) {
        throw error;
      }
      await afterDelivery({ origin: 'gladys_message', delivered: true });
    } catch (err) {
      logger.warn(`Message not delivered to Prowl: ${err.message}`);
      await afterDelivery({ origin: 'gladys_message', delivered: false, error: err });
      // The core logs this text: the English explanation, never the key.
      throw new Error(`Prowl: ${errorText(err, 'en')}`, { cause: err });
    }
  });

  gladys.onSceneAction(SCENE_ACTION_KEY, async (fields) => {
    // Invalid fields fail the action (the scene logs it); a delivery failure
    // is an output the scene can test, like the `delivery_failed` trigger.
    const notification = fromSceneAction(fields, config);
    const listed = {
      title: typeof fields?.title === 'string' ? fields.title.trim() : '',
      message: String(fields?.message ?? '').trim(),
      priority: notification.priority ?? null,
    };
    const current = generation;
    try {
      if (configError) {
        throw configError;
      }
      const { sent, error } = await send(config.api_keys, notification, {
        timeoutMs: ACTION_TIMEOUT_MS,
        retry: true,
      });
      if (error) {
        logger.warn(`Scene notification not delivered to every key: ${error.message}`);
      }
      if (current === generation) {
        learnFromDelivery(error);
      }
      await afterDelivery({
        origin: 'scene_action',
        delivered: error === null,
        error,
        notification: listed,
      });
      if (current === generation) {
        await publishKeysStatus();
      }
      return {
        delivered: error === null,
        sent_count: sent,
        error: error ? errorText(error, config.language) : '',
      };
    } catch (err) {
      logger.warn(`Scene notification not delivered to Prowl: ${err.message}`);
      await afterDelivery({
        origin: 'scene_action',
        delivered: false,
        error: err,
        notification: listed,
      });
      return { delivered: false, sent_count: 0, error: errorText(err, config.language) };
    }
  });

  gladys.onAction(ACTION_KEY, () => testConnection());

  gladys.onWidgetGet(WIDGET_KEY, async ({ language, settings }) => {
    await loaded;
    return buildWidgetContent(
      {
        server: history.server,
        configured: configError === null && config.api_keys.length > 0,
        quota: history.currentQuota(),
        lastSent: history.data.lastSent,
        quotaAlert: config.quota_alert,
        today: history.today(),
        recent: history.data.recent,
        now: now(),
      },
      language,
      settings,
    );
  });

  gladys.onWidgetAction(WIDGET_KEY, async (actionKey) => {
    if (actionKey !== TEST_ACTION) {
      throw new Error(`Unknown widget action "${actionKey}"`);
    }
    // A toast holds 200 characters.
    const fit = (report) =>
      each(report, (text) => (text.length > 200 ? `${text.slice(0, 199)}…` : text));
    try {
      return fit(await testConnection());
    } catch (err) {
      if (err instanceof ActionFailure) {
        throw new ActionFailure(fit(err.message));
      }
      throw err;
    }
  });

  gladys.onConfigUpdated((raw) => applyConfig(raw));

  gladys.on('connected', async () => {
    lastStatus = null; // a new connection: publish the status again
    try {
      if (appliedRaw !== null && appliedRaw === JSON.stringify(gladys.config ?? {})) {
        // A reconnection with the same keys: their verification still holds,
        // no call of the quota spent on it.
        await loaded;
        if (history.server.state === SERVER_STATES.ONLINE && verified) {
          await publishKeysStatus();
          return;
        }
        await check();
        return;
      }
      await applyConfig(gladys.config);
    } catch (err) {
      logger.error('Cannot apply the configuration', err);
    }
  });

  return {
    check,
    history,
    get config() {
      return config;
    },
    async stop() {
      stopped = true;
      generation += 1;
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
      await checking;
      await history.flush();
    },
  };
}
