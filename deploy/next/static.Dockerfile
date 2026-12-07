# The static container (ARCH-12): the Vite build of apps/web served by Caddy. Build from the
# repository root: docker build -f deploy/next/static.Dockerfile --build-arg BUILD_VERSION=<sha> .
# BUILD_VERSION is the api's version, so the app reloads only when the server it talks to changed
# (PLAY-14). static.Dockerfile.dockerignore beside this file limits the context.
FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/contracts/package.json packages/contracts/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @archive/web...
COPY packages packages
COPY apps/web apps/web
ARG BUILD_VERSION=dev
RUN VITE_BUILD_VERSION=${BUILD_VERSION} pnpm --filter @archive/web build

FROM caddy:2-alpine
LABEL org.opencontainers.image.source="https://github.com/hetarho/devils-plan"
COPY deploy/next/static.Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/apps/web/dist /srv
EXPOSE 8080
