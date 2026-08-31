# syntax=docker/dockerfile:1
# Single image, two entrypoints: `npm run start` (web) and `npm run worker`.
# Not using Next standalone output so the worker keeps tsx + full node_modules.

FROM node:22-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# `next build` imports every route module to collect page data, which loads
# src/lib/env.ts. Pass schema-valid placeholders only to that command — server
# env is not inlined into the bundle, so real values still come from the runtime
# environment, and the placeholders never persist in an image layer.
RUN npx prisma generate \
 && DATABASE_URL="postgresql://build:build@localhost/build" \
    AUTH_SECRET="build-placeholder-000000000000000000000000000000" \
    ENCRYPTION_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" \
    CRON_SECRET="build-placeholder" \
    npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app ./
EXPOSE 3000
CMD ["npm", "run", "start"]
