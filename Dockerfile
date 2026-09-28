# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base
WORKDIR /app

# better-sqlite3 may need native compilation when no prebuilt binary is available.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Production-only dependency tree. The runner copies this instead of the full
# deps tree, so devDependencies never enter the exported image layers.
# (Previously the runner copied ALL node_modules and then ran `npm prune`
# in-layer, which wrote a second near-full copy of node_modules into the
# layer diff — roughly doubling peak disk usage during image export.)
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM deps AS builder
COPY . .

# Build-time placeholders keep server-side env validation from requiring
# production secrets. Runtime values are supplied by Docker Compose or `docker run`.
ARG ALLOWED_ORIGINS=localhost:3000
ENV NODE_ENV=production \
    APP_URL=http://localhost:3000 \
    SESSION_PASSWORD=build-only-session-password-change-me-1234567890 \
    ROOT_ADMIN_EMAIL=build@example.com \
    ROOT_ADMIN_PASSWORD=build-only-password \
    ROOT_ADMIN_NAME=Build \
    MONGODB_URI= \
    MONGODB_DB=storepoint \
    SQLITE_PATH=./data/storepoint.db \
    ALLOWED_ORIGINS=${ALLOWED_ORIGINS}

RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends libstdc++6 sqlite3 \
  && rm -rf /var/lib/apt/lists/*

FROM runtime AS runner
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app

# --chown at COPY time: files are born as node:node, so no post-copy
# `chown -R` pass is needed. That pass touched ~100k files and was written
# into the layer diff as a metadata change for every one of them — a huge,
# slow layer (and it was the step that ran out of disk on a tight host).
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/.next ./.next
COPY --chown=node:node --from=builder /app/public ./public
COPY --chown=node:node --from=builder /app/src ./src
COPY --chown=node:node --from=builder /app/scripts ./scripts
COPY --chown=node:node --from=builder /app/package.json ./package.json
COPY --chown=node:node --from=builder /app/next.config.mjs ./next.config.mjs
COPY --chown=node:node --from=builder /app/tsconfig.json ./tsconfig.json
COPY --chown=node:node --from=builder /app/tsconfig.scripts.json ./tsconfig.scripts.json

# Only the (empty) data volume mountpoint needs ownership; a single chown
# on one directory instead of the whole tree.
RUN mkdir -p /app/data && chown node:node /app/data

USER node
EXPOSE 3000

CMD ["npm", "run", "start"]
