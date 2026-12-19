# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    STUDIO_DATA_DIR=/data \
    STUDIO_INVITE_ONLY=1 \
    TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata \
    DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8

WORKDIR /app

# Python + PyMuPDF + Tesseract for the document extractor (ingest.py)
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-venv ca-certificates \
      tesseract-ocr tesseract-ocr-eng \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /app/.venv \
 && /app/.venv/bin/pip install --no-cache-dir pymupdf==2.3

# Application code only — data/ and .venv/ are excluded via .dockerignore.
COPY package.json server.js ingest.py ./
COPY lib ./lib
COPY web ./web
COPY tools ./tools
COPY scripts ./scripts

RUN mkdir -p /data/docs /data/uploads /data/backups

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
