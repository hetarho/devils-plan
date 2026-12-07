# Buildless Node server: static files under public/ plus the in-memory room API (ARCH-1).
FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/hetarho/devils-plan"
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Install only this root package so workspace packages never enter the legacy image.
RUN pnpm install --prod --frozen-lockfile --filter archive-room && pnpm store prune
# public/vendor/* are symlinks into node_modules/three (itself a pnpm symlink); COPY keeps them as symlinks.
COPY server.mjs ./
COPY games ./games
COPY public ./public
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
