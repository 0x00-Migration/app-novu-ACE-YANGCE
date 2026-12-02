# Novu Upstream Patches (Phase 0)

Upstream base: `novuhq/novu` `v3.21.0` (`236317c4a479f270449ff77b3b20b1b283f5e624`).

## `0001-phase0-strip-enterprise-and-community-build.patch`

Reproducible steps from a clean `v3.21.0` export (without `.git`):

1. **Remove enterprise tree**:
   ```sh
   rm -rf upstream/enterprise
   ```
2. **Apply patch**:
   ```sh
   patch -d upstream -p1 < patches/0001-phase0-strip-enterprise-and-community-build.patch
   ```

### What the patch changes and why

- **`pnpm-workspace.yaml`**:
  - Removed the 4 `enterprise/*` workspace entries (`enterprise/packages/*`, `enterprise/workers/step-resolver`, `enterprise/workers/thalamus-observer`, `enterprise/workers/socket`).
  - Added override `'@types/react': 19.2.8` because after removing `enterprise/*`, pnpm's tie-breaker hoisted `@types/react@18.3.18` (from `libs/internal-sdk`) into `node_modules/.pnpm/node_modules/@types/react`, breaking TypeScript builds of `@novu/chat-adapter-email` and `@novu/maily-core` (`ReactNode` `bigint` incompatibility).
- **`package.json`**:
  - Removed `"enterprise/packages/*"` and `"enterprise/packages/*/*"` from `workspaces.packages`.
  - Changed `"prepare": "husky install"` to `"prepare": "test -d .git && husky install || true"` because `upstream/` is embedded inside the parent repo without its own `.git` directory.
- **`apps/api/package.json`**, **`apps/worker/package.json`**, **`apps/dashboard/package.json`**, **`libs/application-generic/package.json`**:
  - Removed `@novu/ee-*` `"workspace:*"` references (`optionalDependencies` / `devDependencies`), which otherwise fail fresh pnpm resolution with `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND` once `enterprise/` is removed.
- **`packages/react/src/components/subscription/Subscription.tsx`** & **`packages/react/src/hooks/useWebChat.ts`**:
  - Added explicit `undefined` initial values for two `useRef` calls and narrowed `React.isValidElement<Record<string, unknown>>(child)` so `@novu/react` compiles cleanly under unified `@types/react@19.2.8` with zero runtime behavior changes.

## Recommended community build commands (Node `22.23.5` + pnpm `11.28.2`)

```sh
cd upstream
pnpm install --no-frozen-lockfile --filter @novu/api-service... --filter @novu/worker... --filter @novu/ws... --filter @novu/dashboard... --filter root
pnpm --filter @novu/api-service^... --filter @novu/worker^... --filter @novu/ws^... --filter @novu/dashboard^... --if-present run build
(cd apps/api && pnpm run build:metadata && pnpm exec rimraf dist && pnpm exec nest build)
pnpm --filter @novu/worker run build
pnpm --filter @novu/ws run build
VITE_SELF_HOSTED=true VITE_NOVU_ENTERPRISE=false pnpm --filter @novu/dashboard run build
```
