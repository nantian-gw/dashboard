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

## License

Apache 2.0 — see [LICENSE](./LICENSE).
