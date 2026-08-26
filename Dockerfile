# NOTE: For production deployments, pin base images to a digest (e.g., node:22-alpine@sha256:...)
# The ARG defaults below allow CI to override, but pinned digests prevent supply-chain attacks.
# Use Renovate/Dependabot to auto-update digest references in CI.
ARG NODE_IMAGE=docker.io/library/node:22-alpine

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
COPY dashboard/package.json dashboard/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm install --ignore-scripts
COPY dashboard/src/ ./src/
COPY dashboard/public/ ./public/
COPY dashboard/types/ ./types/
COPY dashboard/next.config.ts dashboard/tsconfig.json dashboard/postcss.config.mjs dashboard/components.json dashboard/tailwind.config.ts dashboard/eslint.config.mjs ./
RUN npm run build

FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV AUTH_TRUST_HOST=true
WORKDIR /app
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/server ./.next/server
ENV CONTROLPLANE_ADMIN_URL=http://localhost:18081
ENV DATAPLANE_ADMIN_URL=http://localhost:19080

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:3000/healthz || exit 1
CMD ["sh", "-c", "if [ -z \"$AUTH_SECRET\" ] && [ -z \"$NEXTAUTH_SECRET\" ]; then echo 'AUTH_SECRET is required before starting the production dashboard server.' >&2; exit 1; fi; node server.js"]
