FROM node:22-bookworm-slim

WORKDIR /app

COPY --chown=node:node package.json package-lock.json ./
RUN chown node:node /app
USER node
RUN npm ci --omit=dev

COPY --chown=node:node src ./src

ENV SFU_PORT=8001 \
    MEDIASOUP_LISTEN_IP=0.0.0.0 \
    MEDIASOUP_MIN_PORT=40000 \
    MEDIASOUP_MAX_PORT=40100

EXPOSE 8001/tcp
EXPOSE 40000-40100/tcp
EXPOSE 40000-40100/udp

HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
    CMD node -e "fetch('http://127.0.0.1:8001/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
