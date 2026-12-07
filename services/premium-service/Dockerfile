# syntax=docker/dockerfile:1
# Premium service - premium quotes.
#
# Build from the repository root (the service needs packages/common and specs/):
#   docker build -f services/premium-service/Dockerfile -t ims/premium-service:1.0.0 .
# Run (needs MongoDB; docker compose wires everything together):
#   docker run -d --name premium-service -p 4003:4003 --env-file .env ims/premium-service:1.0.0

# ---- Stage 1: install only this service's production dependencies -------------------------------
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/common/package.json packages/common/
COPY services/user-service/package.json services/user-service/
COPY services/policy-service/package.json services/policy-service/
COPY services/premium-service/package.json services/premium-service/
COPY services/payment-service/package.json services/payment-service/
COPY services/claims-service/package.json services/claims-service/
COPY services/notification-service/package.json services/notification-service/
COPY services/knowledge-service/package.json services/knowledge-service/
COPY gateway/package.json gateway/
COPY harness/package.json harness/
RUN npm ci --omit=dev --workspace=@ims/premium-service --no-audit --no-fund \
 && mkdir -p services/premium-service/node_modules \
 && npm cache clean --force

# ---- Stage 2: small runtime image ---------------------------------------------------------------
FROM node:20-alpine
ENV NODE_ENV=production \
    PORT=4003 \
    RAG_LOCAL_DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/services/premium-service/node_modules ./services/premium-service/node_modules
COPY package.json ./
COPY packages/common ./packages/common
# Routes, validation and roles are mounted from the OpenAPI specs at start-up.
COPY specs ./specs
COPY services/premium-service ./services/premium-service
# /data holds local files (documents, local RAG index) when Azure is not configured; mount a volume here.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4003
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4003/health || exit 1
CMD ["node", "services/premium-service/src/index.js"]
