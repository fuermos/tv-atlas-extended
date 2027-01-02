FROM node:22-slim

ENV NODE_ENV=production \
    PORT=7094 \
    DATA_DIR=/data

WORKDIR /app

COPY package.json ./
COPY server ./server
COPY renderer ./renderer
COPY artwork-proxy.js ./artwork-proxy.js
COPY network-guard.js ./network-guard.js

RUN mkdir -p /data/cache/countries /data/cache/categories && chown -R node:node /app /data

USER node

EXPOSE 7094
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7094)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/server.js"]
