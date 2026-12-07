# syntax=docker/dockerfile:1
# Payment service - payments through the test card gateway.
#
# Build from the repository root (the service needs packages/common and specs/):
#   docker build -f services/payment-service/Dockerfile -t ims/payment-service:1.0.0 .
# Run (needs MongoDB; docker compose wires everything together):
#   docker run -d --name payment-service -p 4004:4004 --env-file .env ims/payment-service:1.0.0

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
RUN npm ci --omit=dev --workspace=@ims/payment-service --no-audit --no-fund \
 && mkdir -p services/payment-service/node_modules \
 && npm cache clean --force

# ---- Stage 2: small runtime image ---------------------------------------------------------------
FROM node:20-alpine
ENV NODE_ENV=production \
    PORT=4004 \
    RAG_LOCAL_DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/services/payment-service/node_modules ./services/payment-service/node_modules
COPY package.json ./
COPY packages/common ./packages/common
# Routes, validation and roles are mounted from the OpenAPI specs at start-up.
COPY specs ./specs
COPY services/payment-service ./services/payment-service
# /data holds local files (documents, local RAG index) when Azure is not configured; mount a volume here.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4004
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4004/health || exit 1
CMD ["node", "services/payment-service/src/index.js"]
