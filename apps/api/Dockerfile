# API container for Railway or Render (GR-35). Build from the repo root:
#   docker build -f apps/api/Dockerfile -t guestrole-api .
# Migrations are not run here: the deploy workflow runs them before the new image goes live (docs/deploy.md).

FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@10.28.0
ENV TURBO_TELEMETRY_DISABLED=1
COPY . .
RUN pnpm install --frozen-lockfile
# The API and the workspace packages it imports (@guestrole/shared, @guestrole/emails).
RUN pnpm turbo run build --filter=@guestrole/api...
# Production dependencies only, with the built workspace packages, into /out.
RUN pnpm --filter @guestrole/api deploy --prod --legacy /out \
  && rm -rf /out/src /out/migrations /out/test /out/scripts /out/*.config.* /out/tsconfig*.json /out/nest-cli.json

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_MIGRATIONS_RUN=false \
    EMAIL_PREVIEW_DIR=none
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3000
# The platform's health check should call GET /api/health (database ping).
CMD ["node", "dist/src/main.js"]
