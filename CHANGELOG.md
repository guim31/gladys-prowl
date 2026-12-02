# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-02

### Added

- Gladys messages on the iPhone through Prowl: each user enters an API key of
  their own Prowl account and a priority in "My account".
- Scene action "Send a Prowl notification": title, message, priority and link,
  to the API keys of the configuration in one call, with its outputs
  (delivered, keys reached, error) and one retry that is never delivered twice.
- Scene triggers "Prowl notification not sent" (by reason and origin) and
  "Prowl quota low" (calls left this hour under a threshold).
- Dashboard widget "Prowl": API state, calls left this hour, last
  notification, today's counters, last scene notifications and a test button.
- Action "Send a test notification"; the keys are verified when the
  configuration is saved, and the connection status says whether Prowl accepts
  them.
- English, French, German and Spanish.

[Unreleased]: https://github.com/guim31/gladys-prowl/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-prowl/releases/tag/v1.0.0
