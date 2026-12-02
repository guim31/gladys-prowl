# Prowl API v2 answers

Captured from `https://api.prowl.app/2` on 2026-12-02 with an invented key
(`0123…4567`): `verify-invalid-key`, `add-invalid-key`,
`add-invalid-priority`, `add-missing-event` and `verify-invalid-provider-key`
are real answers, headers included (`ratelimit`; note that the provider-key
refusal carries none).

`verify-success` and `add-success` are written from the examples of the
official OpenAPI description (`https://www.prowlapp.com/2/openapi.yaml`): a
real success needs a real account. In `add-success`, `KEY_A` and `KEY_B` are
replaced by the keys of the request by the fake API (`test/helpers/fakeProwl.js`).
