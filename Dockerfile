FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS build
WORKDIR /app
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Dedicated, externally supervised PostgreSQL expiry worker. The tsx runtime is
# currently a development dependency, so this target retains installed dev tools.
FROM dependencies AS expiry-worker
WORKDIR /app
COPY . .
ENV NODE_ENV=production
USER node
CMD ["node", "--import", "tsx", "scripts/expiry-worker.ts"]

FROM node:22-bookworm-slim AS production
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/next.config.mjs ./next.config.mjs
COPY --from=build /app/src/lib/securityPolicy.mjs ./src/lib/securityPolicy.mjs
COPY --from=build /app/scripts/start-app.mjs ./scripts/start-app.mjs
COPY --from=build /app/scripts/http-server.mjs ./scripts/http-server.mjs
RUN mkdir -p /app/.data && chown -R node:node /app/.data
USER node
EXPOSE 3000
CMD ["node", "scripts/start-app.mjs"]
