# Multi-stage production Dockerfile for CineTogether
FROM node:22-alpine AS builder
WORKDIR /app

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/media-engine/package.json packages/media-engine/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/client/package.json apps/client/package.json
COPY apps/desktop/package.json apps/desktop/package.json

RUN npm ci --include=dev --ignore-scripts

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/media-engine packages/media-engine
COPY apps/server apps/server
COPY apps/client apps/client

RUN npm run build

# Prune devDependencies for minimal runtime image
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/media-engine/package.json packages/media-engine/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/client/package.json apps/client/package.json
COPY apps/desktop/package.json apps/desktop/package.json

RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/packages/media-engine/dist packages/media-engine/dist
COPY --from=builder /app/apps/server/dist apps/server/dist
COPY --from=builder /app/apps/client/dist apps/client/dist

RUN addgroup -S cinetogether && adduser -S cinetogether -G cinetogether
USER cinetogether

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["node", "apps/server/dist/index.js"]
