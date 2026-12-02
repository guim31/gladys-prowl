# Prowl for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com)
that sends the messages of Gladys to your iPhone through
[Prowl](https://www.prowlapp.com), the push notification app for iOS: the
messages of your scenes, the answers of Gladys and its system messages, plus
notifications with a title, a priority and a link from your scenes.

> **Developed without the hardware: feedback welcome.** The integration was
> tested against the real Prowl API (refused keys, validation errors, the quota
> header), but without a Prowl account, an iPhone nor a real Gladys: a
> successful delivery was only tested against a simulated API built from
> Prowl's official OpenAPI description. Please report what works and what does
> not in the [issues](https://github.com/guim31/gladys-prowl/issues) or on the
> [Gladys forum](https://community.gladysassistant.com).

## Features

- **A Gladys notification channel** (send-only communication integration):
  every message Gladys sends to a user (the _Send Message_ scene action, the
  answers of Gladys, the system messages) goes to the Prowl account of that
  user.
- **Per user**: each Gladys user pastes an API key of their own Prowl account
  in "My account", and picks a priority. A user without a key receives nothing.
- **Scene action** _Send a Prowl notification_ to one or several Prowl
  accounts in one call: title, message, priority (very low to emergency), link
  opened on tap. Outputs: delivered, keys reached, error.
- **Scene triggers**: _Prowl notification not sent_ (filtered by reason and
  origin, at most once per reason every 15 minutes so it cannot loop), _Prowl
  quota low_ (the calls left this hour reach a threshold).
- **Dashboard widget** _Prowl_: API state, calls left in the hourly quota,
  time of the last notification, notifications sent and failed today, the last
  scene notifications (never the messages sent to one user), a _Send a test_
  button; the list and the button can be hidden.
- **Configuration test**: sends a test notification and shows the calls left.
- Four languages (English, French, German, Spanish).

## Requirements

- Gladys Assistant **5.1.0** or later, with Internet access.
- The Prowl app on each iPhone or iPad, signed in, and an API key of each
  account (prowlapp.com → Settings → API keys, 40 hexadecimal characters).

## Installation

In Gladys: **Integrations → Install from GitHub**, then enter
`https://github.com/guim31/gladys-prowl`. Paste the API keys used by scenes,
click **Send a test notification**, then let each user fill in "My account".
The full documentation is in [docs/en.md](docs/en.md) (also in
[French](docs/fr.md), [German](docs/de.md) and [Spanish](docs/es.md)).

## How it works

- The current Prowl API, version 2 (`https://api.prowl.app/2`, JSON), not the
  legacy XML one: one `POST /add` per notification with every key, one result
  per key, and an `idempotency-key` header so a retry after a lost answer is
  never delivered twice. Keys travel in the JSON body only, never in a URL nor
  in a log.
- The keys of the configuration are verified (`POST /verify`) when it is saved
  or when the integration starts, never periodically: Prowl counts every call
  in a quota of 1,000 per hour and per IP address. When Prowl does not answer,
  a second check follows 30 s later, then one every 15 minutes until it does.
- Every answer carries the quota (`ratelimit: limit=…, remaining=…, reset=…`):
  the widget shows it and the _Prowl quota low_ trigger watches it.
- Gladys waits 5 seconds for a message to be acknowledged: the request to
  Prowl gives up after 4 seconds. Scene notifications get 8 seconds and one
  retry.
- `/data/prowl-state.json` keeps the API state, the last quota, today's
  counters and the last scene notifications. No key is stored there.

## Checked for real, and what was not

Checked against the real API (`api.prowl.app`), with invented keys: a refused
key on `/verify` and `/add`, a refused provider key, an invalid priority, a
missing headline, and the `ratelimit` header; those answers are the fixtures of
[test/fixtures/prowl/](test/fixtures/prowl/). The Docker image was built and
run in the locked-down sandbox of Gladys (read-only root, all capabilities
dropped, 256 MB), where the client met the real API, and the whole integration
ran against the fake Gladys of the SDK.

Not checked: a successful delivery (it needs a Prowl account), how the Prowl
app shows the priorities and links, and the "My account" block and the scene
editor in a real Gladys.

## Limitations

- Send only: Prowl has no replies.
- iPhone and iPad only; no image (the image of _Send a camera image_ is left
  out, with a line saying so); no sound chosen per notification.
- 1,000 calls per hour per IP address, shared with any other program using
  Prowl from the same Internet connection; a provider key raises it.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

The tests run against the fake Gladys of the SDK and an in-memory Prowl API
that answers with the real fixtures; they never touch the network. See
[CLAUDE.md](CLAUDE.md) for the project rules.

## Credits

- [Prowl](https://www.prowlapp.com) by Zachary West: the API and its OpenAPI
  description. The logo on the cover is the Prowl icon from prowlapp.com.
- [Bark for Gladys](https://github.com/guim31/gladys-bark): the structure of
  this integration (widget, triggers, `/data` store, "My account").
- Home Assistant's [Prowl integration](https://www.home-assistant.io/integrations/prowl/)
  (Apache-2.0): the fields a Prowl notification takes. No code was copied.

## Disclaimer

This project is not affiliated with, endorsed or sponsored by Prowl or its
author.

## License

Apache-2.0
