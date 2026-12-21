FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY scripts ./scripts
COPY src ./src
COPY schema ./schema
COPY viewer ./viewer
COPY atlas-service ./atlas-service
COPY phone-atlas ./phone-atlas
RUN npm run build && npm prune --omit=dev --omit=optional

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/schema ./schema
COPY --from=build /app/atlas-service/screen-resolver.mjs /app/atlas-service/topology.mjs ./atlas-service/
COPY --from=build /app/phone-atlas/apps/heylolo-screen-registry.json ./phone-atlas/apps/
# Mount the map read-only at /data, or set EXPLORE_CATALOG to the mounted catalog.
USER node
EXPOSE 4310
CMD ["node", "dist/map/serve-atlas.js"]
