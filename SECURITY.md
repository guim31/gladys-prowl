# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

What the integration handles:

- **Secrets**: the API keys for scenes and the provider key (integration
  configuration), and the API key of each user ("My account"). Whoever has an
  API key can send notifications to that Prowl account. Gladys stores them and
  hands them to the integration; the integration keeps them in memory only,
  sends them to the Prowl API in the JSON body of its HTTPS requests (never in
  a URL), and never logs them nor writes them to disk. Any 40-character key the
  API would echo in an error is scrubbed before it is logged.
- **`/data`**: `prowl-state.json` holds the last known state of the Prowl API,
  the last quota it announced, today's delivery counters and the last
  notifications sent by scenes (title and text). No key, and never the
  messages Gladys sends to one user.
- **Network**: outgoing HTTPS requests to `api.prowl.app` only, certificates
  verified. Nothing listens for incoming connections.
- **Content**: notification texts and links go to Prowl, then to Apple.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and Prowl itself (see [prowlapp.com](https://www.prowlapp.com)).
