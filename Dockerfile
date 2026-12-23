# Vestigo Play Tracker (formerly PlayTracker) - zero-dependency Node app (built-in SQLite, bundled ICU time zones).
# No packages are installed: the image builds offline and starts with no configuration.
FROM node:26-alpine

# The data folder default keeps its PlayTracker name on purpose: the app reads VESTIGO_DATA first,
# so a VESTIGO_DATA baked in here would silently beat the PLAYTRACKER_DATA of an existing install.
ENV NODE_ENV=production \
    PORT=7720 \
    PLAYTRACKER_DATA=/data \
    PUID=99 \
    PGID=100

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY unraid/vestigo.xml ./unraid/vestigo.xml

# Runs as root only long enough to chown /data, then drops to PUID:PGID (Unraid: 99:100).
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 7720

# (Alpine's own wget: asking with node started a second one every minute, 67 MB of memory on top of the
# server's. -Y off: an http_proxy set for the container is not asked for the server inside it)
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -q -Y off -O /dev/null "http://127.0.0.1:${PORT:-7720}/api/v1/health" || exit 1

LABEL org.opencontainers.image.title="Vestigo" \
      org.opencontainers.image.description="Vestigo Play Tracker (formerly PlayTracker) - self-hosted playtime and session tracker for Steam, Xbox and PlayStation" \
      org.opencontainers.image.source="https://github.com/cmgfender/playtracker" \
      org.opencontainers.image.licenses="MIT" \
      net.unraid.docker.webui="http://[IP]:[PORT:7720]/" \
      net.unraid.docker.icon="https://raw.githubusercontent.com/cmgfender/playtracker/main/public/icon-512.png"

# the commit the image was built from (set by CI), shown in health, diagnostics and the startup log
ARG REVISION=
ENV VESTIGO_REVISION=$REVISION

STOPSIGNAL SIGTERM
# (--expose-gc: a quiet server gives back the memory a busy moment took, src/services/giveback.js)
CMD ["node", "--expose-gc", "--disable-warning=ExperimentalWarning", "src/server.js"]
