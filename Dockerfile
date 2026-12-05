# TradeChain GenAI document verification service (FastAPI + Tesseract OCR).
# Build from the repo root:   docker build -t tradechain-genai .
# Tests run inside the image offline:   docker run --rm --network=none tradechain-genai python -m pytest -q
# The full stack (chain, IPFS, indexer, frontend) is in docker-compose.yml.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONPATH=/app/code/src:/app \
    APP_PORT=8080 \
    GENAI_DB_PATH=/app/data/genai.db \
    TRADECHAIN_ABI_DIR=/app/code/blockchain/abi

# Tesseract for OCR of PNG/JPEG documents (PDF text layers are read with PyMuPDF).
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY code/requirements.txt code/requirements-ingestion.txt code/
RUN pip install -r code/requirements.txt

# Repository layout is preserved: tests locate the synthetic dataset from the repo root.
COPY pytest.ini ./
COPY extraction ./extraction
COPY code/src ./code/src
COPY code/test ./code/test
COPY code/demo-data ./code/demo-data
COPY code/blockchain/abi ./code/blockchain/abi
COPY ["docs/Data and FAQs", "./docs/Data and FAQs"]

RUN useradd --create-home --uid 10001 app \
    && mkdir -p /app/data \
    && chown -R app:app /app/data
USER app

EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"APP_PORT\",\"8080\")}/api/health', timeout=4)"

CMD ["sh", "-c", "exec uvicorn main:app --app-dir /app/code/src --host 0.0.0.0 --port ${APP_PORT:-8080}"]
