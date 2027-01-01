FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY index.html tsconfig.json vite.config.ts ./
COPY scripts/python-wasm.ts scripts/notices.mjs ./scripts/
COPY LICENSE THIRD_PARTY.md ./
COPY admin/ ./admin/
COPY public/ ./public/
COPY src/ ./src/
RUN npm run build

FROM python:3.13-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    HOST=0.0.0.0 PORT=5180 DATA_DIR=/var/lib/togedoc DIST_DIR=/app/dist
WORKDIR /app
COPY python_server/requirements.lock /app/python_server/
RUN python -m pip install --no-cache-dir --only-binary=:all: -r python_server/requirements.lock \
    && groupadd --gid 10001 togedoc \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin togedoc \
    && install -d -m 0700 -o togedoc -g togedoc /var/lib/togedoc
COPY python_server/ /app/python_server/
COPY LICENSE THIRD_PARTY.md ./
COPY --from=web /build/dist/ /app/dist/
USER 10001:10001
EXPOSE 5180
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=4 \
    CMD ["python", "-m", "python_server.healthcheck"]
CMD ["python", "-m", "python_server.app"]
