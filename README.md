# Nantian Gateway Dashboard

Next.js 16 + React 19 admin console for Nantian Gateway — manage gateways, routes, AI gateway services, Wasm plugins, and cluster observability from a single UI.

## Features

- **Gateway Management** — Configure and monitor gateway routes, backends, and policies
- **Observability** — Real-time metrics, logs, and health monitoring
- **AI Chatbot** — Integrated AI assistant for gateway operations

## Tech Stack

| Component    | Technology                          |
|-------------|-------------------------------------|
| Framework    | Next.js 16 (App Router)            |
| UI Library   | React 19                           |
| Styling      | Tailwind CSS v4 + shadcn/ui        |
| Auth         | NextAuth.js                        |
| Language     | TypeScript                         |

## Development

```bash
# Install dependencies
npm install

# Start development server
npm run dev
```

The dev server runs at `http://localhost:3000`.

## Lint & Type Checking

```bash
npm run check
```

## Production Start

```bash
npm run build
AUTH_SECRET="$(openssl rand -base64 32)" AUTH_TRUST_HOST=true npm run start
```

`npm run start` runs the Next.js standalone server and prepares its static assets. `AUTH_SECRET` is required so Auth.js can create and verify encrypted sessions; `AUTH_TRUST_HOST=true` is required for Auth.js behind the dashboard host/proxy.

## Deployment configuration

Set `AUTH_TRUSTED_PROXY_HOPS` to the number of trusted reverse-proxy hops in front of the dashboard (`1` by default, matching a single Ingress hop). The login rate limiter derives the client IP from the entry that many positions from the right of `X-Forwarded-For`; client-supplied entries on the left are ignored. Set `0` when there is no trusted proxy behind the dashboard; `X-Forwarded-For` is then ignored and clients share the `ip:unknown` bucket. Missing or short `X-Forwarded-For` headers, non-IP hop values, and invalid/negative hop values fall back to the shared `ip:unknown` bucket. The server logs a one-time warning when it uses a fallback bucket so misconfiguration (or the shared bucket from `0`) is visible.

The `helm-charts` dashboard Deployment currently sets only `AUTH_SECRET`, `AUTH_TRUST_HOST`, the upstream admin URLs, and `DASHBOARD_ENABLE_HSTS`, with no dashboard `extraEnv` hook. Installations with more than one trusted proxy need chart support before the default hop count can be overridden.

## License

Apache 2.0 — see [LICENSE](./LICENSE).
