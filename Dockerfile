# syntax=docker/dockerfile:1

# ----------------------------------------
# Stage 1: Build the application
# ----------------------------------------
FROM node:22-bookworm-slim AS dependencies

WORKDIR /app

# Native dependency build tools
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 \
        make \
        g++ \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install locked dependencies
COPY package.json package-lock.json ./

RUN npm ci

# One-shot database tooling. This stage never starts the application.
FROM dependencies AS release-migration

COPY prisma.config.ts prisma.release-bootstrap.config.ts ./
COPY src/prisma/contract.prisma src/prisma/contract.json src/prisma/contract.d.ts ./src/prisma/
COPY migrations ./migrations
COPY scripts/migrate-release-db.mjs ./scripts/migrate-release-db.mjs

USER node
ENTRYPOINT ["node", "scripts/migrate-release-db.mjs"]

FROM dependencies AS builder

# Copy application source
COPY tsconfig.json ./
COPY src ./src

# Compile TypeScript
RUN npm run build

# Install runtime dependencies from the lockfile in a clean filesystem.
# Optional Prisma tooling peers belong in the builder and migration stages.
FROM node:22-bookworm-slim AS production-dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=peer --omit=optional --ignore-scripts --no-audit --no-fund \
    && node --input-type=module -e "await import('argon2'); await import('@prisma/orm-postgres/runtime')"

# ----------------------------------------
# Stage 2: Application runtime
# ----------------------------------------
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

WORKDIR /app

# Audio processing and HTTPS dependencies
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ffmpeg \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy production application
COPY --from=builder --chown=node:node \
    /app/package.json /app/package-lock.json ./

COPY --from=production-dependencies --chown=node:node \
    /app/node_modules ./node_modules

COPY --from=builder --chown=node:node \
    /app/dist ./dist

# Run without root privileges
USER node

EXPOSE 3000

# Default process: HTTP API
CMD ["node", "dist/server.js"]
