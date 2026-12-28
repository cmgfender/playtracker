# Vestigo Play Tracker (formerly PlayTracker) - zero-dependency Node app (built-in SQLite, bundled ICU time zones).
# No packages are installed: the image builds offline and starts with no configuration.

# The base image is one exact build, by its digest: Dependabot moves both lines to a newer one each week.

# The web files compressed and the source made smaller in memory: the same for every processor, so done
# once, on the builder's own (scripts/prepare-image.js).
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS prepared
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts/prepare-image.js ./scripts/
RUN node --disable-warning=ExperimentalWarning scripts/prepare-image.js files packed

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# The data folder default keeps its PlayTracker name on purpose: the app reads VESTIGO_DATA first,
# so a VESTIGO_DATA baked in here would silently beat the PLAYTRACKER_DATA of an existing install.
ENV NODE_ENV=production \
    PORT=7720 \
    PLAYTRACKER_DATA=/data \
    PUID=99 \
    PGID=100

WORKDIR /app
COPY package.json ./
COPY --from=prepared /app/src ./src
COPY --from=prepared /app/packed ./packed
COPY public ./public
COPY unraid/vestigo.xml ./unraid/vestigo.xml
COPY start.sh ./

# The code compiled ahead, which a slow machine otherwise spends a second or two on at every start. Only
# a help: a builder that cannot run this processor's Node (or not in time) leaves it out.
ENV NODE_COMPILE_CACHE=/app/compiled
COPY scripts/prepare-image.js ./scripts/
RUN timeout 300 node --expose-gc --disable-warning=ExperimentalWarning scripts/prepare-image.js code || echo "Not compiled ahead"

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
# (start.sh tells Node how much memory there is, and becomes it)
CMD ["sh", "start.sh"]
