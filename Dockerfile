FROM node:22-bookworm-slim AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates python3 python3-pip python3-venv git curl wget bash \
    unzip zip tar gzip bzip2 xz-utils p7zip-full unar build-essential sqlite3 \
    util-linux procps libarchive-tools tini && rm -rf /var/lib/apt/lists/* && \
    npm install -g pnpm@10
USER node
WORKDIR /home/node/workspace
ENTRYPOINT ["/usr/bin/tini","-g","--"]
CMD ["node","index.js"]

FROM runtime AS panel
WORKDIR /opt/panel
USER root
RUN mkdir -p /data && chown node:node /opt/panel /data
USER node
COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node server.js ./
COPY --chown=node:node lib/ lib/
COPY --chown=node:node public/ public/
COPY --chown=node:node ops/ ops/
ENV NODE_ENV=production PANEL_DATA=/data HOST=0.0.0.0 PORT=8080 ENGINE=native
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=20s CMD ["node","-e","fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server.js"]
