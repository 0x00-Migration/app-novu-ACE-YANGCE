# Novu Upstream Patches

Upstream base: `novuhq/novu` `v3.21.0` (`236317c4a479f270449ff77b3b20b1b283f5e624`).

## Apply order from a clean `v3.21.0` export (without `.git`)

```sh
rm -rf upstream/enterprise
patch -d upstream -p1 < patches/0001-phase0-strip-enterprise-and-community-build.patch
patch -d upstream -p1 < patches/0002-phase1-replace-bcrypt-with-bcryptjs.patch
patch -d upstream -p1 < patches/0003-phase2-bun-loopback-and-telemetry-guard.patch
```

---

## `0001-phase0-strip-enterprise-and-community-build.patch`

- **`pnpm-workspace.yaml`**: Removed the 4 `enterprise/*` workspace entries; added `'@types/react': 19.2.8` override so removing `enterprise/*` does not cause pnpm to hoist `@types/react@18.3.18` and break `@novu/chat-adapter-email` / `@novu/maily-core`.
- **`package.json`**: Removed `enterprise/packages/*` from `workspaces.packages`; guarded `prepare` (`test -d .git && husky install || true`).
- **`apps/api/package.json`**, **`apps/worker/package.json`**, **`apps/dashboard/package.json`**, **`libs/application-generic/package.json`**: Removed `@novu/ee-*` `"workspace:*"` references.
- **`packages/react/src/components/subscription/Subscription.tsx`** & **`packages/react/src/hooks/useWebChat.ts`**: 3-line React 19 type compatibility fix (`useRef` initial `undefined` and `React.isValidElement<Record<string, unknown>>`).

## `0002-phase1-replace-bcrypt-with-bcryptjs.patch`

Replaces native V8 addon `bcrypt` (blocked by Bun / `acdev`) with pure-JS `bcryptjs` (`^2.4.3`) across all runtime and transitive production dependencies:

- **`apps/api/package.json`**: `bcrypt` / `@types/bcrypt` → `bcryptjs` / `@types/bcryptjs`.
- **4 auth usecases** in `apps/api/src/app/auth/usecases/`:
  - `register/user-register.usecase.ts`
  - `login/login.usecase.ts`
  - `password-reset/password-reset.usecase.ts`
  - `update-password/update-password.usecase.ts`
- **`libs/testing/package.json`** & **`libs/testing/src/user.service.ts`**: `@novu/testing` is listed in `dependencies` (not `devDependencies`) of `apps/api`, `apps/worker`, `apps/ws`, and `libs/application-generic`; replacing `bcrypt` → `bcryptjs` here eliminates the last transitive `bcrypt_lib.node` from `pnpm deploy --legacy --prod`.

## `0003-phase2-bun-loopback-and-telemetry-guard.patch`

Hardens `@novu/api-service`, `@novu/worker`, and `@novu/ws` for Dopame OS + Bun 1.4.5 runtime:

- **`apps/{api,worker,ws}/src/bootstrap.ts`**: Passes `process.env.HOST || '127.0.0.1'` to `app.listen(...)` so child services never bind `0.0.0.0` / `::`.
- **`apps/{api,worker,ws}/src/instrument.ts`**: Guards `require('newrelic')` behind `process.env.NEW_RELIC_ENABLED === 'true'` and moves `require('@sentry/nestjs')` inside `if (process.env.SENTRY_DSN)`, preventing unnecessary loading of V8 native telemetry/profiler modules on Bun.
