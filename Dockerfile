# =========================================================================
#  Fish.io — Docker image (server + static client)
#  Used by Render (runtime: docker) and for local `docker compose up`.
# =========================================================================
FROM node:20-alpine

# App lives in /app ; server.js expects ../client relative to itself,
# so we keep the same server/ + client/ layout as the repo.
WORKDIR /app

# Install server dependencies first (better layer caching).
COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev || (cd server && npm install --omit=dev)

# Copy source.
COPY server/ ./server/
COPY client/ ./client/

ENV NODE_ENV=production
# Render injects PORT at runtime; default to 3000 locally.
ENV PORT=3000
EXPOSE 3000

# Lightweight healthcheck hitting the /health endpoint.
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "server/server.js"]
