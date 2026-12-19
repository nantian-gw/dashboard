# AGENTS.md — Nantian Gateway Dashboard

Next.js 16 App Router admin console. BFF proxies to controlplane (`:18081`) and dataplane (`:19080`).

## Commands

```bash
npm run dev          # Turbopack dev server on :3000
npm run build        # Production build (standalone output)
AUTH_SECRET=... AUTH_TRUST_HOST=true npm run start  # Production standalone server
npm run check        # Full CI: validate-app-router → test → lint → build
npm run lint         # ESLint only
npm test             # Node.js native test runner (node --test)
```

**Always run `npm run check` before claiming work is done.** The order matters — `validate-app-router` must pass before tests.

## Architecture

```
Browser → Next.js API routes (BFF) → Controlplane (:18081) / Dataplane (:19080)
                ↓
         NextAuth (credentials, token-based)
```

- **`src/lib/api.ts`**: Typed fetch wrappers (`controlplane.get/post/put/delete`, `dataplane.get`). All client data fetching goes through these.
- **`src/lib/auth.ts`**: NextAuth v5 with credentials provider. Token verified against controlplane `/v1/auth/verify`. Network errors or timeouts during verification deny login.

  **Security — X-Forwarded-For Trust**: The Dashboard must be deployed behind a trusted reverse proxy that appends the client address to `X-Forwarded-For`. The rate limiter (10 requests/60s per client) derives the client IP from the entry `AUTH_TRUSTED_PROXY_HOPS` positions from the right of `X-Forwarded-For` (default `1`, matching one ingress hop); client-supplied entries on the left are ignored. Set `AUTH_TRUSTED_PROXY_HOPS` to the number of trusted proxies in front of the dashboard, or `0` when there is no trusted proxy (X-Forwarded-For is then ignored). Invalid or negative values, selected hops that are not IP literals, missing headers, and headers shorter than the configured hop count fall back to the shared `ip:unknown` bucket rather than trusting client-controlled headers.
- **`src/lib/admin-models.ts`**: Data transformation layer — maps raw API payloads to UI row types (`mapGatewayResource`, `mapRoutesPayload`, `mapControlplaneSummary`, `mapNodePayload`, `mapDiagnostics`).
- **`src/lib/admin-urls.ts`**: Backend URLs and timeout config. Defaults: `CONTROLPLANE_ADMIN_URL=http://localhost:18081`, `DATAPLANE_ADMIN_URL=http://localhost:19080`.
- **`src/hooks/use-api/`**: React Query hooks (`useGateways`, `useNodes`, `useDiagnostics`, etc.). All hooks re-exported from `src/hooks/use-api.ts`.

## API Proxy Rules (critical)

The controlplane/dataplane proxy routes (`src/app/api/controlplane/[[...slug]]/route.ts`, `src/app/api/dataplane/[[...slug]]/route.ts`) have **legacy compatibility handlers**:

- `/api/controlplane/v1/gateways` → aggregates resources + summary + routes, returns transformed payload
- `/api/controlplane/v1/backend-tls` → transforms backend TLS policies
- `/api/controlplane/v1/diagnostics` → aggregates controlplane + dataplane summaries
- `/api/dataplane/v1/nodes` → **redirects to controlplane** `/v1/nodes` (not dataplane)

**Proxy strips these response headers**: `connection`, `content-encoding`, `content-length`, `transfer-encoding`. Never forward upstream headers blindly.

New hooks should use the canonical `/v1/resources?kind=X` endpoints, not the legacy ones.

## Routing & i18n

- Locales: `en`, `zh` (default: `en`). Locale prefix always present (`/en/...`, `/zh/...`).
- Root `/` redirects to `/{defaultLocale}/login`.
- Login page lives at `/{locale}/login` and uses locale-specific messages via the locale-specific layout.
- `next-intl` timezone is fixed to `UTC` everywhere (server + client). This is enforced by `validate-app-router.mjs`.
- Proxy (`src/proxy.ts`) excludes `/api`, `/healthz`, `/_next`, `/_vercel`, and static files from i18n routing.

## State Management

- **Jotai** (`src/lib/store.ts`): Global UI state (search query, locale, modal, refresh toggle)
- **TanStack React Query**: All server data. Default: 10s stale time, 2 retries, 30s refetch interval for live data (gateways, nodes, diagnostics).
- **next-themes**: Dark/light mode via `ThemeProvider` in root layout.

## UI

- shadcn/ui (new-york style, slate base, CSS variables). Components in `src/components/ui/`.
- Tailwind CSS v4 with `@theme` block in `globals.css` (not tailwind.config.ts theme).
- Custom CSS tokens in `src/styles/tokens.css` (AI-specific colors).
- Charts: recharts, wrapped in `src/components/charts/`.

## Contract Tests

Tests live in `test/` as `.mjs` files using Node's native test runner. They verify:
- `dashboard-contract.test.mjs`: Route existence, API proxy behavior (header stripping, legacy routing), hook endpoint usage
- `admin-models.test.mjs`: Data transformation correctness (listener health derivation, node readiness, etc.)
- `global-search.test.mjs`: Search item generation and filtering

Tests transpile TypeScript at runtime using the `typescript` package — no build step needed.

## Dependency Notes

- **next-auth v5 beta** (`^5.0.0-beta.31`): No stable v5 release exists yet (latest stable is v4 `4.24.14`). v5 is used because it provides App Router–native APIs (`NextAuth()` → `{ handlers, auth, signIn, signOut }`, `CredentialsSignin`, isomorphic JWT/session callbacks) that v4 lacks. The auth implementation in `src/lib/auth.ts` depends on these v5 signatures — downgrading to v4 would require a full rewrite. Monitor the [`next-auth` npm page](https://www.npmjs.com/package/next-auth) for a v5 stable release and upgrade when available.

## Conventions

- `@/*` = `./src/*`
- `"use client"` required on files using hooks, context, or browser APIs. Enforced by `validate-app-router.mjs` for `use-api.ts`.
- `server.mjs` is excluded from linting and type checking.
- `dompurify` and `postcss` have pinned versions in `overrides` — do not remove.
- `next.config.ts`: `output: "standalone"`, `transpilePackages: ["recharts"]`, `optimizePackageImports: ["lucide-react"]`.
- Docker: multi-stage build, runs as `node` user, `AUTH_SECRET` required at runtime, `AUTH_TRUST_HOST=true` required for NextAuth behind reverse proxy.
