import logging
import os
import sqlite3
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from api.routes import router as verification_router
from api.tradechain_routes import router as tradechain_router

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))

app = FastAPI(
    title="TradeChain GenAI Document Verification Service",
    description="Document ingestion (PDF/OCR), evidence-grounded extraction, deterministic LC rules, "
                "separate AI assessment, IPFS storage and on-chain verification recording.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

DB_PATH = os.getenv("DATABASE_PATH", "/tmp/app.db")


app.include_router(verification_router)
app.include_router(tradechain_router)


@app.get("/api/health")
def health():
    return {"status": "ok", "sqlite_version": sqlite3.sqlite_version}


# Serve built React frontend in production/Docker if dist exists
FRONTEND_DIST = Path(__file__).parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="static")
else:
    @app.get("/")
    def service_index():
        """API-only deployments (the UI is served by the frontend container)."""
        return {"service": app.title, "docs": "/docs", "health": "/api/health",
                "dependencies": "/health/dependencies"}
