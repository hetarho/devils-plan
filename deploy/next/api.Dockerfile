# The api container (ARCH-12): apps/server bundled by esbuild into dist/main.js and dist/migrate.js,
# run as the `node` user beside the committed drizzle/ migrations (ARCH-9) and dist/word-data (Hidden Word).
# `pnpm stage:data` fills dist/word-data from apps/server/word-data: the word table, the score matrix or its
# editions (manifest and shards) and the licenses, so the COPY below carries all of it. Build from the repository
# root: docker build -f deploy/next/api.Dockerfile --build-arg BUILD_VERSION=<sha> .
# api.Dockerfile.dockerignore beside this file limits the context to the server and its packages.
FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/contracts/package.json packages/contracts/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @archive/server...
COPY packages packages
COPY apps/server apps/server
RUN pnpm --filter @archive/server build

# The bundle carries its dependencies, so the runtime image has no node_modules.
FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/hetarho/devils-plan"
WORKDIR /app
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/drizzle ./drizzle
# The commit the server was built from, sent by /api/health and on connect (PLAY-14).
ARG BUILD_VERSION=dev
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 BUILD_VERSION=${BUILD_VERSION}
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
