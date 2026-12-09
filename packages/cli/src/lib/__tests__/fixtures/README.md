# Test fixtures (throwaway)

Self-signed certificates generated for unit tests only.
These are NOT real Caddy CAs. Private keys are never committed.

Regenerate with `node packages/cli/scripts/generate-test-certs.mjs` (node:crypto, no OpenSSL, no keychain). Tests also build throwaway certs in-process via `helpers/make-test-cert.js`.
