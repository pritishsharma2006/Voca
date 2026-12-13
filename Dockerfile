# syntax=docker/dockerfile:1

# ----------------------------------------
# Stage 1: Build the application
# ----------------------------------------
FROM node:22-bookworm-slim AS builder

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

# Copy application source
COPY tsconfig.json ./
COPY src ./src

# Compile TypeScript
RUN npm run build

# Remove development dependencies
RUN npm prune --omit=dev --ignore-scripts \
    && npm cache clean --force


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
    /app/package.json ./package.json

COPY --from=builder --chown=node:node \
    /app/node_modules ./node_modules

COPY --from=builder --chown=node:node \
    /app/dist ./dist

# Run without root privileges
USER node

EXPOSE 3000

# Default process: HTTP API
CMD ["node", "dist/server.js"]