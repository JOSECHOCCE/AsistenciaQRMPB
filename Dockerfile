# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS target-dependencies

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY next.config.ts postcss.config.mjs tsconfig.json ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM target-dependencies

ARG FAMILY_FLYER_QR_ORIGIN
ENV NODE_ENV=production \
    PORT=3000 \
    FAMILY_FLYER_QR_ORIGIN=${FAMILY_FLYER_QR_ORIGIN}

COPY --from=build --chown=node:node /app/.next ./.next
COPY --chown=node:node next.config.ts postcss.config.mjs tsconfig.json ./
COPY --chown=node:node public ./public
COPY --chown=node:node src ./src
COPY --chown=node:node db/cli.ts ./db/cli.ts
COPY --chown=node:node db/automatic-migrations.sha256 ./db/automatic-migrations.sha256
COPY --chown=node:node db/migrations ./db/migrations
COPY --chown=node:node tools/gate_closure_worker.ts ./tools/gate_closure_worker.ts
COPY --chown=node:node tools/identity_mail_worker.ts ./tools/identity_mail_worker.ts
COPY --chown=node:node tools/telegram_notify_worker.ts ./tools/telegram_notify_worker.ts

USER node
EXPOSE 3000
CMD ["npm", "start"]
