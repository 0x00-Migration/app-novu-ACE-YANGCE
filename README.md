# Novu for Dopame OS (`#sh-007`)

Dopame OS migration of [Novu](https://github.com/novuhq/novu) Community Edition (`v3.21.0`, MIT License).

## Status

- **Phase 0 (Completed)**:
  - Initialized official Dopame OS app repository and verified CI (`acdev check --platform linux` & `acdev build`).
  - Stripped upstream `enterprise/` modules and documented reproducible community build patches under [`patches/`](./patches/README.md).
  - Verified community edition builds for `@novu/api-service`, `@novu/worker`, `@novu/ws`, and `@novu/dashboard` (`VITE_SELF_HOSTED=true`).
- **Phase 1–5 (In Progress)**:
  - Replacing native `bcrypt` with pure-JS `bcryptjs`, bundling Linux x86_64 `redis-server`, external MongoDB configuration & setup UI, Bun gateway server, and Dopame OS agent/action integration.

## License & Attribution

This project builds on [Novu](https://github.com/novuhq/novu) Community Edition (`v3.21.0`), licensed under the MIT License. See [`LICENSE-MIT`](./LICENSE-MIT) for the original license and attribution. All upstream `enterprise/` code has been removed.

## AI Tool Disclosure

Parts of this migration, patch engineering, and verification workflow are assisted by AI coding tools (Antigravity / Gemini) inside Orca.
